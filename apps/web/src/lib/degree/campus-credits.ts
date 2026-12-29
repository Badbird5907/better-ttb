import { courseCreditWeight, type Course } from "@better-ttb/shared";

import type { BreadthAssignments, BreadthCategory } from "@/lib/degree/breadth";
import {
  CAMPUS_CATEGORIES,
  getCalendarCredits,
  getCampusCredits,
  type CreditCampus,
} from "@/lib/search";
import calendarGroups from "./campus-categories.json";

function calendarIndex(groups: Record<string, string[]>) {
  const index = new Map<string, string[]>();
  for (const [category, codes] of Object.entries(groups)) {
    for (const code of codes) {
      const listed = index.get(code) ?? [];
      if (category !== "None") listed.push(category);
      index.set(code, listed);
    }
  }
  return index;
}

const calendar = {
  ERIN: calendarIndex(calendarGroups.ERIN),
  SCAR: calendarIndex(calendarGroups.SCAR),
};

export interface CampusCategoryProgress {
  /** Position in the campus's list, counted from 1. */
  category: BreadthCategory;
  label: string;
  credits: number;
  codes: string[];
}

/** A course that needs a choice or has a saved choice the student can edit. */
export interface UnsettledCourse {
  code: string;
  reason: "several" | "offerings" | "unlisted" | "missing";
  /** Current calendar default, if a saved answer overrides it. */
  calendarLabel?: string;
  /** Where it may count. */
  options: Array<Pick<CampusCategoryProgress, "category" | "label">>;
  /** The student's answer. 0 means no category. */
  assigned: BreadthCategory | 0 | undefined;
}

/**
 * Where the student's answer for a course is saved. It sits beside the Arts &
 * Science answers, so it syncs with them, but the campuses don't share one.
 */
export function campusAssignmentKey(faculty: CreditCampus, code: string): string {
  return `${faculty}:${code}`;
}

/**
 * Credits in each category. A course counts toward one category only, so when
 * it has several, or none on record, the student says which.
 */
export function campusProgress(
  faculty: CreditCampus,
  courses: readonly Course[],
  completed: readonly string[],
  assignments: BreadthAssignments = {},
) {
  const offerings = new Map(completed.map((code): [string, Course[]] => [code, []]));
  for (const course of courses) offerings.get(course.code)?.push(course);

  const keys = Object.keys(CAMPUS_CATEGORIES[faculty]);
  const rows = Object.values(CAMPUS_CATEGORIES[faculty]).map(
    (label, index): CampusCategoryProgress => ({
      category: (index + 1) as BreadthCategory,
      label,
      credits: 0,
      codes: [],
    }),
  );
  const unsettled: UnsettledCourse[] = [];
  /** Zero-credit courses, and ones the calendar says have no category. */
  const uncounted: string[] = [];

  for (const [code, found] of offerings) {
    // A code alone can't tell us which offering was taken, so count the smallest
    // weight. If only some carry credit, their categories differ and we ask below.
    const weights = found.length > 0
      ? found.map((course) => course.maxCredit).filter((weight) => weight > 0)
      : [courseCreditWeight(code) ?? 0];
    const weight = weights.length > 0 ? Math.min(...weights) : 0;
    const fallback = found.length === 0 ? calendar[faculty].get(code) : undefined;
    const none = found.length === 0
      ? fallback?.length === 0
      : found.every((course) => getCalendarCredits(course, faculty)?.length === 0);

    if (weight === 0 || none) {
      uncounted.push(code);
      continue;
    }

    const listed = fallback ? [fallback] : found.map((course) => getCampusCredits(course, faculty));
    const agree = new Set(listed.map(String)).size === 1;
    const named = rows.filter((_, index) => listed.some((codes) => codes.includes(keys[index]!)));
    const answer = assignments[campusAssignmentKey(faculty, code)];
    // A student may have taken a missing course under an earlier calendar.
    // Keep their saved choice (including "No category") visible and editable.
    const savedRow = fallback && rows.find(row => row.category === answer);
    const override = fallback && named.length === 1 && (answer === 0 || savedRow);
    let row = !override && agree && named.length === 1 ? named[0] : undefined;

    if (!row) {
      const options = override || !named.length ? rows
        : savedRow && !named.includes(savedRow) ? [...named, savedRow] : named;
      row = options.find(({ category }) => category === answer);
      unsettled.push({
        code,
        ...(override ? { calendarLabel: named[0]!.label } : {}),
        reason: found.length === 0 && named.length < 2 ? "missing"
          : named.length === 0 ? "unlisted"
          : agree ? "several" : "offerings",
        options: options.map(({ category, label }) => ({ category, label })),
        assigned: answer === 0 ? 0 : row?.category,
      });
    }

    if (row) {
      row.credits += weight;
      row.codes.push(code);
    }
  }

  return {
    rows,
    unsettled,
    unassigned: unsettled.flatMap(({ code, assigned }) => (assigned === undefined ? [code] : [])),
    uncounted,
    target: faculty === "ERIN" ? 1 : 0.5,
  };
}
