import type { SectionCode } from "@better-ttb/shared";

import type { CompletedCourses } from "./satisfies";

/** Evidence for a course check. A faculty chosen for browsing alone is not evidence. */
export interface EligibilityContext {
  completed: CompletedCourses;
  planned: readonly {
    courseCode: string;
    sectionCode: SectionCode;
    /** Earlier plan when checking a course in the next academic year. */
    previousYear?: boolean;
  }[];
  faculty?: string | undefined;
  /** Reported 4.0-scale cumulative GPA. Marks alone cannot establish it. */
  cumulativeGpa?: number | undefined;
  /** False until the student confirms their completed course list is complete. */
  historyComplete: boolean;
  /** Self-reported permission for a named course, never a credit or a grade. */
  permissions: ReadonlySet<string>;
}

export type EligibilityStatus =
  | "met"
  | "on-track"
  | "grade-pending"
  | "review"
  | "missing"
  | "none-listed";

export interface RuleResult {
  status: EligibilityStatus;
  /** Specific unresolved conditions or unmet requirements, in calendar order. */
  reasons: string[];
  /** Courses that could resolve a gap. Alternatives need not all be taken. */
  options: string[];
}

export interface EligibilityResult extends RuleResult {
  prereq: RuleResult;
  coreq: RuleResult;
}
