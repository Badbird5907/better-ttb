import type { ClauseProgress } from "./programs";

/** Positions in the imported curriculum. Only the credit rows claim courses. */
export interface EngineeringElectives {
  slots: string[];
  free?: string;
  minimum?: string;
  /** Standalone graduation minimum with no cohort, timing or approval condition. */
  hssOnly?: number;
  hssCore?: string;
  cscLimit?: { key: string; maximum: number };
}

type Progress = Record<string, ClauseProgress>;
type Completed = Readonly<Record<string, number | null>>;
export type EngineeringCategory = (code: string) => "CS" | "HSS" | undefined;

/** The limit is on courses taken, even those left out of the major. A
 * transcript cannot establish the enrolment period or any exceptions. */
function checkCourseLimit(row: ClauseProgress, maximum: number, completed: Completed) {
  const courses = Object.keys(completed).filter((code) => /^CSC[34]\d\d[HY]1$/.test(code)).sort();
  const over = courses.length > maximum;
  const count = `${courses.length} CSC ${courses.length === 1 ? "course" : "courses"} at the 300 or 400 level`;
  row.evidence = {
    text: (over ? `${count} exceed the limit of ${maximum}.` : `${count} listed (maximum ${maximum}).`) +
      (courses.length ? ` ${courses.join(", ")}.` : "") + " Confirm which courses count during your major.",
    warning: over,
  };
}

function describe(courses: string[], hss: Set<string>): string {
  const names = courses.map((code) => hss.has(code) ? `${code} (HSS)` : code);
  const humanities = courses.filter((code) => hss.has(code)).length;
  const unit = courses.length === 2 ? "credit" : "credits";
  return `${courses.length / 2} CS/HSS ${unit}, including ${humanities / 2} HSS. ${names.join(", ")}.`;
}

/** Allocate only unused half courses after named requirements, including
 * the ECE branch of the free elective. A tick never frees a reserved course.
 * Classification is evidence of credit, not of placement or approval. */
export function applyEngineeringElectives(
  rules: EngineeringElectives,
  clauses: Progress,
  completed: Completed,
  category?: EngineeringCategory,
): number {
  const { slots, minimum, free, cscLimit, hssCore } = rules;
  if (cscLimit) {
    const row = clauses[cscLimit.key];
    if (row) checkCourseLimit(row, cscLimit.maximum, completed);
  }

  const used = new Set(Object.values(clauses).flatMap((row) => row.matchedCourses));
  const hss = new Set<string>();
  const selected: string[] = [];
  if (hssCore && Object.hasOwn(completed, hssCore) && completed[hssCore] !== 0) {
    hss.add(hssCore);
    selected.push(hssCore);
    used.add(hssCore);
  }
  const available: string[] = [];
  for (const code of Object.keys(completed).sort()) {
    if (used.has(code) || completed[code] !== 0.5) continue;
    const tag = category?.(code);
    if (!tag) continue;
    if (tag === "HSS") hss.add(code);
    available.push(code);
  }
  // Reserve the narrower category first so the free elective cannot take
  // either of the two humanities courses needed for Complementary Studies.
  available.sort((a, b) => Number(hss.has(b)) - Number(hss.has(a)));

  let added = 0;
  for (const key of slots) {
    const row = clauses[key];
    if (!row?.requiredCredits || row.matchedCourses.length) continue;
    const courses = available.splice(0, row.requiredCredits * 2);
    if (!courses.length) continue;
    selected.push(...courses);
    row.matchedCourses = courses;
    row.evidence = { text: describe(courses, hss) };
    if (!row.manual) {
      row.earnedCredits = courses.length / 2;
      added += row.earnedCredits;
    }
  }
  const humanities = selected.filter((code) => hss.has(code)).length;
  const summary = minimum && clauses[minimum];
  if (summary && selected.length) {
    summary.evidence = { text: describe(selected, hss) };
    if (rules.hssOnly && humanities / 2 >= rules.hssOnly) summary.status = "met";
  }

  const extra = free && clauses[free];
  if (extra && !extra.matchedCourses.length) {
    const spare = available[0];
    if (spare && selected.length === 4 && humanities >= 2) {
      extra.matchedCourses = [spare];
      extra.evidence = { text: `${spare} counts as the additional CS/HSS course.` };
      extra.status = "met";
      if (!extra.manual) {
        extra.earnedCredits = 0.5;
        added += 0.5;
      }
    } else if (!extra.manual) {
      extra.status = "unknown";
    }
  }
  return added;
}
