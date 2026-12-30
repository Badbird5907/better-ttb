import { passedCourses } from "@/lib/passed-courses";
import {
  courseCreditWeight,
  courseLevel,
  courseSubject,
  evaluateProgram,
  evaluateRequirement,
  programClauseKey,
  requirementAccepts,
  type Course,
  type DegreeProgram,
  type ProgramProgress,
  type ProgramReq,
  type Section,
  type SectionCode,
} from "@better-ttb/shared";

import {
  breadthContribution,
  evaluateBreadth,
  helpfulCategories,
  type BreadthAssignments,
  type BreadthCategory,
  type BreadthIndex,
} from "@/lib/degree/breadth";
import { engineeringCategory } from "@/lib/degree/projection";
import { hasAvailableSpace } from "@/lib/search";
import { collectCourseCodes, type ReqNode } from "@/lib/requisites/ast";
import { courseRequirements } from "@/lib/requisites/conditions";
import { evaluateEligibility, evaluateRule } from "@/lib/requisites/eligibility";
import type {
  EligibilityContext,
  EligibilityResult,
  EligibilityStatus,
  RuleResult,
} from "@/lib/requisites/eligibility-types";
import { creditWeights, isRuledOut, isRuledOutForSection, type RequisiteGraph } from "@/lib/requisites/graph";
import { evaluateReq, type CompletedCourses } from "@/lib/requisites/satisfies";
import { TERM_LABELS } from "@/lib/term";
import { TERM_DATE_BOUNDS } from "@/lib/term-dates";
import { courseAppliesToTerm, type Term } from "@/lib/timetable";

/**
 * Course suggestions for a term.
 *
 * Picks are made one at a time, each on the assumption that the earlier ones
 * are taken, so five picks fill five gaps instead of offering five ways to fill
 * the same one. A course only counts as useful when `evaluateProgram` says the
 * program really moves forward with it.
 */

/** Courses in a full-time term. */
export const FULL_LOAD = 5;
/** Courses to suggest only for breadth, each in its own category. */
const MAX_BREADTH_PICKS = 2;

export interface PlanningTerm {
  term: Term;
  /** "Winter 2027". */
  label: string;
  /**
   * False for the fall after this year's timetable, where this year's courses
   * are only a guide to what might run.
   */
  published: boolean;
}

/** The term being planned and the one after it. */
export function planningTerms(term: Term): [PlanningTerm, PlanningTerm] {
  const label = (which: Term, year: number) => `${TERM_LABELS[which]} ${year}`;
  const fall = Number(TERM_DATE_BOUNDS.fall.start.slice(0, 4));
  const winter = Number(TERM_DATE_BOUNDS.winter.start.slice(0, 4));
  const thisWinter: PlanningTerm = {
    term: "winter",
    label: label("winter", winter),
    published: true,
  };

  return term === "fall"
    ? [{ term: "fall", label: label("fall", fall), published: true }, thisWinter]
    : [thisWinter, { term: "fall", label: label("fall", fall + 1), published: false }];
}

export interface SuggestionProgram {
  program: DegreeProgram;
  overrides: ReadonlySet<string>;
}

export interface SuggestionInput extends Omit<EligibilityContext, "planned"> {
  target: PlanningTerm;
  graph: RequisiteGraph;
  programs: readonly SuggestionProgram[];
  pinned: EligibilityContext["planned"];
  /** The picks for the term before, to build on. Full-year ones are still running. */
  assumed?: readonly string[];
  breadthIndex: BreadthIndex;
  breadthAssignments: BreadthAssignments;
  /** How many courses to pick. */
  count: number;
  /** How many of them can be full-year courses, which run in the winter as well. */
  fullYearCount?: number;
}

export interface ProgramReason {
  programId: string;
  programName: string;
  /** False when other courses could fill the same requirement. */
  required: boolean;
}

export interface Suggestion {
  code: string;
  course: Course;
  programs: ProgramReason[];
  /** Categories it moves forward. */
  breadth: BreadthCategory[];
  /** Courses the programs still need that list this one as a prerequisite. */
  leadsTo: string[];
  eligibility: EligibilityResult;
  /** Something in the prerequisites or corequisites to look into first. */
  check: string | null;
  full: boolean;
}

export interface SuggestedPick extends Suggestion {
  /** Other courses that would fill the same gap, best first. */
  alternatives: Suggestion[];
}

/** Courses already pinned for the term. */
export function pinnedInTerm(
  pinned: EligibilityContext["planned"],
  target: PlanningTerm,
): EligibilityContext["planned"] {
  return target.published
    ? pinned.filter((course) => courseAppliesToTerm(course.sectionCode, target.term))
    : [];
}

interface Candidate {
  code: string;
  course: Course;
  capacity: number;
  full: boolean;
}

interface Scored extends Suggestion {
  score: number;
  capacity: number;
  /** Identifies the gap it fills, so other fills can be listed with it. */
  gap: string;
}

export function suggestCourses(input: SuggestionInput): SuggestedPick[] {
  const { target, graph, breadthIndex, breadthAssignments, programs } = input;
  const { fullYearCount = Infinity } = input;
  if (input.count <= 0) return [];

  const assumed: EligibilityContext["planned"] = (input.assumed ?? []).map((courseCode) => ({
    courseCode,
    sectionCode: target.published ? assumedSection(graph, courseCode) ?? "F" : "S",
  }));
  const prior = [...input.pinned, ...assumed];
  const completed = passedCourses(input.completed);
  const counted = new Set([...Object.keys(completed), ...prior.map((pin) => pin.courseCode)]);
  // The exclusion guard only needs sections within the target academic year.
  const planned = new Map<string, SectionCode>();
  if (target.published) {
    for (const pin of prior) planned.set(pin.courseCode, pin.sectionCode);
  }
  let context: EligibilityContext = {
    completed,
    planned: target.published ? prior : prior.map((pin) => ({ ...pin, previousYear: true })),
    faculty: input.faculty,
    cumulativeGpa: input.cumulativeGpa,
    historyComplete: input.historyComplete,
    permissions: input.permissions,
  };
  const candidates = findCandidates(input, counted, planned, completed);

  // Most of the catalog never fills a gap. Check only the courses that do,
  // and reuse the result until an added companion could change it.
  const checks = new Map<Course, EligibilityResult>();
  function eligibilityFor(course: Course): EligibilityResult {
    const cached = checks.get(course);
    if (cached) return cached;
    const result = evaluateEligibility(course, graph, context);
    checks.set(course, result);
    return result;
  }

  // Open clauses change after every pick, but each clause accepts the same course codes.
  const matches = new Map<ProgramReq, Set<string>>();
  function accepts(req: ProgramReq, code: string): boolean {
    let codes = matches.get(req);
    if (!codes) {
      codes = new Set([...candidates.keys()].filter((candidate) => requirementAccepts(req, candidate)));
      matches.set(req, codes);
    }
    return codes.has(code);
  }

  const picks: SuggestedPick[] = [];
  const breadthPicks: Scored[] = [];
  const wantsBreadthPick = input.count >= 3;

  while (picks.length < input.count) {
    const { credits } = evaluateBreadth(counted, breadthIndex, breadthAssignments);
    const gaps = helpfulCategories(credits);
    const reserved =
      wantsBreadthPick &&
      picks.length === input.count - 1 &&
      picks.every((pick) => pick.breadth.length === 0);
    const scored = scoreCandidates(candidates, counted, gaps);
    const fullYearPicks = picks.filter(isFullYear).length;
    // Past a couple of breadth courses, what's left is the student's own choice.
    const eligible = scored.filter(
      (entry) =>
        isWorthListing(entry) &&
        (!isFullYear(entry) || fullYearPicks < fullYearCount) &&
        (!entry.gap.startsWith("breadth:") ||
          (breadthPicks.length < MAX_BREADTH_PICKS &&
            !breadthPicks.some((pick) => pick.breadth[0] === entry.breadth[0]))),
    );
    const first =
      (reserved && eligible.find((entry) => entry.breadth.length > 0)) || eligible[0];
    // Prefer a clear path for the same requirement, without losing a required
    // course to an unrelated elective just because its wording needs review.
    const best = first?.check
      ? eligible.find((entry) => entry.gap === first.gap && !entry.check) ?? first
      : first;

    if (!best) {
      break;
    }

    if (best.gap.startsWith("breadth:")) {
      breadthPicks.push(best);
    }

    const isOpenChoice = !best.programs.some((reason) => reason.required);

    picks.push({
      ...best,
      alternatives: isOpenChoice
        ? scored.filter((entry) => entry !== best && entry.gap === best.gap)
        : [],
    });
    counted.add(best.code);
    planned.set(best.code, best.course.sectionCode);
    candidates.delete(best.code);

    context = {
      ...context,
      planned: [...context.planned, { courseCode: best.code, sectionCode: best.course.sectionCode }],
    };
    for (const [course, { prereq, coreq }] of checks) {
      if (needsCheck(coreq.status) || prereq.options.includes(best.code)) checks.delete(course);
    }
  }

  // A later pick in the same column may supply the first pick's companion.
  for (const pick of picks) {
    if (!pick.check) continue;
    pick.eligibility = eligibilityFor(pick.course);
    pick.check = advice(pick.course, pick.eligibility, graph, context);
  }
  return picks;

  function scoreCandidates(
    pool: ReadonlyMap<string, Candidate>,
    taken: ReadonlySet<string>,
    gaps: readonly BreadthCategory[],
  ): Scored[] {
    // A work term or a "0.0 credit" project fills no gap in a program.
    const weights = Object.fromEntries(
      [...taken].map((code) => [code, publishedWeight(graph, code)]),
    );
    const standing = yearOfStudy(taken);
    const states = programs.map((entry) => programState(entry, weights, graph));
    const leads = leadsToByCode(states, graph, taken, context, target.term);
    const redundant = redundantCourses(programs, taken, graph);
    const insisted = new Set(states.flatMap((state) => insistedOn(state, taken)));
    const stillOpen = [...insisted].filter((code) => !isRuledOut(graph, code, taken));
    // A full course isn't worth waiting for when it rules out one a program asks for.
    const costsMore = ({ code, full }: Candidate) => {
      if (!full) return false;
      const withIt = new Set([...taken, code]);
      return stillOpen.some((other) => isRuledOut(graph, other, withIt));
    };
    const scored: Scored[] = [];

    for (const candidate of pool.values()) {
      const entry = scoreCandidate(candidate, {
        states,
        weights,
        standing,
        leads,
        gaps,
        breadth: breadthIndex.listed.get(candidate.code) ?? [],
        graph,
        context,
        eligibilityFor,
        accepts,
      });

      if (!entry) continue;
      if (!insisted.has(candidate.code) && (redundant.has(candidate.code) || costsMore(candidate))) {
        continue;
      }
      if (picks.length && isRuledOutForSection(graph, candidate.course, taken, planned, completed)) {
        candidates.delete(candidate.code);
        continue;
      }
      scored.push(entry);
    }

    return scored.sort(
      (left, right) =>
        right.score - left.score ||
        right.capacity - left.capacity ||
        left.code.localeCompare(right.code),
    );
  }
}

/** Everything offered in the term that the student could enrol in. */
function findCandidates(
  { target, graph }: SuggestionInput,
  counted: ReadonlySet<string>,
  planned: ReadonlyMap<string, SectionCode>,
  completed: CompletedCourses,
): Map<string, Candidate> {
  const candidates = new Map<string, Candidate>();

  for (const [code, node] of graph.nodes) {
    const course = offeringFor(node.offerings, target.term);

    if (
      !course ||
      // Suggestions follow the Arts & Science calendar and its credit rules.
      (course.faculty && course.faculty.code !== "ARTSC") ||
      counted.has(code) ||
      !courseCreditWeight(code) ||
      course.maxCredit === 0 ||
      isRuledOutForSection(graph, course, counted, planned, completed)
    ) {
      continue;
    }

    const capacity = lecturesRunning(course).reduce(
      (sum, section) => sum + section.maxEnrolment,
      0,
    );

    candidates.set(code, {
      code,
      course,
      capacity,
      // Enrolment this year says nothing about next year's.
      full: target.published && !hasAvailableSpace(course),
    });
  }

  return candidates;
}

export function isFullYear({ course }: Pick<Suggestion, "course">): boolean {
  return course.sectionCode === "Y";
}

/** A full-year course can start in the fall but not halfway through. */
function offeringFor(offerings: readonly Course[], term: Term): Course | undefined {
  const running = offerings.filter((course) => lecturesRunning(course).length > 0);

  return term === "fall"
    ? (running.find((course) => course.sectionCode === "F") ??
        running.find((course) => course.sectionCode === "Y"))
    : running.find((course) => course.sectionCode === "S");
}

/** Which offering a pick for the fall stands for: the same one it was picked as. */
function assumedSection(graph: RequisiteGraph, code: string): SectionCode | undefined {
  return offeringFor(graph.nodes.get(code)?.offerings ?? [], "fall")?.sectionCode;
}

/** The lectures that are going ahead, or the labs when a course has no lectures. */
function lecturesRunning(course: Course): Section[] {
  return course.cancelInd === "Y"
    ? []
    : course.sections.filter(
        (section) =>
          section.teachMethod === course.primaryTeachMethod && section.cancelInd !== "Y",
      );
}

function needsCheck(status: EligibilityStatus): boolean {
  return status === "review" || status === "grade-pending" || status === "missing";
}

/** Only name standalone options. One course in a pair would be misleading. */
function coreqCheck(node: ReqNode | null, result: RuleResult): string {
  const simple = node?.type === "course" ||
    (node?.type === "or" && node.children.every((child) => child.type === "course"));
  if (result.status === "missing" && simple && result.options.length) {
    return `Take it with ${result.options.slice(0, 2).join(" or ")}`;
  }
  return "Check its corequisites";
}

function advice(
  course: Course,
  eligibility: EligibilityResult,
  graph: RequisiteGraph,
  context: EligibilityContext,
): string | null {
  const { prereq, coreq } = eligibility;
  if (!needsCheck(prereq.status) && !needsCheck(coreq.status)) return null;

  const rules = needsCheck(prereq.status) || coreq.status === "missing"
    ? courseRequirements(course, graph)
    : null;
  const checks: string[] = [];
  if (needsCheck(prereq.status)) {
    const root = rules?.prereq.root;
    const options = root?.type === "or" ? root.children : [root];
    const pending = prereq.status === "grade-pending" && options.find((item) =>
      item?.type === "course" && item.minGrade !== undefined &&
      evaluateRule(item, "prereq", course, graph, context).status === "grade-pending",
    );
    checks.push(pending && pending.type === "course"
      ? `Needs ${pending.minGrade}% in ${pending.code}`
      : root?.type === "credits" && root.raw.length <= 70 && !root.besides
        ? `Prerequisite: ${root.raw}`
        : "Check its prerequisites");
  }
  if (needsCheck(coreq.status)) checks.push(coreqCheck(rules?.coreq.root ?? null, coreq));
  return checks.join(" · ");
}

/** 1 for a first-year student, up to 4. */
function yearOfStudy(codes: ReadonlySet<string>): number {
  let credits = 0;

  for (const code of codes) {
    credits += courseCreditWeight(code) ?? 0;
  }

  return Math.min(4, 1 + Math.floor(credits / 5));
}

interface OpenClause {
  key: string;
  req: ProgramReq;
  /** A list of electives to pick from, though it reads as "take all of these". */
  elective: boolean;
}

/**
 * The calendar often prints a program's elective groups as a bare list, which
 * parses as "all of". One worth most of the program can't be mandatory.
 */
function isElectiveList(req: ProgramReq, totalCredits: number | null): boolean {
  if (req.kind !== "allOf") {
    return false;
  }

  const listed = req.items.reduce(
    (sum, item) =>
      sum + (item.kind === "course" ? (courseCreditWeight(item.code) ?? 0) : 0),
    0,
  );

  return listed > Math.min(6, 0.6 * (totalCredits ?? Infinity));
}

interface ProgramState extends SuggestionProgram {
  progress: ProgramProgress;
  earned: number;
  open: OpenClause[];
  /** What `namedCourses` finds in all its requirements, met or not. */
  named: ReadonlyMap<string, boolean>;
}

function publishedWeight(graph: RequisiteGraph, code: string): number | null {
  return graph.nodes.get(code)?.offerings[0]?.maxCredit ?? null;
}

function programState(
  entry: SuggestionProgram,
  weights: Readonly<Record<string, number | null>>,
  graph: RequisiteGraph,
): ProgramState {
  const progress = evaluateProgram(entry.program, weights, entry.overrides, {
    engineeringCategory: engineeringCategory(graph),
  });
  const open: OpenClause[] = [];
  const named = new Map<string, boolean>();

  entry.program.completion?.sections.forEach((section, sectionIndex) => {
    section.clauses.forEach((clause, clauseIndex) => {
      const key = programClauseKey(sectionIndex, clauseIndex);

      const req = progress.clauses[key]?.effectiveReq ?? clause.req;
      if (!req || clause.advisory) return;
      const elective = isElectiveList(req, progress.totalCredits);
      namedCourses(req, !elective, named);

      if (progress.clauses[key]?.status !== "met") {
        open.push({ key, req, elective });
      }
    });
  });

  return { ...entry, progress, earned: earnedAcrossClauses(progress), open, named };
}

/** The program's own total is clamped, which would hide late progress. */
function earnedAcrossClauses(progress: ProgramProgress): number {
  return Object.values(progress.clauses).reduce(
    (sum, clause) => sum + clause.earnedCredits,
    0,
  );
}

/**
 * Courses the program asks for by name, so another program's alternatives can't
 * replace them. Leaves out subjects where it names the student's first-year
 * course as an option itself.
 */
function insistedOn(
  { open, named }: ProgramState,
  taken: ReadonlySet<string>,
): string[] {
  const settled = [...named].flatMap(([code, required]) =>
    !required && taken.has(code) && courseLevel(code) === 100 ? [courseSubject(code)] : [],
  );

  return open.flatMap(({ req, elective }) =>
    [
      ...[...namedCourses(req, !elective)].flatMap(([code, required]) => (required ? [code] : [])),
      ...(elective ? [] : sequencesIn(req)),
    ].filter((code) => !settled.includes(courseSubject(code))),
  );
}

/**
 * The courses of "(MAT158H1, MAT159H1)/ MAT157Y1". Two half courses and the year
 * course that covers both are one thing to ask for, not a choice of courses.
 */
function sequencesIn(req: ProgramReq): string[] {
  if (req.kind === "allOf") {
    return req.items.flatMap(sequencesIn);
  }

  if (req.kind !== "oneOf" || req.items.length !== 2) {
    return [];
  }

  const halves = req.items.find((item) => item.kind === "allOf");
  const year = req.items.find((item) => item.kind === "course");
  const codes = [...namedCourses(req).keys()];

  return halves?.items.length === 2 && halves.items.every((item) => item.kind === "course") &&
    year && courseCreditWeight(year.code) === 1 && new Set(codes.map(courseSubject)).size === 1
    ? codes
    : [];
}

interface LeadsTo {
  code: string;
  required: boolean;
}

/** For each missing prerequisite, the program courses still waiting on it. */
function leadsToByCode(
  states: readonly ProgramState[],
  graph: RequisiteGraph,
  taken: ReadonlySet<string>,
  context: EligibilityContext,
  term: Term,
): Map<string, LeadsTo[]> {
  const targets = new Map<string, boolean>();

  for (const state of states) {
    for (const { req, elective } of state.open) {
      for (const [code, required] of namedCourses(req, !elective)) {
        targets.set(code, required || (targets.get(code) ?? false));
      }
    }
  }

  // For leads only, look beyond this plan. A course already under way should
  // stop us from suggesting a second route into the same future requirement.
  const future = {
    ...context,
    planned: context.planned.map((pin) => ({ ...pin, previousYear: true })),
  };
  const known: Record<string, number | null> = {};

  for (const code of taken) {
    known[code] = context.completed[code] ?? null;
  }

  const courseFor = (code: string) => {
    const offerings = graph.nodes.get(code)?.offerings ?? [];
    return offeringFor(offerings, term) ?? offerings[0];
  };
  // One course listing two calculus sequences as alternatives settles it for the
  // others, which may only name half of one. A start the program itself still asks
  // for is no repeat.
  const restartsByCode = new Map<string, string[]>();
  for (const code of new Set(states.flatMap(({ named }) => [...named.keys()]))) {
    const course = courseFor(code);
    if (course) {
      const { prereq } = courseRequirements(course, graph);
      restartsByCode.set(code, restartsIn(prereq.root, known, graph));
    }
  }
  const shared = new Set([...restartsByCode.values()].flat().filter((code) => !targets.has(code)));
  const result = new Map<string, LeadsTo[]>();

  for (const [code, required] of targets) {
    if (taken.has(code)) {
      continue;
    }

    const course = courseFor(code);
    if (!course) continue;
    const { prereq } = evaluateEligibility(course, graph, future);
    if (!needsCheck(prereq.status)) continue;
    const restarts = restartsByCode.get(code);

    for (const missing of prereq.options) {
      if (taken.has(missing) || shared.has(missing) || restarts?.includes(missing)) continue;
      const list = result.get(missing) ?? [];
      list.push({ code, required });
      result.set(missing, list);
    }
  }

  for (const list of result.values()) {
    list.sort(
      (left, right) =>
        Number(right.required) - Number(left.required) ||
        (courseLevel(left.code) ?? 0) - (courseLevel(right.code) ?? 0) ||
        left.code.localeCompare(right.code),
    );
  }

  return result;
}

/** First-year courses that would start over something finished or under way. */
function restartsIn(
  node: ReqNode | null,
  known: CompletedCourses,
  graph: RequisiteGraph,
): string[] {
  if (node === null || !("children" in node)) {
    return [];
  }

  const weights = creditWeights(graph);
  const nested = node.children.flatMap((child) => restartsIn(child, known, graph));
  // Without sequences, a list that's met is just "any of these": having CHM135H1
  // for "BIO120H1/ CHM135H1/ CHM136H1" doesn't make CHM136H1 a repeat.
  const isAnyOf =
    evaluateReq(node, known, weights) === "met" && !node.children.some(({ type }) => type === "and");

  if (node.type !== "or" || isAnyOf) {
    return nested;
  }

  const options = node.children.map((child) => ({
    codes: collectCourseCodes(child),
    isMet: evaluateReq(child, known, weights) === "met",
  }));

  return [...nested, ...otherStarts(options, (code) => code in known, graph)];
}

/** One way to fill a requirement. */
interface Option {
  codes: readonly string[];
  isMet: boolean;
}

/**
 * First-year courses in the options next to the one taken: with MAT135H1 done,
 * "(MAT135H1, MAT136H1)/ MAT137Y1" leaves MAT136H1 to take, not a second
 * calculus. With MAT137Y1 done as well, it leaves nothing. An option that picks
 * up where the taken one ends is no repeat: CSC148H1 in "CSC108H1/ CSC148H1".
 */
function otherStarts(
  options: readonly Option[],
  isTaken: (code: string) => boolean,
  graph: RequisiteGraph,
): string[] {
  const subjects = new Set(
    options.flatMap(({ codes }) => codes.filter(isTaken)).map(courseSubject),
  );

  return [...subjects].flatMap((subject) => {
    const related = options.map(({ codes, isMet }) => ({
      codes: codes.filter((code) => courseSubject(code) === subject),
      isMet,
    }));
    const started = related.filter(({ codes }) => codes.some(isTaken));
    const settled = started
      .filter(({ isMet }) => isMet)
      .flatMap(({ codes }) => codes.filter(isTaken));
    // A finished option settles it, except when it's only the start of a longer one.
    const current = started.filter(
      ({ codes, isMet }) => isMet || settled.every((code) => codes.includes(code)),
    );
    const underWay = current.flatMap(({ codes }) => codes);
    const next = related.filter(
      (option) => !started.includes(option) && carriesOn(option.codes, underWay, graph),
    );
    const useful = new Set([...current, ...next].flatMap(({ codes }) => codes));

    return related
      .flatMap(({ codes }) => codes)
      .filter((code) => courseLevel(code) === 100 && !useful.has(code));
  });
}

/**
 * Whether an option carries on from the courses under way instead of starting
 * over. MAT149H1 can follow MAT135H1, but "(MAT148H1, MAT149H1)" begins again.
 */
function carriesOn(
  codes: readonly string[],
  underWay: readonly string[],
  graph: RequisiteGraph,
): boolean {
  return codes
    .filter((code) => courseLevel(code) === 100)
    .every((code) =>
      [...underWay, ...codes].some(
        (earlier) => earlier !== code && buildsOn(graph, code, earlier),
      ),
    );
}

/** Whether `code` names `earlier` in its prerequisites. */
function buildsOn(graph: RequisiteGraph, code: string, earlier: string): boolean {
  return (graph.edgesTo.get(code) ?? []).some(({ kind, from }) => kind === "prereq" && from === earlier);
}

/** Every course a requirement names, and whether nothing else could replace it. */
function namedCourses(
  req: ProgramReq,
  required = true,
  result = new Map<string, boolean>(),
): Map<string, boolean> {
  if (req.kind === "course") {
    result.set(req.code, required || (result.get(req.code) ?? false));
  } else if (req.kind === "allOf") {
    req.items.forEach((item) => namedCourses(item, required, result));
  } else if (req.kind === "oneOf") {
    req.items.forEach((item) => namedCourses(item, false, result));
  } else if (req.kind === "chooseCredits") {
    req.from.forEach((item) => namedCourses(item, required && needsAll(req), result));
  }

  return result;
}

/** "1.0 credit from A, B" with two half credits leaves nothing to choose. */
function needsAll(req: Extract<ProgramReq, { kind: "chooseCredits" }>): boolean {
  const available = req.from.reduce(
    (sum, item) =>
      sum + (item.kind === "course" ? (courseCreditWeight(item.code) ?? 0) : Infinity),
    0,
  );

  return available <= req.credits || req.minCourses === req.from.length;
}

interface Choice {
  /** "open" is a pool of any subject, which hardly narrows things down. */
  kind: "required" | "named" | "pool" | "open";
  /** Path to the choice inside the requirement. */
  path: string;
}

/** The innermost choice in `req` that `code` would settle. */
function choiceFor(req: ProgramReq, code: string, path = ""): Choice | null {
  switch (req.kind) {
    case "course":
      return req.code === code ? { kind: "required", path } : null;
    case "allOf":
      for (const [index, item] of req.items.entries()) {
        const choice = choiceFor(item, code, `${path}.${index}`);

        if (choice) {
          return choice;
        }
      }

      return null;
    case "oneOf":
    case "chooseCredits": {
      const options = req.kind === "oneOf" ? req.items : req.from;
      const match = options.find((item) => requirementAccepts(item, code));

      if (!match) {
        return null;
      }

      if (req.kind === "chooseCredits" && needsAll(req)) {
        return { kind: "required", path };
      }

      return {
        kind: namedCourses(match).has(code) ? "named" : (choiceFor(match, code)?.kind ?? "pool"),
        path,
      };
    }
    case "pool":
      return requirementAccepts(req, code)
        ? { kind: req.subject || req.subjects ? "pool" : "open", path }
        : null;
    case "coverage":
    case "text":
      return null;
  }
}

const CHOICE_SCORE: Record<Choice["kind"], number> = {
  required: 10,
  named: 6,
  pool: 3,
  open: 1,
};
/** Below this a pick would be arbitrary. */
const MIN_SCORE = 1;
const FULL_PENALTY = 3;
const CHECK_PENALTY = 3;

/** Capacity and unresolved conditions affect order, not usefulness to a program. */
function isWorthListing({ score, full, check }: Scored): boolean {
  return score + (full ? FULL_PENALTY : 0) + (check ? CHECK_PENALTY : 0) >= MIN_SCORE;
}

interface ScoreContext {
  states: readonly ProgramState[];
  weights: Readonly<Record<string, number | null>>;
  standing: number;
  leads: ReadonlyMap<string, LeadsTo[]>;
  gaps: readonly BreadthCategory[];
  breadth: readonly BreadthCategory[];
  graph: RequisiteGraph;
  context: EligibilityContext;
  eligibilityFor: (course: Course) => EligibilityResult;
  accepts: (req: ProgramReq, code: string) => boolean;
}

function scoreCandidate(
  candidate: Candidate,
  { states, weights, standing, leads, gaps, breadth, graph, context, eligibilityFor, accepts }: ScoreContext,
): Scored | null {
  const { code } = candidate;
  const programs: ProgramReason[] = [];
  let score = 0;
  let gap: string | null = null;
  let gapScore = 0;

  for (const { program, overrides, open, earned } of states) {
    const accepting = open.filter(({ req }) => accepts(req, code));

    if (accepting.length === 0) {
      continue;
    }

    // Skip the program evaluation for a known missing prerequisite.
    if (eligibilityFor(candidate.course).prereq.status === "missing") return null;
    const after = evaluateProgram(program, { ...weights, [code]: candidate.course.maxCredit }, overrides, {
      engineeringCategory: engineeringCategory(graph),
    });
    const clause = accepting.find(({ key }) =>
      after.clauses[key]?.matchedCourses.includes(code),
    );
    const choice =
      clause &&
      (clause.elective
        ? { kind: "pool" as const, path: "" }
        : choiceFor(clause.req, code));

    if (
      !choice ||
      earnedAcrossClauses(after) <= earned ||
      (choice.kind !== "required" &&
        !isRegularCourse(candidate.course, standing, choice.kind))
    ) {
      continue;
    }

    programs.push({
      programId: program.id,
      programName: program.name,
      required: choice.kind === "required",
    });
    score += CHOICE_SCORE[choice.kind];

    if (CHOICE_SCORE[choice.kind] > gapScore) {
      gapScore = CHOICE_SCORE[choice.kind];
      gap = `${program.id}:${clause.key}${choice.path}`;
    }
  }

  const leadsTo = leads.get(code) ?? [];
  const leadsToRequired = leadsTo.some((lead) => lead.required);
  const fills = breadthContribution(code, breadth)
    .map(([category]) => category)
    .filter((category) => gaps.includes(category));
  const level = (courseLevel(code) ?? 100) / 100;

  if (programs.length === 0) {
    if (leadsToRequired) {
      gap = `prerequisite:${leadsTo.find((lead) => lead.required)!.code}`;
      score = 3;
    } else if (
      fills.length > 0 &&
      level <= 2 &&
      !isRestricted(candidate.course) &&
      isRegularCourse(candidate.course, standing)
    ) {
      gap = `breadth:${fills[0]}`;
      score = 4;
    }
  }

  if (gap === null) {
    return null;
  }

  const eligibility = eligibilityFor(candidate.course);
  if (eligibility.prereq.status === "missing") return null;
  if (gap.startsWith("breadth:") && needsCheck(eligibility.status)) return null;
  const check = advice(candidate.course, eligibility, graph, context);

  score += Math.min(4, 2 * leadsTo.filter((lead) => lead.required).length);
  score += leadsTo.length > 0 ? 1 : 0;
  score += fills.length > 0 ? 1.5 : 0;
  score -= Math.max(0, level - standing) * 3 + (level - 1) * 0.75;
  score -= candidate.full ? FULL_PENALTY : 0;
  score -= check ? CHECK_PENALTY : 0;

  return {
    code,
    course: candidate.course,
    programs,
    breadth: fills,
    leadsTo: leadsTo.map((lead) => lead.code),
    eligibility,
    check,
    full: candidate.full,
    score,
    capacity: candidate.capacity,
    gap,
  };
}

/** Every lecture is held for certain students or needs a department's approval. */
function isRestricted(course: Course): boolean {
  return lecturesRunning(course).every((section) =>
    /^(?:R[12]|E)/.test(section.enrolmentInd),
  );
}

const SUPERVISED_COURSE =
  /\b(?:special project|independent|directed|supervised|research opportunity|rsch)\b/i;

/**
 * Research placements, exchanges and independent studies take an application,
 * so they are only suggested when a program names them for upper years.
 * First-year seminars are only for first years.
 */
function isRegularCourse(
  { code, name }: Course,
  standing: number,
  kind: Choice["kind"] = "pool",
): boolean {
  const number = Number(code.match(/\d{3}/)?.[0] ?? 0);

  if (number === 199) {
    return standing === 1;
  }

  return (
    (number % 100 < 90 && !SUPERVISED_COURSE.test(name)) ||
    (number >= 400 && kind === "named")
  );
}

/**
 * Items that stand in for each other. Single courses in a credit list can be
 * taken together, but a first-year sequence such as the one in "1.0 credit from
 * (MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1)/ MAT137Y1" is a route of its own.
 */
function alternativesIn(req: ProgramReq): ProgramReq[][] {
  if (req.kind === "oneOf") {
    return [req.items];
  }

  if (req.kind !== "chooseCredits") {
    return [];
  }

  const singles = new Set(
    req.from.flatMap((item) => (item.kind === "course" ? [item.code] : [])),
  );
  const starts = req.from.filter((item) =>
    [...namedCourses(item).keys()].some((code) => courseLevel(code) === 100),
  );
  const sequences = starts.filter((item) => isSequence(item, singles));
  const others = starts.filter((item) => !sequences.includes(item));

  return others.length === 0 || sequences.length === 0
    ? [sequences]
    : others.map((item) => [item, ...sequences]);
}

/**
 * Remarks parse as "take all of these" too. "CSC108H1 recommended" names a single
 * course, and "PHY151H1, PHY152H1 recommended" ones the list already counts one
 * at a time.
 */
function isSequence(item: ProgramReq, singles: ReadonlySet<string>): boolean {
  return (
    item.kind === "allOf" &&
    item.items.filter(({ kind }) => kind !== "text").length > 1 &&
    [...namedCourses(item).keys()].some((code) => !singles.has(code))
  );
}

/**
 * First-year courses that repeat one already taken: once MAT137Y1 has settled
 * "MAT133Y1 / MAT137Y1", MAT133Y1 is no use elsewhere either, even though the
 * calendar doesn't list the two as exclusions.
 */
function redundantCourses(
  programs: readonly SuggestionProgram[],
  taken: ReadonlySet<string>,
  graph: RequisiteGraph,
): Set<string> {
  const redundant = new Set<string>();

  const visit = (req: ProgramReq): void => {
    for (const items of alternativesIn(req)) {
      const options = items.map((item) => ({
        codes: [...namedCourses(item).keys()],
        isMet: evaluateRequirement(item, taken) === "met",
      }));

      otherStarts(options, (code) => taken.has(code), graph).forEach((code) =>
        redundant.add(code),
      );
    }

    if (req.kind === "allOf" || req.kind === "oneOf") {
      req.items.forEach(visit);
    } else if (req.kind === "chooseCredits") {
      req.from.forEach(visit);
    }
  };

  for (const { program } of programs) {
    program.completion?.sections.forEach((section) =>
      section.clauses.forEach((clause) => clause.req && visit(clause.req)),
    );
  }

  return redundant;
}
