import {
  courseCreditWeight,
  courseLevel,
  evaluateProgram,
  isSectionFull,
  programClauseKey,
  requirementAccepts,
  type Course,
  type DegreeProgram,
  type ProgramClause,
  type Section,
} from "@better-ttb/shared";

import { passedCourses } from "@/lib/passed-courses";
import { evaluateEligibility } from "@/lib/requisites/eligibility";
import type { EligibilityContext, EligibilityResult } from "@/lib/requisites/eligibility-types";
import { isRuledOutForSection, type RequisiteGraph } from "@/lib/requisites/graph";
import { createScheduleFitFinder } from "@/lib/schedule-fit";
import { getEngineeringElectives, timetableElectiveTypes } from "@/lib/search";
import { TERM_LABELS } from "@/lib/term";
import { courseAppliesToTerm, courseKey, type PlanSelectedSection, type Term } from "@/lib/timetable";

import { isEngineeringProgram } from "./calendar";
import { engineeringSupplement } from "./engineering-supplements";
import { isMinor, minorConflict } from "./minors";
import { engineeringCategory, engineeringCourseWeight } from "./projection";

/**
 * Elective suggestions for Engineering.
 *
 * Only what the calendar and the timetable establish counts here: a course has
 * to be named by an open requirement (or carry the CS/HSS credit it asks for),
 * have its requisites met or on track, and have seats in sections that fit.
 * Whatever needs somebody's approval or judgement is reported, not suggested.
 */

/** A usual full-time term. */
export const TERM_LOAD = 5;

export interface PickerInput {
  term: Term;
  /** The timetable, one entry per offering. */
  courses: readonly Course[];
  graph: RequisiteGraph;
  /** The degree or major, and any minors and certificates. */
  programs: readonly { program: DegreeProgram; overrides: ReadonlySet<string> }[];
  /** Year of study, when the student has set it. */
  year: number | null;
  /** Completed courses and every pin in the plan, in both terms. */
  context: EligibilityContext;
  /** The sections already chosen. */
  selected: readonly PlanSelectedSection[];
  /** Offering keys removed from this plan, or course codes swapped out in this review. */
  excluded: ReadonlySet<string>;
  /** Suggestions the student is keeping, when swapping one of them. */
  kept?: readonly ElectivePick[];
  /** How many to have in total. Null goes by what is open this term. */
  count: number | null;
}

export interface ElectivePick {
  course: Course;
  sections: Section[];
  programId: string;
  programName: string;
  /** The requirement it counts towards. */
  requirement: string;
  hss: boolean;
  eligibility: EligibilityResult;
  /** Other programs that list it. Whether it counts for both isn't assumed. */
  alsoListed: string[];
}

export type SkipReason = "conflict" | "seats" | "missing" | "review" | "restricted" | "excluded" | "approval" | "economics" | "core" | "unofficial" | "removed";

export interface PickerResult {
  picks: ElectivePick[];
  /** How many electives this term's share of the open requirements comes to. */
  suggested: number;
  /** Requirements still open once the picks are counted. */
  open: { programName: string; requirement: string; courses: number }[];
  skipped: Partial<Record<SkipReason, string[]>>;
  notes: string[];
}

interface Gap {
  key: string;
  label: string;
  /** Half courses still needed. */
  need: number;
  year: number | null;
  term: Term | null;
  /** CS/HSS rows name no courses. */
  category: boolean;
  required: boolean;
  accepts: (code: string) => boolean;
}

interface Target {
  program: DegreeProgram;
  overrides: ReadonlySet<string>;
  minor: boolean;
  weight: (code: string) => number;
  codes: Set<string>;
  coreLimit: number;
}

/**
 * The Business and Entrepreneurship programs ask for "one departmental
 * economics course", which is the one the student's own degree requires.
 */
const DEPARTMENT_ECONOMICS = new Set(["CHE249H1", "CHE374H1", "CME368H1", "ECE472H1", "MIE358H1"]);

function coreCourses(programs: readonly DegreeProgram[]): Set<string> {
  return new Set(programs.flatMap(({ completion }) => (completion?.sections ?? []).flatMap(({ clauses }) =>
    clauses.flatMap(({ req, advisory }) => (!advisory && req?.kind === "course" ? [req.code] : [])))));
}

/** The Faculty's graduation rule, for a calendar table without CS/HSS rows. */
const FACULTY_CS = 4;
const FACULTY_HSS = 2;

function shorten({ text, req, courses }: ProgramClause): string {
  if (req?.kind === "course") return `Required course ${req.code}`;
  const plain = text.replace(/^Fall: /, "");
  // "DEPTH REQUIREMENT: Select two additional …"
  const heading = plain.match(/^([A-Z][A-Z/ ]+[A-Z]): /)?.[1];
  if (heading) return heading[0] + heading.slice(1).toLowerCase().replace("cs/hss", "CS/HSS");
  const [lead] = plain.split(/:? (?=[A-Z]{3}\d{3}[HY])/);
  const sentence = lead!.split(/\. (?=[A-Z])/)[0]!.replace(/[\s.:]+$/, "");
  if (sentence.length < 30 && /\b(?:one|two|three)\b/i.test(sentence) && courses.length > 1) {
    return `${sentence} ${courses.slice(0, 3).join(", ")}${courses.length > 3 ? " and others" : ""}`;
  }
  return sentence.length > 90 ? `${sentence.slice(0, 87).trimEnd()}…` : sentence;
}

function codesIn(text: string): string[] {
  return [...text.matchAll(/\b([A-Z]{3})\s?(\d{3})([HY]1)?\b/g)].map(([, subject, number, suffix]) =>
    `${subject}${number}${suffix ?? "H1"}`);
}

/** Courses that only Engineering Science students can enrol in. */
export function engSciOnly(programs: readonly DegreeProgram[]): Set<string> {
  const codes = new Set<string>();
  for (const program of programs) {
    const notes = [
      ...(program.completion?.sections ?? []).flatMap(({ clauses }) => clauses.map(({ text }) => text)),
      ...(isMinor(program) ? engineeringSupplement(program.id)?.notes ?? [] : []),
    ];
    for (const sentence of notes.flatMap((note) => note.split(/\. (?=[A-Z*])/))) {
      if (/EngSci only|(?:only|restricted|limited)\b.*Engineering Science|Engineering Science students only/i.test(sentence)) {
        codesIn(sentence).forEach((code) => codes.add(code));
      }
    }
  }
  return codes;
}

/** Theses, capstones and projects need a supervisor or a department to agree. */
function needsApproval({ code, name }: Course): boolean {
  return Number(code.slice(4, 6)) >= 90 ||
    /\b(?:thesis|capstone|independent|directed|supervised|special (?:project|topic|studies)|research (?:project|opportunity)|placement|exchange|internship)/i.test(name);
}

/** Whether a section's own enrolment rules leave a seat type for this student. */
function openTo(section: Section, year: number | null): boolean {
  // E, A, AP, AR1 go through a department. R1 and R2 are decided by the rules.
  if (/^(?:E|A)/.test((section.enrolmentInd ?? "").trim())) return false;
  const rules = (section.enrolmentControls ?? []).filter(({ post }) => post?.code !== "EXCEPTIONS");
  if (!rules.length) return !/^R/.test((section.enrolmentInd ?? "").trim());
  const any = (unit: { code: string } | null | undefined) => !unit?.code?.trim() || unit.code.trim() === "*";
  return rules.some((rule) =>
    !!rule.quantity &&
    (any(rule.primaryOrg) || rule.primaryOrg?.code.trim() === "APSC") &&
    [rule.associatedOrg, rule.secondOrg, rule.adminOrg, rule.post, rule.subject, rule.subjectPost, rule.designation].every(any) &&
    (!rule.yearOfStudy || rule.yearOfStudy === "*" || Number(rule.yearOfStudy) === year));
}

function hasSeat(section: Section): boolean {
  return section.maxEnrolment > 0 && !isSectionFull(section);
}

/** Closed sections still establish whether a clash is unavoidable in the official timetable. */
function onlySections(course: Course, keep: (section: Section) => boolean): Course {
  return {
    ...course,
    sections: course.sections.map((section) => (keep(section) ? section : { ...section, openLimitInd: "C" })),
  };
}

function asSelected(course: Course, sections: readonly Section[]): PlanSelectedSection[] {
  return sections.map((section) => ({
    courseKey: courseKey(course),
    courseCode: course.code,
    sectionCode: course.sectionCode,
    teachMethod: section.teachMethod,
    section,
  }));
}

/** Whether every course can still get sections together. Gives up after `budget` tries. */
function canPlace(courses: readonly Course[], selected: readonly PlanSelectedSection[], budget = { left: 400 }): boolean {
  const [course, ...rest] = courses;
  if (!course) return true;
  for (const sections of createScheduleFitFinder(selected)(course)) {
    if (budget.left-- <= 0) return false;
    const others = selected.filter((entry) => entry.courseKey !== courseKey(course));
    if (canPlace(rest, [...others, ...asSelected(course, sections)], budget)) return true;
  }
  return false;
}

/** Open lecture seats. A big course is an easier one to get into. */
function seats(course: Course): number {
  return course.sections
    .filter((section) => section.teachMethod === course.primaryTeachMethod && section.cancelInd !== "Y" && section.openLimitInd !== "C")
    .reduce((sum, section) => sum + Math.max(0, section.maxEnrolment - section.currentEnrolment), 0);
}

function days(sections: readonly Section[]): Set<string> {
  return new Set(sections.flatMap(({ meetingTimes }) =>
    meetingTimes.filter((meeting) => !meeting.reservedTest).map((meeting) => `${meeting.sessionCode}:${meeting.start.day}`)));
}

function evaluate({ program, overrides, weight, codes }: Target, graph: RequisiteGraph, extra?: string) {
  const taken = extra ? [...codes, extra] : [...codes];
  return evaluateProgram(
    program,
    Object.fromEntries(taken.map((code) => [code, weight(code)])),
    overrides,
    { engineeringCategory: engineeringCategory(graph) },
  );
}

/** What a program still needs that involves a choice, or that a minor asks for. */
function gapsOf(target: Target, graph: RequisiteGraph, term: Term, yearOfStudy: number | null, thisTerm: ReadonlySet<string>) {
  const { program, minor, codes } = target;
  const progress = evaluate(target, graph);
  const category = engineeringCategory(graph);
  const { engineeringElectives, sections = [] } = program.completion ?? {};
  const slots = new Set(engineeringElectives?.slots);
  const gaps: Gap[] = [];

  sections.forEach(({ label, clauses }, sectionIndex) => {
    if (label === "Conditions and exclusions") return;
    const [, year, session] = label?.match(/^Year (\d)(?: or \d)?(?: · (Fall|Winter))?/) ?? [];
    clauses.forEach((clause, clauseIndex) => {
      const key = programClauseKey(sectionIndex, clauseIndex);
      const row = progress.clauses[key];
      const { req } = clause;
      if (clause.advisory || !row || row.manual || row.status === "met") return;
      const isSlot = slots.has(key);
      const required = req?.kind === "course";
      // Core courses come from the curriculum. A minor's are part of choosing it.
      if (!isSlot && (!req || req.kind === "text" || req.kind === "coverage" || (required && !minor))) return;
      // The "A or B" rows of the first two years are core courses too, and a
      // capstone or thesis is arranged with the department.
      if (!minor && !isSlot && Number(year ?? 3) < 3) return;
      if (/^(?:[A-Z]{3}\d{3}[HY]\d: )?(?:capstone|thesis)\b/i.test(clause.text)) return;
      // "Old curriculum: … New curriculum: …" depends on the cohort.
      if (/^(?:Old curriculum|A total of \d)/i.test(clause.text)) return;
      let need = row.requiredCredits === null
        ? 1
        : Math.ceil((row.requiredCredits - row.earnedCredits) / 0.5 - 1e-6);
      const eachTerm = isSlot && /in each of terms 3F, 3S, 4F, and 4S/i.test(clause.text);
      if (eachTerm) need = Math.min(need, row.matchedCourses.some((code) => thisTerm.has(code)) ? 0 : 1);
      // "Fall: Choose two … . Winter: Choose two …" is one clause for two terms.
      let offered: Set<string> | null = null;
      if (clause.text.startsWith("Fall: ")) {
        const [fall, winter = ""] = clause.text.split(/\. (?=Winter: )/);
        offered = new Set((term === "fall" ? fall! : winter).match(/\b[A-Z]{3}\d{3}[HY]\d\b/g));
        need = Math.min(need, (row.requiredCredits ?? 1) - row.matchedCourses.filter((code) => thisTerm.has(code)).length);
      }
      if (need <= 0) return;
      gaps.push({
        key,
        label: shorten(clause),
        need,
        year: minor ? null : Number(year ?? 3),
        term: offered || eachTerm ? term : session === "Fall" ? "fall" : session === "Winter" ? "winter" : null,
        category: isSlot,
        required,
        accepts: (code) => !isSlot && !!req && (offered?.has(code) ?? true) && requirementAccepts(req, code),
      });
    });
  });

  const matched = new Set(Object.values(progress.clauses).flatMap((row) => row.matchedCourses));
  const slotted = new Set([...slots].flatMap((key) => progress.clauses[key]?.matchedCourses ?? []));
  const core = engineeringElectives?.hssCore;
  const hss = [...slotted, ...(core && codes.has(core) ? [core] : [])]
    .filter((code) => code === core || category(code) === "HSS").length;

  // Mechanical names one of its four CS/HSS courses in Year 2. In later
  // years the balance includes any missed Year 2 credit.
  const named = !minor && !slots.size && sections.some(({ clauses }) =>
    clauses.some(({ text }) => /\bfour half credit Complementary Studies\b/i.test(text)));
  if (named) {
    const counted = [...codes].filter((code) => !matched.has(code) && category(code))
      .sort((a, b) => Number(category(b) === "HSS") - Number(category(a) === "HSS")).slice(0, FACULTY_CS);
    for (const code of counted) matched.add(code);
    const winter = yearOfStudy === 2 && sections.some(({ label, clauses }, i) =>
      label === "Year 2 · Winter" && clauses.some((row, j) =>
        row.text === "CS Elective" && !progress.clauses[programClauseKey(i, j)]?.manual));
    const need = FACULTY_CS - counted.length;
    if (need > 0 && (!winter || !counted.some((code) => thisTerm.has(code)))) {
      gaps.push({
        key: "faculty", label: "Complementary Studies", need: winter ? 1 : need,
        year: winter ? 2 : 3, term: winter ? "winter" : null,
        category: true, required: false, accepts: () => false,
      });
    }
    const hss = counted.filter((code) => category(code) === "HSS").length;
    return { gaps, matched, hss, csRoom: FACULTY_CS - FACULTY_HSS - (counted.length - hss) };
  }
  // Industrial has three slots. Civil and Mineral count a core HSS course
  // as a fourth. EngSci splits the degree across foundation and major tables.
  const capacity = !slots.size || program.id.startsWith("AEESC") ? FACULTY_CS :
    [...slots].reduce((sum, key) => sum + (progress.clauses[key]?.requiredCredits ?? 0) * 2, core ? 1 : 0);
  const csOnly = [...slotted].filter((code) => category(code) === "CS").length;
  return { gaps, matched, hss, csRoom: capacity - FACULTY_HSS - csOnly };
}

/** This term's share of what is open. Dated rows belong to their own term. */
function shareOf(gaps: readonly Gap[], term: Term, year: number | null): number {
  const termsLeft = year === null ? 4 : Math.max(1, (4 - year) * 2 + (term === "fall" ? 2 : 1));
  const undated = gaps.filter((gap) => gap.term === null).reduce((sum, gap) => sum + gap.need, 0);
  const dated = gaps.filter((gap) => gap.term === term).reduce((sum, gap) => sum + gap.need, 0);
  return dated + Math.ceil(undated / termsLeft);
}

export function pickElectives(input: PickerInput): PickerResult {
  const { term, graph, year, excluded } = input;
  const all = input.programs.map(({ program }) => program);
  const degrees = all.filter((program) => !isMinor(program));
  const core = coreCourses(degrees);
  const completed = passedCourses(input.context.completed);
  const counted = new Set([...Object.keys(completed), ...input.context.planned.map((pin) => pin.courseCode)]);
  const notes: string[] = [];

  const targets: Target[] = [];
  for (const { program, overrides } of input.programs) {
    if (!isEngineeringProgram(program.id) || !program.completion) continue;
    const conflict = isMinor(program) ? minorConflict(program, all.filter((other) => other !== program)) : null;
    if (conflict) {
      notes.push(`${program.name}: ${conflict.toLowerCase()}, so nothing is suggested for it.`);
      continue;
    }
    targets.push({
      program, overrides, minor: isMinor(program),
      weight: engineeringCourseWeight(program, graph), codes: new Set(counted),
      coreLimit: engineeringSupplement(program.id)?.policy.coreCredits ?? Infinity,
    });
  }

  const inTerm = new Set(input.context.planned
    .filter((pin) => courseAppliesToTerm(pin.sectionCode, term)).map((pin) => pin.courseCode));

  function openGaps(target: Target) {
    const state = gapsOf(target, graph, term, year, new Set([...target.codes].filter((code) => !counted.has(code) || inTerm.has(code))));
    // Rows for later years, or this year's other term, can wait.
    const gaps = state.gaps.filter((gap) =>
      (gap.year === null || year === null || gap.year <= year) &&
      (gap.term === null || gap.term === term || (year !== null && gap.year !== null && gap.year < year)));
    return { ...state, gaps };
  }

  const start = targets.map((target) => ({ target, ...openGaps(target) }));
  // Allocate existing credit to the degree first, then to mandatory minor
  // courses before choices. Removing a claim may reveal another eligible
  // course in the same pool, so check that substitute against the limits too.
  const credentials = start.filter(({ target }) => target.minor).map((state) => ({
    state, required: coreCourses([state.target.program]),
  }));
  const degreeMatches = new Set(start.filter(({ target }) => !target.minor).flatMap(({ matched }) => [...matched]));
  const limited = new Set<string>();
  for (;;) {
    const used = new Map<string, number>();
    const coreCredits = new Map<Target, number>();
    const claims = credentials.flatMap(({ state, required }) =>
      [...state.matched].map((code) => ({ state, code, required: required.has(code) })));
    claims.sort((a, b) => Number(b.required) - Number(a.required));
    const excess = claims.find(({ code, state: { target } }) => {
      const times = used.get(code) ?? Number(degreeMatches.has(code));
      if (times >= 2) return true;
      used.set(code, times + 1);
      if (!core.has(code)) return false;
      const credits = (coreCredits.get(target) ?? 0) + target.weight(code);
      coreCredits.set(target, credits);
      return credits > target.coreLimit;
    });
    if (!excess) break;
    const { state, code } = excess;
    const { target } = state;
    if (!target.codes.delete(code)) break;
    limited.add(`${code} in ${target.program.name}`);
    Object.assign(state, openGaps(target));
  }
  if (limited.size) {
    notes.push(`Left out ${[...limited].join(", ")}. A course can count toward at most two programs. In general, only 0.5 core credit can count toward a minor or certificate.`);
  }
  const suggested = Math.min(
    start.reduce((sum, { gaps }) => sum + shareOf(gaps, term, year), 0),
    Math.max(0, TERM_LOAD - inTerm.size),
  );

  for (const { target, csRoom } of start) {
    if (csRoom < 0) notes.push(`${target.program.name} needs at least two HSS half courses. Check which CS electives to replace.`);
  }
  const shared = [...counted].filter((code) =>
    Number(degreeMatches.has(code)) + credentials.filter(({ state }) => state.matched.has(code)).length > 1);
  if (shared.length) {
    notes.push(`${shared.sort().join(", ")} ${shared.length === 1 ? "is" : "are"} counted in more than one program. Confirm sharing with the Faculty. Two credentials can share a course only if it is marked Extra on your transcript.`);
  }

  // Everything that could count is judged once. What a pick changes is
  // checked again below.
  const engSci = degrees.some(({ id }) => id.startsWith("AEESC"));
  const restricted = engSci ? new Set<string>() : engSciOnly(all);
  const skipped = new Map<string, SkipReason>();
  const named = new Set<string>();
  const candidates = new Map<Course, { open: Course; eligibility: EligibilityResult }>();
  const category = engineeringCategory(graph);
  const fitsEmpty = createScheduleFitFinder(input.selected);

  function judge(course: Course, context: EligibilityContext): SkipReason | EligibilityResult {
    if (excluded.has(courseKey(course)) || excluded.has(course.code)) return "removed";
    if (DEPARTMENT_ECONOMICS.has(course.code)) {
      if (!core.has(course.code)) return "economics";
    } else if (core.has(course.code)) return "core";
    if (needsApproval(course)) return "approval";
    if (restricted.has(course.code)) return "restricted";
    const planned = new Map(context.planned.map((pin) => [pin.courseCode, pin.sectionCode]));
    if (isRuledOutForSection(graph, course, new Set([...Object.keys(completed), ...planned.keys()]), planned, completed)) {
      return "excluded";
    }
    const eligibility = evaluateEligibility(course, graph, context);
    if (eligibility.status === "missing") return "missing";
    if (eligibility.status === "review" || eligibility.status === "grade-pending") return "review";
    return eligibility;
  }

  for (const course of input.courses) {
    if (counted.has(course.code) || course.cancelInd === "Y" || !course.maxCredit) continue;
    if (!courseAppliesToTerm(course.sectionCode, term)) continue;
    const wanted = start.some(({ gaps }) => gaps.some((gap) =>
      gap.accepts(course.code) || (gap.category && timetableElectiveTypes(course).some((type) => type !== "NSC"))));
    if (!wanted) {
      // The Faculty's pages can list more than the calendar or the timetable
      // gives credit for. Worth asking about, but not something to assume.
      const listed = targets.some(({ program, minor }) =>
        minor && engineeringSupplement(program.id)?.additional.some((code) => code === course.code)) ||
        (start.some(({ gaps }) => gaps.some((gap) => gap.category)) &&
          !timetableElectiveTypes(course).length && getEngineeringElectives(course).length > 0);
      if (listed) skipped.set(course.code, "unofficial");
      continue;
    }
    if (start.some(({ gaps }) => gaps.some((gap) => gap.accepts(course.code)))) named.add(course.code);
    // A full-year course is a bigger commitment. Only a minor can insist on one.
    if (course.sectionCode === "Y" && (term !== "fall" ||
      !start.some(({ gaps }) => gaps.some((gap) => gap.required && gap.accepts(course.code))))) continue;
    const verdict = judge(course, input.context);
    if (typeof verdict === "string") {
      skipped.set(course.code, verdict);
      continue;
    }
    if (!course.sections.some((section) => section.teachMethod === course.primaryTeachMethod && openTo(section, year))) {
      skipped.set(course.code, "restricted");
      continue;
    }
    const open = onlySections(course, (section) => openTo(section, year) && hasSeat(section));
    if (fitsEmpty(open).next().done) {
      skipped.set(course.code, fitsEmpty(course).next().done ? "conflict" : "seats");
      continue;
    }
    candidates.set(course, { open, eligibility: verdict });
  }

  // Courses still on Auto need a place too. One that already has none, because
  // its times are unknown or clash, can't be made worse.
  const byKey = new Map(input.courses.map((course) => [courseKey(course), course]));
  const waiting = input.context.planned.flatMap((pin) => {
    const course = byKey.get(`${pin.courseCode}:${pin.sectionCode}`);
    if (!course) return [];
    const chosen = new Set(input.selected.filter((entry) => entry.courseKey === courseKey(course)).map((entry) => entry.teachMethod));
    const complete = course.sections.every((section) => chosen.has(section.teachMethod));
    return complete || fitsEmpty(course).next().done ? [] : [course];
  }).filter((course, i, list) => list.indexOf(course) === i);
  const placeable = canPlace(waiting, input.selected);
  const leavesRoom = (selected: readonly PlanSelectedSection[]) => placeable
    ? canPlace(waiting, selected)
    : waiting.every((course) => canPlace([course], selected));

  const kept = input.kept ?? [];
  const count = input.count ?? suggested;
  const { planned } = input.context;

  function run(banned: ReadonlySet<Course>) {
    const picks = [...kept];
    let context: EligibilityContext = {
      ...input.context,
      planned: [...planned, ...kept.map(({ course }) => ({ courseCode: course.code, sectionCode: course.sectionCode }))],
    };
    let selected = [...input.selected, ...kept.flatMap(({ course, sections }) => asSelected(course, sections))];
    // Each pick counts only towards the program it was made for.
    const states = targets.map((target) => ({
      ...target,
      codes: new Set([...target.codes, ...kept
        .filter(({ programId }) => programId === target.program.id).map(({ course }) => course.code)]),
    }));
    const crowdedOut = new Set<string>();

    while (picks.length < count) {
      const open = states.map((target) => ({ target, ...openGaps(target) }));
      const used = new Set(picks.map((pick) => pick.course.code));
      const ranked: { course: Course; target: Target; gap: Gap; score: number }[] = [];

      for (const [course] of candidates) {
        const { code } = course;
        if (used.has(code) || (picks.length === kept.length && banned.has(course))) continue;
        const tag = category(code);
        for (const { target, gaps, hss, matched, csRoom } of open) {
          if (target.minor && core.has(code)) {
            const used = [...matched].filter((other) => core.has(other)).reduce((sum, other) => sum + target.weight(other), 0);
            if (used + target.weight(code) > target.coreLimit) continue;
          }
          const direct = gaps.filter((gap) => gap.accepts(code));
          const gap = direct.find((entry) => entry.required) ?? direct[0] ??
            (tag ? gaps.find((entry) => entry.category) : undefined);
          if (!gap) continue;
          if (gap.category && tag === "CS" && csRoom <= 0) continue;
          const repeats = picks.filter((pick) => pick.programId === target.program.id).length;
          const others = open.filter((other) => other.target !== target &&
            other.gaps.some((entry) => entry.accepts(code) || (entry.category && tag))).length;
          const level = (courseLevel(code) ?? 100) / 100;
          ranked.push({
            course, target, gap,
            score: (gap.required ? 8 : gap.category ? 4 : 5) - 3 * repeats + 2 * Math.min(1, others) +
              (gap.category && tag === "HSS" && hss < FACULTY_HSS ? 2 : 0) -
              Math.max(0, level - (year ?? 3)) - (gap.category ? 0.5 * (level - 1) : 0) -
              (course.sections.some((section) => /^P/.test(section.enrolmentInd ?? "")) ? 1.5 : 0),
          });
        }
      }
      ranked.sort((a, b) => b.score - a.score || seats(b.course) - seats(a.course) || a.course.code.localeCompare(b.course.code));

      const pick = place(ranked);
      if (!pick) break;
      picks.push(pick);

      function place(options: typeof ranked): ElectivePick | null {
        const find = createScheduleFitFinder(selected);
        const known = days(selected.map((entry) => entry.section));
        for (const { course, target, gap } of options) {
          const verdict = picks.length ? judge(course, context) : candidates.get(course)!.eligibility;
          if (typeof verdict === "string") continue;
          let requirement = gap.label;
          if (gap.key !== "faculty") {
            // The evaluator decides whether, and where, the course really counts.
            const before = evaluate(target, graph);
            const after = evaluate(target, graph, course.code);
            const landed = Object.entries(after.clauses).find(([, row]) => row.matchedCourses.includes(course.code));
            if (!landed) continue;
            // HSS is allocated first. The new course can move a previous CS
            // match down to an open row instead of landing there itself.
            const slots = target.program.completion?.engineeringElectives?.slots ?? [];
            const slotCredits = (progress: typeof after) =>
              slots.reduce((sum, key) => sum + (progress.clauses[key]?.earnedCredits ?? 0), 0);
            const fillsSlot = gap.category && slots.includes(landed[0]) && slotCredits(after) > slotCredits(before);
            const row = fillsSlot ? gap : openGaps(target).gaps.find(({ key }) => key === landed[0]);
            const total = (progress: typeof after) =>
              Object.values(progress.clauses).reduce((sum, clause) => sum + clause.earnedCredits, 0);
            const met = row && after.clauses[row.key]!.status === "met" && before.clauses[row.key]!.status !== "met";
            if (!row || (total(after) <= total(before) && !met)) continue;
            requirement = row.label;
          }

          const options: { sections: Section[]; added: number; seats: number }[] = [];
          for (const sections of find(candidates.get(course)!.open)) {
            options.push({
              sections: sections.sort((a, b) => a.name.localeCompare(b.name)),
              added: [...days(sections)].filter((day) => !known.has(day)).length,
              seats: Math.min(...sections.map((section) => section.maxEnrolment - section.currentEnrolment)),
            });
            if (options.length === 40) break;
          }
          options.sort((a, b) => a.added - b.added || b.seats - a.seats);
          const option = options.find(({ sections }) => leavesRoom([...selected, ...asSelected(course, sections)]));
          if (!option) {
            crowdedOut.add(course.code);
            continue;
          }

          target.codes.add(course.code);
          selected = [...selected, ...asSelected(course, option.sections)];
          context = {
            ...context,
            planned: [...context.planned, { courseCode: course.code, sectionCode: course.sectionCode }],
          };
          return {
            course,
            sections: option.sections,
            programId: target.program.id,
            programName: target.program.name,
            requirement,
            hss: category(course.code) === "HSS",
            eligibility: verdict,
            alsoListed: open
              .filter((other) => other.target !== target && other.gaps.some((entry) =>
                entry.accepts(course.code) || (entry.category && category(course.code))))
              .map((other) => other.target.program.name),
          };
        }
        return null;
      }
    }

    // A later pick can satisfy an earlier one's corequisite, never undo it.
    for (const pick of picks) pick.eligibility = evaluateEligibility(pick.course, graph, context);
    return { picks, states, crowdedOut };
  }

  let best = run(new Set());
  const banned = new Set<Course>();
  // The top choice may take the only free slot. A few other starts settle it.
  for (let next = best; next.picks.length > kept.length && best.picks.length < count && banned.size < 4;) {
    banned.add(next.picks[kept.length]!.course);
    next = run(banned);
    if (next.picks.length > best.picks.length) best = next;
  }
  for (const code of best.crowdedOut) skipped.set(code, "conflict");

  if (!degrees.some(({ id }) => isEngineeringProgram(id))) {
    notes.push("Add your Engineering program in Degree to include its technical and CS/HSS electives.");
  }
  if (!input.context.historyComplete) {
    notes.push("Your course history is unconfirmed, so courses with prerequisites may be missing here.");
  }
  if (waiting.length) {
    notes.push(`${waiting.map((course) => course.code).join(", ")} ${waiting.length === 1 ? "still needs" : "still need"} sections. ${
      placeable ? "These suggestions leave room for them." : "They don’t all fit together yet, so check them again after adding."}`);
  }

  const reasons: PickerResult["skipped"] = {};
  // Hundreds of courses carry CS or HSS credit. Browsing covers those. Explain
  // the ones a program names, and anything the student may be looking for.
  for (const [code, reason] of [...skipped].sort(([a], [b]) => a.localeCompare(b))) {
    if (!named.has(code) && reason !== "removed" && reason !== "unofficial") continue;
    (reasons[reason] ??= []).push(code);
  }
  return {
    picks: best.picks,
    suggested,
    open: best.states.flatMap((target) => openGaps(target).gaps.map((gap) => ({
      programName: target.program.name, requirement: gap.label, courses: gap.need,
    }))),
    skipped: reasons,
    notes,
  };
}

export const SKIP_LABELS: Record<SkipReason, string> = {
  conflict: "Don’t fit your timetable",
  seats: "No open seats in sections that fit",
  missing: "Missing prerequisites",
  review: "Requisites need checking",
  restricted: "Restricted enrolment",
  excluded: "Excluded by a course you have",
  approval: "Projects, theses and seminars, arranged separately",
  economics: "Economics courses for other departments. Check which one is yours",
  core: "Already required by your degree",
  unofficial: "On a Faculty list only. Ask whether they count",
  removed: "Removed or swapped out",
};

/** One line on why a pick is here. */
export function explainPick(pick: ElectivePick, term: Term): string {
  const { eligibility, course } = pick;
  const requisites = eligibility.status === "on-track"
    ? "On track if you pass your earlier courses"
    : eligibility.status === "met" ? "Requisites met" : "No requisites listed";
  const credits = courseCreditWeight(course.code) === 1 ? " · Full year" : "";
  return `${requisites} · Open seats in ${TERM_LABELS[term]}${credits}`;
}
