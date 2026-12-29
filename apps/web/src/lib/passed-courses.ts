export const PASS_MARK = 50;

type Grades = Readonly<Record<string, number | null>>;

/** A missing mark on a completed course means a pass with an unknown grade.
 * Keep failed attempts in the editor and sync data, but out of earned credit. */
export function passedCourses(courses: Grades): Grades {
  let passed: Record<string, number | null> | undefined;
  for (const code in courses) {
    const grade = courses[code];
    if (grade != null && grade < PASS_MARK) {
      passed ??= { ...courses };
      delete passed[code];
    }
  }
  return passed ?? courses;
}
