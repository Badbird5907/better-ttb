import type { Course, DayNumber, Section, TeachMethod } from "@better-ttb/shared";
import { selectionSatisfiesLinkage, weekPhase } from "@better-ttb/shared";

import { conflictsBetweenSections, meetingsConflict, possibleConflicts } from "./conflicts";
import {
  buildEvaluationContext,
  evaluateRules,
  scoreMetrics,
  violatesHardRules,
} from "./rules";
import { groupSections, possibleWalkDays, type Choice, type Step } from "./layouts";
import { compareCandidates, createShortlist, tradeoffs, type Layout } from "./shortlist";
import type {
  CandidateTimetable,
  CourseInput,
  GenerationResult,
  GeneratorConfig,
  RuleMetric,
  SelectedSection,
  Selection,
  Term,
  TimetableConflict,
} from "./types";
import { activeMeetings, isCancelled } from "./time";

interface CoursePlan {
  inputIndex: number;
  courseCode: string;
  steps: Step[];
  /** Activity pairs from a minimum-clash official selection. */
  unavoidablePairs: string[];
}

const MAX_VARIANTS = 64;
const DEFAULT_MAX_RESULTS = 20;
const DEFAULT_MAX_COMBINATIONS = 500_000;
const TEACH_METHOD_ORDER = new Map<string, number>([
  ["LEC", 0],
  ["TUT", 1],
  ["PRA", 2],
]);

export function generate(
  courses: readonly CourseInput[],
  config: GeneratorConfig,
): GenerationResult {
  const maxResults = normalizePositiveInteger(config.maxResults, DEFAULT_MAX_RESULTS);
  const maxCombinations = normalizeNonNegativeInteger(
    config.maxCombinations,
    DEFAULT_MAX_COMBINATIONS,
  );
  const walkDays = possibleWalkDays(courses);
  const plans = courses.map((course, index) => buildCoursePlan(course, index, config, walkDays));
  const stats = { enumerated: 0, pruned: 0, feasible: 0, exhaustive: true };
  const impossible = plans.find(plan => !plan.steps.length);
  if (impossible) {
    return {
      candidates: [], stats,
      infeasible: {
        reason: `No selectable sections for ${impossible.courseCode}. Check locks, exclusions, closed or cancelled sections.`,
        conflictingCourses: [impossible.courseCode],
      },
    };
  }

  // Determining unavoidable official clashes can itself be combinatorial.
  // Give that proof a separate bounded allowance, shared across all courses.
  const proof = { remaining: maxCombinations };
  for (const plan of plans) {
    if (plan.steps.length < 2) continue;
    const minimum = minimumClashes(courses[plan.inputIndex]!.course, proof);
    if (minimum === null) {
      return { candidates: [], stats: { ...stats, enumerated: maxCombinations, exhaustive: false } };
    }
    plan.unavoidablePairs = minimum;
  }

  const size = (plan: CoursePlan) => plan.steps.reduce((n, step) => n * step.groups.length, 1);
  const steps = [...plans].sort((a, b) => size(a) - size(b) || a.inputIndex - b.inputIndex)
    .flatMap(plan => plan.steps);
  const shortlist = createShortlist(maxResults);
  const hasHardRules = config.rules.some(rule => rule.mode === "hard");
  const contextFor = (path: SelectedSection[]) =>
    buildEvaluationContext(path, config.buildings, config.walkSeconds);
  const shape: number[] = [];
  const implicated = new Set<number>();
  const implicatedFixed = new Set<string>();
  const fixed = config.fixedSections ?? [];
  const fixedWarnings = fixed.some(hasUncertainMeetings);

  function blocked(path: Choice[], choice: Choice): boolean {
    // Only a new phase can make an earlier possible overlap definite. Keep
    // the common weekly case incremental, including for long search paths.
    const recheck = !config.allowConflicts && choice.section.meetingTimes.some(
      meeting => meeting.alternateWeeks && weekPhase(meeting.alternateWeeks),
    );
    for (let i = recheck ? 0 : path.length - 1; i < path.length; i++) {
      const item = path[i]!;
      const plan = plans[item.inputIndex]!;
      const year = item.sectionCode === "Y";
      // Activities of each course are consecutive. Check its internal pairs
      // once, using the whole path to resolve any opposite phases.
      if (plan.steps.length > 1 && path[i + 1]?.inputIndex !== item.inputIndex) {
        const own = path.filter(entry => entry.inputIndex === item.inputIndex).map(entry => entry.section);
        if (own.length > 1) {
          const unlinked = item === choice && !selectionSatisfiesLinkage(own);
          if (unlinked || (!config.allowConflicts &&
            clashingPairs(own, path, year ? fixed : undefined).length > plan.unavoidablePairs.length)) {
            implicated.add(item.inputIndex);
            implicated.add(choice.inputIndex);
            return true;
          }
        }
      }
      if (config.allowConflicts) continue;
      for (let j = 0; j < i; j++) {
        const other = path[j]!;
        if (other.inputIndex === item.inputIndex || !termsIntersect(other.sectionCode, item.sectionCode)) continue;
        const saved = year && other.sectionCode === "Y" ? fixed : undefined;
        if (sectionsHaveMeetingConflict(other.section, item.section, path, saved)) {
          implicated.add(item.inputIndex);
          implicated.add(other.inputIndex);
          return true;
        }
      }
      if (!year) continue;
      for (const saved of fixed) {
        if (sectionsHaveMeetingConflict(item.section, saved.section, path, fixed)) {
          implicated.add(item.inputIndex);
          implicatedFixed.add(saved.courseCode);
          return true;
        }
      }
    }
    return false;
  }

  function violates(path: Choice[], partial: boolean, context = contextFor(path)) {
    if (!violatesHardRules(config.rules, context, { partial })) return false;
    for (const item of path) implicated.add(item.inputIndex);
    return true;
  }

  function evaluate(path: SelectedSection[], context = contextFor(path)): CandidateTimetable {
    const metrics = evaluateRules(config.rules, context);
    const candidate = makeCandidate(path, metrics, scoreMetrics(config.rules, metrics), context.extras);
    if (fixedWarnings || path.some(hasUncertainMeetings)) {
      const warnings = possibleConflicts(path, fixed);
      if (warnings.length) candidate.possibleConflicts = warnings;
    }
    if (config.allowConflicts) {
      const conflicts = describeClashes(path, plans, fixed, config.term);
      if (conflicts.length) candidate.conflicts = conflicts;
    }
    return candidate;
  }

  // Each depth fixes one course/activity's visible blocks. All hidden choices
  // for the same complete week flow through the same leaf, even if a later
  // activity rules out the first (or all but one) of the earlier choices.
  function* extend(prefixes: Iterable<Choice[]>, group: Choice[]): Generator<Choice[]> {
    for (const prefix of prefixes) {
      for (const choice of group) {
        if (stats.enumerated >= maxCombinations) {
          stats.exhaustive = false;
          return;
        }
        stats.enumerated++;
        const path = [...prefix, choice];
        if (blocked(path, choice) ||
          (hasHardRules && path.length < steps.length && violates(path, true))) {
          stats.pruned++;
          continue;
        }
        yield path;
      }
    }
  }

  function visit(depth: number, prefixes: Iterable<Choice[]>) {
    const step = steps[depth];
    if (!step) {
      let layout: Layout | undefined;
      for (const path of prefixes) {
        const context = contextFor(path);
        if (hasHardRules && violates(path, false, context)) {
          stats.pruned++;
          continue;
        }
        const count = path.reduce((n, choice) => n * choice.alternatives.length, 1);
        stats.feasible += count;
        const candidate = evaluate(path, context);
        if (!layout) {
          layout = { best: candidate, count: 0, variants: [], shape: shape.join(","), ...tradeoffs(context, config.term) };
        } else if (compareCandidates(candidate, layout.best, config.term) < 0) {
          layout.best = candidate;
          Object.assign(layout, tradeoffs(context, config.term));
        }
        layout.count += count;
        if (layout.variants.length < MAX_VARIANTS) layout.variants.push(path);
      }
      if (layout) shortlist.add(layout);
      return;
    }

    for (const [index, group] of step.groups.entries()) {
      if (!stats.exhaustive) break;
      const paths = reusable(() => extend(prefixes, group));
      if (paths[Symbol.iterator]().next().done) continue;
      if (step.method !== "TUT") shape.push(index);
      visit(depth + 1, paths);
      if (step.method !== "TUT") shape.pop();
    }
  }

  visit(0, [[]]);
  const candidates = shortlist.results().map(layout => materialize(layout, evaluate));
  const result: GenerationResult = { candidates, stats };
  const overlapping = plans.filter(plan => plan.unavoidablePairs.length > 0).map(plan => plan.courseCode);
  if (overlapping.length) result.unavoidableOverlaps = overlapping;
  if (!candidates.length && stats.exhaustive) {
    const codes = plans.filter(plan => implicated.has(plan.inputIndex)).map(plan => plan.courseCode);
    codes.push(...implicatedFixed);
    result.infeasible = {
      reason: `No feasible timetable for ${codes.join(", ")}. Check locks, linked sections, time clashes and hard rules.`,
      conflictingCourses: codes,
    };
  }
  return result;
}

/**
 * Only retain a small prefix of each lazy product. Larger products are
 * replayed on demand under the same search budget, never allocated in full.
 */
function reusable<T>(create: () => Generator<T>): Iterable<T> {
  const cache: T[] = [];
  let source = create();
  let complete = false;
  return {
    *[Symbol.iterator]() {
      yield* cache;
      if (complete) return;
      if (cache.length === MAX_VARIANTS) {
        source = create();
        for (let i = 0; i < cache.length; i++) if (source.next().done) return;
      }
      while (cache.length < MAX_VARIANTS) {
        const item = source.next();
        if (item.done) {
          complete = true;
          return;
        }
        cache.push(item.value);
        yield item.value;
      }
      yield* source;
    },
  };
}

/** Sample each activity before letting a single large group fill the variant cap. */
function* expand(path: Choice[]): Generator<SelectedSection[]> {
  yield path;
  for (let i = 1; path.some(choice => i < choice.alternatives.length); i++) {
    for (const choice of path) {
      const section = choice.alternatives[i];
      if (section) yield path.map(item => item === choice ? { ...item, section } : item);
    }
  }
  if (path.filter(choice => choice.alternatives.length > 1).length < 2) return;
  // Mixed-radix enumeration of the remaining combinations (two or more swaps).
  for (let offset = 1; ; offset++) {
    let index = offset;
    let swaps = 0;
    const actual = path.map(choice => {
      const digit = index % choice.alternatives.length;
      index = Math.floor(index / choice.alternatives.length);
      if (!digit) return choice;
      swaps++;
      return { ...choice, section: choice.alternatives[digit]! };
    });
    if (index) return;
    if (swaps > 1) yield actual;
  }
}

function materialize(layout: Layout, evaluate: (path: SelectedSection[]) => CandidateTimetable) {
  const { best, count } = layout;
  if (count === 1) return best;
  const variants: CandidateTimetable[] = [];
  // Round-robin across evaluated paths, rebuilding labels, warnings and
  // transfers for the actual section IDs only for layouts on the shortlist.
  const sources = layout.variants.map(expand);
  while (sources.length && variants.length < MAX_VARIANTS - 1) {
    const source = sources.shift()!;
    const next = source.next();
    if (next.done) continue;
    sources.push(source);
    const variant = evaluate(next.value);
    if (compareCandidates(variant, best) !== 0) variants.push(variant);
  }
  return { ...best, variants: variants.sort(compareCandidates), variantCount: count };
}

function buildCoursePlan(
  input: CourseInput,
  inputIndex: number,
  config: GeneratorConfig,
  walkDays: ReadonlySet<DayNumber>,
): CoursePlan {
  const plan: CoursePlan = { inputIndex, courseCode: input.course.code, steps: [], unavoidablePairs: [] };
  const active = input.course.sections.filter(section => !isCancelled(section));
  const methods = new Set(active.map(section => section.teachMethod));
  if (Object.keys(input.locked ?? {}).some(method => !methods.has(method))) return plan;
  const excluded = new Set(input.excludedSections);
  for (const method of sortTeachMethods([...methods])) {
    const lock = input.locked?.[method];
    // Closed sections still establish a required activity, and a lock can
    // retain an existing enrolment even when new enrolments are closed.
    const sections = active.filter(section => section.teachMethod === method && !excluded.has(section.name) &&
      (lock ? section.name === lock : section.openLimitInd !== "C")).sort(compareSections);
    if (!sections.length) return { ...plan, steps: [] };
    plan.steps.push(groupSections(input, inputIndex, method, sections, config, walkDays));
  }
  return plan;
}

function describeClashes(
  path: SelectedSection[],
  plans: CoursePlan[],
  fixed: SelectedSection[],
  term?: Term,
): TimetableConflict[] {
  const conflicts: TimetableConflict[] = [];
  const ordered = [...path].sort(compareSelectedSections);
  const selection = fixed.length ? [...ordered, ...fixed] : ordered;
  const internal = new Map<CoursePlan, TimetableConflict[][]>();
  const label = (item: SelectedSection) => `${item.courseCode} ${item.section.name}`;
  for (const [i, first] of ordered.entries()) {
    const plan = plans[first.inputIndex]!;
    const end = first.sectionCode === "Y" ? selection.length : ordered.length;
    for (let j = i + 1; j < end; j++) {
      const second = selection[j]!;
      if (!termsIntersect(first.sectionCode, second.sectionCode)) continue;
      const saved = j >= ordered.length;
      const context = saved || (first.sectionCode === "Y" && second.sectionCode === "Y") ? selection : path;
      const pair = conflictsBetweenSections(first.section, second.section, context, term);
      if (!pair.length) continue;
      for (const conflict of pair) {
        conflict.first = label(first);
        conflict.second = label(second);
        if (saved) conflict.term = second.sectionCode === "F" ? "fall" : "winter";
      }
      if (first.inputIndex !== second.inputIndex || !plan.unavoidablePairs.length) {
        conflicts.push(...pair);
        continue;
      }
      // The official allowance is per activity pair, even if the pair meets
      // several times. Exempt the pairs seen in the proof first, so a new
      // clash cannot displace a compulsory one just by being longer.
      const groups = internal.get(plan) ?? [];
      if (plan.unavoidablePairs.includes(activityPair(first.section, second.section))) groups.unshift(pair);
      else groups.push(pair);
      internal.set(plan, groups);
    }
  }
  for (const [plan, groups] of internal) {
    for (const pair of groups.slice(plan.unavoidablePairs.length)) conflicts.push(...pair);
  }
  return conflicts;
}

/**
 * The fewest clashes any official combination of a course's sections has with
 * itself: 0 for nearly every course.
 *
 * Some courses only run with an overlap. All of ESC301H1's tutorials share an
 * hour with its one lecture, and everyone enrolled takes both. The course is
 * judged as offered, closed sections included, so a clash that comes from a
 * lock or an exclusion the student could undo does not count.
 */
export function unavoidableClashes(course: Course): number {
  return minimumClashes(course, { remaining: Infinity })!.length;
}

function minimumClashes(course: Course, proof: { remaining: number }): string[] | null {
  const sectionsByMethod = new Map<TeachMethod, Section[]>();

  for (const section of course.sections) {
    if (isCancelled(section)) continue;
    const group = sectionsByMethod.get(section.teachMethod);
    if (group) group.push(section);
    else sectionsByMethod.set(section.teachMethod, [section]);
  }

  if (sectionsByMethod.size < 2) return [];
  // Almost all courses have an immediate zero-clash witness. For harder
  // cases, collapse official aliases too, before trying the full product.
  const first = [...sectionsByMethod.values()].map(group => group[0]!);
  if (selectionSatisfiesLinkage(first) && countClashes(first) === 0) return [];
  const groups = [...sectionsByMethod].map(([method, sections]) =>
    groupSections({ course }, 0, method, sections, { rules: [] }, new Set()).groups
      .flatMap(group => group.map(choice => choice.section)),
  ).sort((a, b) => a.length - b.length);
  let best: string[] | undefined;
  const search = (chosen: Section[], clashes: number) => {
    if (best && clashes >= best.length) {
      return;
    }

    const group = groups[chosen.length];

    if (!group) {
      // A third section can turn two possible overlaps into definite ones.
      const pairs = clashingPairs(chosen);
      if (!best || pairs.length < best.length) best = pairs;
      return;
    }

    for (const section of group) {
      if (best?.length === 0 || --proof.remaining < 0) return;
      const next = [...chosen, section];
      if (!selectionSatisfiesLinkage(next)) continue;
      const added = chosen.filter(other => sectionsHaveMeetingConflict(other, section));
      search(next, clashes + added.length);
    }
  };

  search([], 0);
  if (proof.remaining < 0) return null;

  // No combination may be linked at all, which is a different problem.
  return best ?? [];
}

/** How many pairs of a course's own chosen sections overlap. */
export function countClashes(sections: readonly Section[]): number {
  return clashingPairs(sections).length;
}

function activityPair(first: Section, second: Section): string {
  return [first.teachMethod, second.teachMethod].sort().join("|");
}

function clashingPairs(
  sections: readonly Section[],
  selection: readonly Pick<SelectedSection, "section">[] = sections.map(section => ({ section })),
  fixed?: readonly SelectedSection[],
): string[] {
  const pairs: string[] = [];
  for (let i = 0; i < sections.length; i++) {
    const first = sections[i]!;
    for (let j = i + 1; j < sections.length; j++) {
      const second = sections[j]!;
      if (sectionsHaveMeetingConflict(first, second, selection, fixed)) pairs.push(activityPair(first, second));
    }
  }
  return pairs;
}

function termsIntersect(
  firstSectionCode: CourseInput["course"]["sectionCode"],
  secondSectionCode: CourseInput["course"]["sectionCode"],
): boolean {
  return firstSectionCode === secondSectionCode || firstSectionCode === "Y" || secondSectionCode === "Y";
}

function hasUncertainMeetings({ section }: SelectedSection): boolean {
  return section.meetingTimes.some(meeting => meeting.reservedTest || meeting.alternateWeeks?.campus);
}

function makeCandidate(
  selectedSections: readonly SelectedSection[],
  metrics: RuleMetric[],
  score: number,
  extras: CandidateTimetable["extras"],
): CandidateTimetable {
  const selections: Selection[] = [...selectedSections]
    .sort(compareSelectedSections)
    .map((selectedSection) => ({
      courseCode: selectedSection.courseCode,
      sectionCode: selectedSection.sectionCode,
      teachMethod: selectedSection.teachMethod,
      sectionName: selectedSection.section.name,
    }));

  const pairingAdvice: string[] = [];
  for (const { inputIndex, courseCode, section } of selectedSections) {
    if (section.teachMethod !== "PRA" || !section.recommendedPartner) continue;
    const tutorial = selectedSections.find((entry) =>
      entry.inputIndex === inputIndex && entry.teachMethod === "TUT",
    )?.section;
    if (tutorial?.recommendedPartner && tutorial.name !== section.recommendedPartner) {
      pairingAdvice.push(
        `${courseCode} recommends pairing ${section.name} with ${section.recommendedPartner} or ${tutorial.recommendedPartner} with ${tutorial.name}.`,
      );
    }
  }

  return {
    ...(pairingAdvice.length && { pairingAdvice }),
    selections,
    score,
    metrics,
    extras,
  };
}

function compareSelectedSections(first: SelectedSection, second: SelectedSection): number {
  return (
    first.inputIndex - second.inputIndex ||
    compareTeachMethods(first.teachMethod, second.teachMethod) ||
    first.section.name.localeCompare(second.section.name)
  );
}

function compareSections(first: Section, second: Section): number {
  return (
    compareTeachMethods(first.teachMethod, second.teachMethod) ||
    first.name.localeCompare(second.name)
  );
}

function sortTeachMethods(methods: TeachMethod[]): TeachMethod[] {
  return [...methods].sort(compareTeachMethods);
}

function compareTeachMethods(first: TeachMethod, second: TeachMethod): number {
  const firstRank = TEACH_METHOD_ORDER.get(first) ?? 100;
  const secondRank = TEACH_METHOD_ORDER.get(second) ?? 100;

  return firstRank - secondRank || first.localeCompare(second);
}

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
}

function normalizeNonNegativeInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.floor(value));
}

export function sectionsHaveMeetingConflict(
  first: Section,
  second: Section,
  existing?: readonly Pick<SelectedSection, "section">[],
  added?: readonly Pick<SelectedSection, "section">[],
): boolean {
  for (const firstMeeting of activeMeetings(first)) {
    for (const secondMeeting of activeMeetings(second)) {
      if (meetingsConflict(firstMeeting, secondMeeting, existing, added)) {
        return true;
      }
    }
  }

  return false;
}

