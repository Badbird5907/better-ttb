import type { Course } from "@better-ttb/shared";

import { getSectionAvailability, selectedOthersFor } from "@/lib/section-status";
import { pinnedKey } from "@/lib/timetable";
import type { PinnedCourse } from "@/stores/plan";

export const COHORT_LECTURES = { LEC0101: "Cohort 1", LEC0102: "Cohort 2" } as const;
export type CohortLecture = keyof typeof COHORT_LECTURES;

// TTB lists the Division of Engineering Science as ESC even for foundation
// courses such as CIV102 and MAT185. The two parallel lectures are the signal,
// not the course prefix, a shared LEC0101, or a tutorial/practical number.
// https://engineering.calendar.utoronto.ca/undergraduate-program-engineering-science-aeescbase
export function cohortLectures(pins: readonly PinnedCourse[], courses: ReadonlyMap<string, Course>) {
  const paired = pins.filter((pin) => {
    const course = courses.get(pinnedKey(pin));
    if (
      course?.faculty?.code !== "APSC" || course.department?.code !== "ESC" ||
      !/^[A-Z]{3}[12]\d{2}H1$/.test(course.code) || course.cancelInd === "Y"
    ) return false;

    const lectures = course.sections.filter((s) => s.teachMethod === "LEC" && s.cancelInd !== "Y");
    const others = selectedOthersFor(course, pin.chosen, "LEC");
    return lectures.length === 2 && Object.keys(COHORT_LECTURES).every((name) =>
      lectures.some((s) => s.name === name && !getSectionAvailability(s, others).disabled),
    );
  });
  // A student repeating a course can have lectures from two different years.
  // Don't infer or change a single cohort across those groups.
  return new Set(paired.map((pin) => pin.courseCode[3])).size > 1 ? [] : paired;
}

// A single course only identifies its own section. Never use a majority vote
// or silently fill in missing ACORN choices.
export function detectCohort(lectures: readonly PinnedCourse[]): CohortLecture | "mixed" | null {
  const chosen = lectures.filter((pin) => pin.chosen.LEC);
  const names = new Set(chosen.map((pin) => pin.chosen.LEC));
  if (names.size > 1) return "mixed";
  if (new Set(chosen.map((pin) => pin.courseCode)).size < 2) return null;
  const name = chosen[0]?.chosen.LEC;
  return name === "LEC0101" || name === "LEC0102" ? name : null;
}
