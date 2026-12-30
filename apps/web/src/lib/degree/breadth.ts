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
  /** Course code -> its categories. Empty means none are listed. */
  listed: ReadonlyMap<string, readonly BreadthCategory[]>;
  /**
   * Completed courses whose category may have changed or is missing from
   * another campus's timetable. The student's answer takes precedence.
   */
  changeable?: ReadonlySet<string>;
  /** Half credits under two categories, though they only count toward one. */
  eitherOr?: ReadonlyMap<string, readonly BreadthCategory[]>;
  /** Catalog weights override the H/Y convention, including zero-credit courses. */
  weights?: ReadonlyMap<string, number>;
  /** Subject -> the category nearly all of its courses are in, if there is one. */
  usual: ReadonlyMap<string, BreadthCategory>;
}

/** One category, two for a full credit split between them, or 0 for none. */
export type BreadthAnswer =
  | BreadthCategory
  | 0
  | readonly [BreadthCategory, BreadthCategory];

/** What the student says about courses the timetable can't settle. */
export type BreadthAssignments = Readonly<Record<string, BreadthAnswer>>;

export function isBreadthCategory(value: unknown): value is BreadthCategory {
  return BREADTH_CATEGORIES.some((category) => category === value);
}

export function isBreadthAnswer(value: unknown): value is BreadthAnswer {
  return Array.isArray(value)
    ? value.length === 2 && value.every(isBreadthCategory) && value[0] !== value[1]
    : value === 0 || isBreadthCategory(value);
}

/** The calendar's own list wins; the timetable's tags cover what it leaves out. */
export function courseBreadth(course: Course): BreadthCategory[] {
  return getCourseBreadthCodes(course)
    .map((code) => Number(code.slice(-1)))
    .filter(isBreadthCategory);
}

export function buildBreadthIndex(courses: readonly Course[]): BreadthIndex {
  const listed = new Map<string, readonly BreadthCategory[]>();
  const weights = new Map<string, number>();
  const conflicting = new Set<string>();
  const eitherOr = new Map<string, readonly BreadthCategory[]>();
  const changeable = new Set<string>();

  for (const course of courses) {
    const { code, maxCredit } = course;
    weights.set(code, maxCredit);
    const categories = courseBreadth(course);
    const previous = listed.get(code);

    if (maxCredit < 1 && categories.length > 1) {
      eitherOr.set(code, categories);
    }
    if (categories.length > 0 && isOnlyThisYears(course)) {
      changeable.add(code);
    }
    if (!previous?.length) {
      listed.set(code, categories);
    } else if (categories.length && previous.join() !== categories.join()) {
      // Special topics can change category by term. A code alone can't tell
      // us which offering the student took, so let them place it.
      conflicting.add(code);
    }
  }

  for (const code of [...conflicting, ...eitherOr.keys()]) listed.delete(code);

  // UTM and UTSC can omit Arts & Science tags. Keep a student's saved choice
  // when none of the offerings lists a category.
  for (const { code, faculty, maxCredit } of courses) {
    const campusCourse = faculty?.code === "ERIN" || faculty?.code === "SCAR";
    if (campusCourse && maxCredit > 0 && listed.get(code)?.length === 0) {
      changeable.add(code);
    }
  }

  return { listed, weights, changeable, eitherOr, usual: usualCategories(listed, weights) };
}

/**
 * Codes whose subject says little about their category: x9x is where research,
 * independent study and topics courses are numbered, and codes ending in 0 are
 * taught abroad. Many have no category at all.
 */
const VARIED_CODE = /^[A-Z]{3}[2-4B-D]9\d|0$/;

/**
 * Whether the category is just this year's timetable tag. The Arts & Science
 * calendar lists the fixed ones, so a course it leaves out usually varies. A few
 * ordinary courses are missing from it too, such as LIN232H1, and letting the
 * student change those does no harm. The other campuses' calendars never list
 * one, so there only the kind of course tells.
 */
function isOnlyThisYears(course: Course): boolean {
  const inCalendar = courseBreadth({ ...course, breadths: [] }).length > 0;

  return (
    !inCalendar &&
    (course.faculty?.code === "ARTSC" ||
      VARIED_CODE.test(course.code) ||
      /\btopics?\b/i.test(course.name))
  );
}

const MIN_COURSES_FOR_USUAL = 5;
const MIN_SHARE_FOR_USUAL = 0.9;

/** Courses with no category count against a subject's usual one. */
function usualCategories(
  listed: BreadthIndex["listed"],
  weights: ReadonlyMap<string, number>,
): Map<string, BreadthCategory> {
  const bySubject = new Map<string, Array<readonly BreadthCategory[]>>();

  for (const [code, categories] of listed) {
    const subject = courseSubject(code);

    if (subject && weights.get(code) !== 0 && !VARIED_CODE.test(code)) {
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), categories]);
    }
  }

  const usual = new Map<string, BreadthCategory>();

  for (const [subject, courses] of bySubject) {
    const match = BREADTH_CATEGORIES.find(
      (category) =>
        courses.filter((categories) => categories.join() === String(category)).length >=
        courses.length * MIN_SHARE_FOR_USUAL,
    );

    if (match && courses.length >= MIN_COURSES_FOR_USUAL) {
      usual.set(subject, match);
    }
  }

  return usual;
}

/**
 * A settled listing wins. For editable courses, a saved answer overrides
 * the listing. Missing courses can fall back to the subject's usual category.
 */
export function breadthOf(
  code: string,
  index: BreadthIndex,
  assignments: BreadthAssignments,
): readonly BreadthCategory[] | undefined {
  const listed = index.listed.get(code);
  const answer = assignments[code];

  if (listed && (answer === undefined || !index.changeable?.has(code))) {
    return listed;
  }

  if (answer !== undefined) {
    return answer === 0 ? [] : [answer].flat();
  }

  const guess = usualBreadth(code, index);

  return guess && [guess];
}

/** A guess at the category of a course that isn't in the timetable. */
export function usualBreadth(
  code: string,
  index: BreadthIndex,
): BreadthCategory | undefined {
  // A course in the timetable but not in "listed" is one it can't settle.
  return index.listed.has(code) || index.weights?.has(code) || VARIED_CODE.test(code)
    ? undefined
    : index.usual.get(courseSubject(code) ?? "");
}

/** Credits a course adds to each category. */
export function breadthContribution(
  code: string,
  categories: readonly BreadthCategory[],
  weight = courseCreditWeight(code) ?? 0,
): Array<[BreadthCategory, number]> {
  if (weight === 1 && categories.length > 1) {
    return categories.slice(0, 2).map((category) => [category, 0.5]);
  }

  return categories.slice(0, 1).map((category) => [category, weight]);
}

export function addBreadth(
  credits: BreadthCredits,
  code: string,
  categories: readonly BreadthCategory[],
  weight?: number,
): BreadthCredits {
  const next = { ...credits };

  for (const [category, amount] of breadthContribution(code, categories, weight)) {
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
  /** Guessed categories count here and in `missing`. */
  credits: BreadthCredits;
  missing: number;
  /** Whether nothing is missing even without the guesses. */
  isMet: boolean;
  /** Courses with no known category. */
  unplaced: string[];
}

export function evaluateBreadth(
  codes: Iterable<string>,
  index: BreadthIndex,
  assignments: BreadthAssignments = {},
): BreadthProgress {
  let credits: BreadthCredits = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let known = credits;
  const unplaced: string[] = [];

  for (const code of codes) {
    const categories = breadthOf(code, index, assignments);

    if (categories === undefined) {
      unplaced.push(code);
      continue;
    }

    const weight = index.weights?.get(code);
    credits = addBreadth(credits, code, categories, weight);

    if (assignments[code] !== undefined || usualBreadth(code, index) === undefined) {
      known = addBreadth(known, code, categories, weight);
    }
  }

  return {
    credits,
    missing: missingBreadth(credits),
    isMet: missingBreadth(known) === 0,
    unplaced,
  };
}
