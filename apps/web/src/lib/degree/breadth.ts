import { courseCreditWeight, courseSubject, type Course } from "@better-ttb/shared";

import { getCourseBreadthCodes } from "@/lib/search";

/**
 * The Arts & Science breadth requirement, which every HBA, HBSc and BCom shares:
 * 1.0 credit in four of the five categories, or 1.0 in three and 0.5 in the
 * other two. A half-credit course counts towards one category; a full-credit
 * course gives 1.0 to one, or 0.5 to each of two.
 * https://artsci.calendar.utoronto.ca/hbahbsc-requirements
 */
export const BREADTH_CATEGORIES = [1, 2, 3, 4, 5] as const;
export type BreadthCategory = (typeof BREADTH_CATEGORIES)[number];

export const BREADTH_NAMES: Record<BreadthCategory, string> = {
  1: "Creative and Cultural Representations",
  2: "Thought, Belief, and Behaviour",
  3: "Society and Its Institutions",
  4: "Living Things and Their Environment",
  5: "The Physical and Mathematical Universes",
};

export const BREADTH_RULES_URL =
  "https://artsci.calendar.utoronto.ca/hbahbsc-requirements";

/** Both routes add up to the same number of credits. */
export const BREADTH_TOTAL = 4;

export type BreadthCredits = Record<BreadthCategory, number>;
export interface BreadthIndex {
  /** Course code -> its categories. Empty means it has none. */
  listed: ReadonlyMap<string, readonly BreadthCategory[]>;
  /** Subject -> the category nearly all of its courses are in, if there is one. */
  usual: ReadonlyMap<string, BreadthCategory>;
}

/** What the student says about courses missing from this year's timetable. */
export type BreadthAssignments = Readonly<Record<string, BreadthCategory | 0>>;

export function isBreadthCategory(value: unknown): value is BreadthCategory {
  return BREADTH_CATEGORIES.some((category) => category === value);
}

/** The calendar's own list wins; the timetable's tags cover what it leaves out. */
export function courseBreadth(course: Course): BreadthCategory[] {
  const listed = (course.cmCourseInfo?.breadthRequirements ?? []).map((entry) =>
    Number(entry.match(/\(([1-5])\)/)?.[1]),
  );
  const tagged = getCourseBreadthCodes(course).map((code) => Number(code.slice(-1)));
  const categories = listed.some(isBreadthCategory) ? listed : tagged;

  return [...new Set(categories.filter(isBreadthCategory))].sort();
}

export function buildBreadthIndex(courses: readonly Course[]): BreadthIndex {
  const listed = new Map<string, readonly BreadthCategory[]>();

  for (const course of courses) {
    // Fall and winter offerings of one course can be tagged unevenly.
    if (!listed.get(course.code)?.length) {
      listed.set(course.code, courseBreadth(course));
    }
  }

  return { listed, usual: usualCategories(listed) };
}

const MIN_COURSES_FOR_USUAL = 5;
const MIN_SHARE_FOR_USUAL = 0.9;

function usualCategories(
  listed: BreadthIndex["listed"],
): Map<string, BreadthCategory> {
  const bySubject = new Map<string, BreadthCategory[]>();

  for (const [code, categories] of listed) {
    const subject = courseSubject(code);

    if (subject && categories.length > 0) {
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), ...categories]);
    }
  }

  const usual = new Map<string, BreadthCategory>();

  for (const [subject, categories] of bySubject) {
    const match = BREADTH_CATEGORIES.find(
      (category) =>
        categories.filter((entry) => entry === category).length >=
        categories.length * MIN_SHARE_FOR_USUAL,
    );

    if (match && categories.length >= MIN_COURSES_FOR_USUAL) {
      usual.set(subject, match);
    }
  }

  return usual;
}

/**
 * A course's categories: what's listed, then the student's own answer, then the
 * usual one for its subject. `undefined` when there is nothing to go on.
 */
export function breadthOf(
  code: string,
  index: BreadthIndex,
  assignments: BreadthAssignments,
): readonly BreadthCategory[] | undefined {
  const category = assignments[code] ?? index.usual.get(courseSubject(code) ?? "");

  return (
    index.listed.get(code) ??
    (category === undefined ? undefined : category === 0 ? [] : [category])
  );
}

/** Credits a course adds to each category. */
export function breadthContribution(
  code: string,
  categories: readonly BreadthCategory[],
): Array<[BreadthCategory, number]> {
  const weight = courseCreditWeight(code) ?? 0;

  if (weight === 1 && categories.length > 1) {
    return categories.slice(0, 2).map((category) => [category, 0.5]);
  }

  return categories.slice(0, 1).map((category) => [category, weight]);
}

export function addBreadth(
  credits: BreadthCredits,
  code: string,
  categories: readonly BreadthCategory[],
): BreadthCredits {
  const next = { ...credits };

  for (const [category, amount] of breadthContribution(code, categories)) {
    next[category] += amount;
  }

  return next;
}

/** Credits still needed on whichever of the two routes is closer. */
export function missingBreadth(credits: BreadthCredits): number {
  const sorted = BREADTH_CATEGORIES.map((category) => credits[category]).sort(
    (left, right) => right - left,
  );
  const shortfall = (targets: readonly number[]) =>
    targets.reduce(
      (sum, target, index) => sum + Math.max(0, target - (sorted[index] ?? 0)),
      0,
    );

  return Math.min(shortfall([1, 1, 1, 1]), shortfall([1, 1, 1, 0.5, 0.5]));
}

/** Categories where another half credit brings the requirement closer. */
export function helpfulCategories(credits: BreadthCredits): BreadthCategory[] {
  const missing = missingBreadth(credits);

  return BREADTH_CATEGORIES.filter(
    (category) =>
      missingBreadth({ ...credits, [category]: credits[category] + 0.5 }) < missing,
  );
}

export interface BreadthProgress {
  credits: BreadthCredits;
  missing: number;
  /** Courses with no known category. */
  unplaced: string[];
}

export function evaluateBreadth(
  codes: Iterable<string>,
  index: BreadthIndex,
  assignments: BreadthAssignments = {},
): BreadthProgress {
  let credits: BreadthCredits = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const unplaced: string[] = [];

  for (const code of codes) {
    const categories = breadthOf(code, index, assignments);

    if (categories === undefined) {
      unplaced.push(code);
    } else {
      credits = addBreadth(credits, code, categories);
    }
  }

  return { credits, missing: missingBreadth(credits), unplaced };
}
