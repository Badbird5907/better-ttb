import type { Course, Section, TeachMethod } from "@better-ttb/shared";
import { selectionSatisfiesLinkage } from "@better-ttb/shared";

import { meetingsConflict, possibleConflicts } from "./conflicts";
import {
  buildEvaluationContext,
  evaluateRules,
  scoreMetrics,
  violatesHardRules,
} from "./rules";
import type {
  CandidateTimetable,
  CourseInput,
  GenerationResult,
  GeneratorConfig,
  RuleMetric,
  SelectedSection,
  Selection,
} from "./types";
import {
  activeMeetings,
  isCancelled,
  sectionDeliveryModes,
  sectionInstructorText,
  termsForSectionCode,
} from "./time";

interface CoursePlan {
  inputIndex: number;
  courseCode: string;
  sectionCode: CourseInput["course"]["sectionCode"];
  choices: CourseChoice[];
  /** Clashes inside every choice, because the official timetable leaves no other. */
  clashes: number;
}

interface CourseChoice {
  key: string;
  selectedSections: SelectedSection[];
}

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
  const plans = courses.map((courseInput, index) => buildCoursePlan(courseInput, index));
  const stats = {
    enumerated: 0,
    pruned: 0,
    feasible: 0,
    exhaustive: true,
  };
  const impossiblePlan = plans.find((plan) => plan.choices.length === 0);

  if (impossiblePlan) {
    return {
      candidates: [],
      stats,
      infeasible: {
        reason: `No selectable sections for ${impossiblePlan.courseCode}. Check locks, exclusions, closed or cancelled sections, or sections that must be taken together (linked sections).`,
        conflictingCourses: [impossiblePlan.courseCode],
      },
    };
  }

  const orderedPlans = [...plans].sort(
    (first, second) =>
      first.choices.length - second.choices.length || first.inputIndex - second.inputIndex,
  );
  // Source of truth for kept candidates, keyed by schedule fingerprint so that
  // sections differing only in name (e.g. TUT0101 vs TUT0102 with identical
  // meetings) collapse into a single candidate. `stats.feasible` still counts
  // every feasible combination — dedupe only affects the kept list.
  const candidatesByFingerprint = new Map<string, CandidateTimetable>();
  let stoppedForBudget = false;

  const pushCandidate = (candidate: CandidateTimetable, fingerprint: string) => {
    const existing = candidatesByFingerprint.get(fingerprint);

    // Keep the strictly higher-scoring candidate; ties keep the existing/first.
    if (existing && compareCandidates(candidate, existing) >= 0) {
      return;
    }

    candidatesByFingerprint.set(fingerprint, candidate);
  };

  const hasHardRules = config.rules.some((rule) => rule.mode === "hard");
  const dfs = (depth: number, selectedSections: SelectedSection[]) => {
    if (stoppedForBudget) {
      return;
    }

    if (depth === orderedPlans.length) {
      const context = buildEvaluationContext(selectedSections, config.buildings, config.walkSeconds);

      if (violatesHardRules(config.rules, context, { partial: false })) {
        stats.pruned += 1;
        return;
      }

      const metrics = evaluateRules(config.rules, context);
      const candidate = makeCandidate(selectedSections, metrics, scoreMetrics(config.rules, metrics), context.extras);
      stats.feasible += 1;
      pushCandidate(candidate, scheduleFingerprint(selectedSections));
      return;
    }

    const plan = orderedPlans[depth];
    if (!plan) {
      return;
    }

    for (const choice of plan.choices) {
      if (stats.enumerated >= maxCombinations) {
        stats.exhaustive = false;
        stoppedForBudget = true;
        return;
      }

      stats.enumerated += 1;

      if (hasConflictBetweenSelections(selectedSections, choice.selectedSections)) {
        stats.pruned += 1;
        continue;
      }

      const nextSelectedSections = [...selectedSections, ...choice.selectedSections];
      if (hasHardRules && depth + 1 < orderedPlans.length) {
        const context = buildEvaluationContext(nextSelectedSections, config.buildings, config.walkSeconds);
        if (violatesHardRules(config.rules, context, { partial: true })) {
          stats.pruned += 1;
          continue;
        }
      }

      dfs(depth + 1, nextSelectedSections);
    }
  };

  dfs(0, []);

  const candidates = [...candidatesByFingerprint.values()]
    .sort(compareCandidates)
    .slice(0, maxResults);

  const result: GenerationResult = {
    candidates,
    stats,
  };
  const overlapping = plans.filter((plan) => plan.clashes > 0).map((plan) => plan.courseCode);

  if (overlapping.length > 0) {
    result.unavoidableOverlaps = overlapping;
  }

  if (candidates.length === 0) {
    const pairwiseHint = findPairwiseInfeasible(plans, config);
    result.infeasible = {
      reason: stoppedForBudget
        ? "Search budget exhausted before finding a feasible timetable."
        : "No feasible timetable found for the selected courses and hard rules.",
      ...(pairwiseHint ? { conflictingCourses: pairwiseHint } : {}),
    };
  }

  return result;
}

function buildCoursePlan(input: CourseInput, inputIndex: number): CoursePlan {
  const excluded = new Set(input.excludedSections ?? []);
  const locked = input.locked ?? {};
  const activeSections = input.course.sections.filter((section) => !isCancelled(section));
  const offeredMethods = new Set(activeSections.map((section) => section.teachMethod));
  const lockedMethods = Object.keys(locked);

  for (const lockedMethod of lockedMethods) {
    if (!offeredMethods.has(lockedMethod)) {
      return emptyCoursePlan(input, inputIndex);
    }
  }

  if (offeredMethods.size === 0) {
    return emptyCoursePlan(input, inputIndex);
  }

  const methods = sortTeachMethods([...offeredMethods]);
  const sectionsByMethod = new Map<TeachMethod, Section[]>();

  for (const method of methods) {
    const lockedSectionName = locked[method];
    const sections = activeSections
      .filter((section) => section.teachMethod === method)
      .filter((section) => !excluded.has(section.name))
      // Closed sections still establish a required method. A lock can retain
      // an existing enrolment even when new enrolments are closed.
      .filter((section) =>
        lockedSectionName ? section.name === lockedSectionName : section.openLimitInd !== "C",
      )
      .sort(compareSections);

    if (sections.length === 0) {
      return emptyCoursePlan(input, inputIndex);
    }

    sectionsByMethod.set(method, sections);
  }

  const clashes = unavoidableClashes(input.course);
  const choices: CourseChoice[] = [];
  const build = (methodIndex: number, sections: Section[]) => {
    if (methodIndex === methods.length) {
      const selectedSections = sections.map((section) => ({
        inputIndex,
        courseCode: input.course.code,
        sectionCode: input.course.sectionCode,
        teachMethod: section.teachMethod,
        section,
      }));

      if (
        countClashes(sections) <= clashes &&
        selectionSatisfiesLinkage(sections)
      ) {
        choices.push({
          key: selectedSections
            .map((selectedSection) => `${selectedSection.teachMethod}:${selectedSection.section.name}`)
            .join("|"),
          selectedSections,
        });
      }

      return;
    }

    const method = methods[methodIndex];
    if (!method) {
      return;
    }

    const methodSections = sectionsByMethod.get(method) ?? [];
    for (const section of methodSections) {
      build(methodIndex + 1, [...sections, section]);
    }
  };

  build(0, []);

  choices.sort((first, second) => first.key.localeCompare(second.key));

  return {
    inputIndex,
    courseCode: input.course.code,
    sectionCode: input.course.sectionCode,
    choices,
    clashes,
  };
}

function emptyCoursePlan(input: CourseInput, inputIndex: number): CoursePlan {
  return {
    inputIndex,
    courseCode: input.course.code,
    sectionCode: input.course.sectionCode,
    choices: [],
    clashes: 0,
  };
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
  const sectionsByMethod = new Map<TeachMethod, Section[]>();

  for (const section of course.sections) {
    if (!isCancelled(section)) {
      sectionsByMethod.set(section.teachMethod, [
        ...(sectionsByMethod.get(section.teachMethod) ?? []),
        section,
      ]);
    }
  }

  const groups = [...sectionsByMethod.values()];
  let fewest = Number.POSITIVE_INFINITY;
  const search = (chosen: Section[], clashes: number) => {
    if (clashes >= fewest) {
      return;
    }

    const group = groups[chosen.length];

    if (!group) {
      if (selectionSatisfiesLinkage(chosen)) {
        // A third section can turn two possible overlaps into definite ones.
        fewest = Math.min(fewest, countClashes(chosen));
      }
      return;
    }

    for (const section of group) {
      if (fewest === 0) {
        return;
      }

      const added = chosen.filter((other) => sectionsHaveMeetingConflict(other, section));
      search([...chosen, section], clashes + added.length);
    }
  };

  search([], 0);

  // No combination may be linked at all, which is a different problem.
  return Number.isFinite(fewest) ? fewest : 0;
}

/** How many pairs of a course's own chosen sections overlap. */
export function countClashes(sections: readonly Section[]): number {
  const selection = sections.map(section => ({ section }));
  return sections.reduce(
    (total, section, index) =>
      total +
      sections.slice(index + 1).filter((other) => sectionsHaveMeetingConflict(section, other, selection))
        .length,
    0,
  );
}

/** Compares courses with each other only: each choice was vetted when its course was planned. */
function hasConflictBetweenSelections(
  existing: readonly SelectedSection[],
  added: readonly SelectedSection[],
): boolean {
  for (const existingSection of existing) {
    for (const addedSection of added) {
      if (termsIntersect(existingSection.sectionCode, addedSection.sectionCode) &&
          sectionsHaveMeetingConflict(existingSection.section, addedSection.section, existing, added)) {
        return true;
      }
    }
  }

  return false;
}

function termsIntersect(
  firstSectionCode: CourseInput["course"]["sectionCode"],
  secondSectionCode: CourseInput["course"]["sectionCode"],
): boolean {
  const firstTerms = new Set(termsForSectionCode(firstSectionCode));
  return termsForSectionCode(secondSectionCode).some((term) => firstTerms.has(term));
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
      teachMethod: selectedSection.teachMethod,
      sectionName: selectedSection.section.name,
    }));

  const warnings = selectedSections.some(({ section }) =>
    section.meetingTimes.some((meeting) => meeting.reservedTest || meeting.alternateWeeks?.campus),
  ) ? possibleConflicts(selectedSections) : [];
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
    ...(warnings.length && { possibleConflicts: warnings }),
    ...(pairingAdvice.length && { pairingAdvice }),
    selections,
    score,
    metrics,
    extras,
  };
}

function findPairwiseInfeasible(
  plans: readonly CoursePlan[],
  config: GeneratorConfig,
): string[] | null {
  for (const plan of plans) {
    const hasSingleFeasibleChoice = plan.choices.some((choice) => {
      const context = buildEvaluationContext(choice.selectedSections, config.buildings, config.walkSeconds);
      return !violatesHardRules(config.rules, context, { partial: false });
    });

    if (!hasSingleFeasibleChoice) {
      return [plan.courseCode];
    }
  }

  for (let firstIndex = 0; firstIndex < plans.length; firstIndex += 1) {
    const first = plans[firstIndex];
    if (!first) {
      continue;
    }

    for (let secondIndex = firstIndex + 1; secondIndex < plans.length; secondIndex += 1) {
      const second = plans[secondIndex];
      if (!second) {
        continue;
      }

      let compatible = false;

      for (const firstChoice of first.choices) {
        for (const secondChoice of second.choices) {
          if (hasConflictBetweenSelections(firstChoice.selectedSections, secondChoice.selectedSections)) {
            continue;
          }

          const selectedSections = [
            ...firstChoice.selectedSections,
            ...secondChoice.selectedSections,
          ];
          const context = buildEvaluationContext(selectedSections, config.buildings, config.walkSeconds);

          if (!violatesHardRules(config.rules, context, { partial: false })) {
            compatible = true;
            break;
          }
        }

        if (compatible) {
          break;
        }
      }

      if (!compatible) {
        return [first.courseCode, second.courseCode];
      }
    }
  }

  return null;
}

function compareCandidates(first: CandidateTimetable, second: CandidateTimetable): number {
  return second.score - first.score ||
    (first.pairingAdvice?.length ?? 0) - (second.pairingAdvice?.length ?? 0) ||
    candidateKey(first).localeCompare(candidateKey(second));
}

function candidateKey(candidate: CandidateTimetable): string {
  return candidate.selections
    .map((selection) => `${selection.courseCode}:${selection.teachMethod}:${selection.sectionName}`)
    .join("|");
}

/**
 * A canonical string that identifies a candidate by what a student actually
 * sees on their schedule, ignoring section names. Two candidates share a
 * fingerprint iff every selection matches on course/term/teach method, active
 * meeting times + buildings + weeks, instructors, and delivery modes.
 * Sections that differ only in name (TUT0101 vs TUT0102 with identical
 * meetings) collapse; genuine differences in time, instructor, or delivery do
 * not. Per-selection strings and their meetings are sorted so ordering is
 * irrelevant.
 */
function scheduleFingerprint(selectedSections: readonly SelectedSection[]): string {
  return selectedSections
    .map((selectedSection) => selectionFingerprint(selectedSection))
    .sort()
    .join("||");
}

function selectionFingerprint(selectedSection: SelectedSection): string {
  const { section } = selectedSection;
  const meetings = activeMeetings(section)
    .map(
      (meeting) =>
        `${meeting.sessionCode}:${meeting.start.day}@${meeting.start.millisofday}-${meeting.end.millisofday}` +
        `#${meeting.building.buildingCode}~${meeting.repetitionTime}@${meeting.weeklyStart ?? meeting.alternateWeeks?.teachingWeek ?? meeting.alternateWeeks?.start}`,
    )
    .sort()
    .join(",");
  const deliveryModes = [...sectionDeliveryModes(section)].sort().join(",");

  return [
    selectedSection.courseCode,
    selectedSection.sectionCode,
    selectedSection.teachMethod,
    meetings,
    sectionInstructorText(section),
    deliveryModes,
  ].join("::");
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

