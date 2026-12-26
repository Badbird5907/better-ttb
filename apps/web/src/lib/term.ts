import type { Course, SectionCode } from "@better-ttb/shared";

import { TERM_DATE_BOUNDS } from "@/lib/term-dates";
import { courseAppliesToTerm, courseKey, type Term } from "@/lib/timetable";

export const TERMS: readonly Term[] = ["fall", "winter"];

export const TERM_LABELS: Record<Term, string> = {
  fall: "Fall",
  winter: "Winter",
};

/** Offerings to try for a bare course code, best match for the term first. */
const OFFERING_PREFERENCE: Record<Term, readonly SectionCode[]> = {
  fall: ["F", "Y", "S"],
  winter: ["S", "Y", "F"],
};

export function otherTerm(term: Term): Term {
  return term === "fall" ? "winter" : "fall";
}

export function isTerm(value: unknown): value is Term {
  return value === "fall" || value === "winter";
}

// Swedish dates are written YYYY-MM-DD, so they compare as strings.
const TORONTO_DATE = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The term worth planning on `date`: winter as soon as fall classes are over. */
export function defaultTermForDate(date: Date): Term {
  return TORONTO_DATE.format(date) > TERM_DATE_BOUNDS.fall.end ? "winter" : "fall";
}

/**
 * Resolves a course reference (a bare code like "CSC108H1" or a full
 * "CSC108H1:F" key) to a key present in `coursesByKey`. A bare code picks the
 * offering that runs in `term` when there is one.
 */
export function resolveCourseKey(
  value: string,
  coursesByKey: ReadonlyMap<string, Course>,
  term: Term,
): string | null {
  const [code, section] = value.split(":");

  if (section) {
    return coursesByKey.has(value) ? value : null;
  }

  const match = OFFERING_PREFERENCE[term].find((sectionCode) =>
    coursesByKey.has(`${code}:${sectionCode}`),
  );

  return match ? `${code}:${match}` : null;
}

export interface TermResults {
  /** Courses that run in the term, full-year courses included. */
  inTerm: Course[];
  /** How many distinct matching courses can only be taken in the other term. */
  otherTermOnly: number;
}

/**
 * Splits search results by term. `coursesByKey` is the whole catalog, so a
 * course with offerings in both terms is not reported as missing from this one
 * just because its other offering failed a filter.
 */
export function splitResultsByTerm(
  results: readonly Course[],
  coursesByKey: ReadonlyMap<string, Course>,
  term: Term,
): TermResults {
  const inTerm: Course[] = [];
  const otherTermOnly = new Set<string>();

  for (const course of results) {
    if (courseAppliesToTerm(course.sectionCode, term)) {
      inTerm.push(course);
      continue;
    }

    const resolved = resolveCourseKey(course.code, coursesByKey, term);

    if (resolved === null || resolved === courseKey(course)) {
      otherTermOnly.add(course.code);
    }
  }

  return { inTerm, otherTermOnly: otherTermOnly.size };
}
