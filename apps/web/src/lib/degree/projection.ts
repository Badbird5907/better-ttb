import { courseCreditWeight, type DegreeProgram, type EngineeringCategory, type ProgramProgress } from "@better-ttb/shared";

import { calendarTables } from "@/lib/degree/engineering-plan";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { getEngineeringElectives } from "@/lib/search";
import { preferredOffering } from "@/lib/requisites/use-graph";

/**
 * Projected degree progress: "where would I be if the courses in my current
 * timetable all worked out?".
 *
 * The projection is a second `evaluateProgram` run over a widened weight map
 * rather than an estimate — pinned courses have to satisfy the same clauses in
 * the same greedy order, so a pinned course that no clause can use adds nothing.
 */

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Completed courses have no offering or term. Only use a classification
 * supported by every offering and a fixed half-course weight. */
export function engineeringCategory(graph: RequisiteGraph | null): EngineeringCategory {
  return (code) => {
    const offerings = graph?.nodes.get(code)?.offerings;
    if (!offerings?.length) return;
    const tags = offerings.map((course) => {
      if (course.maxCredit !== 0.5 || course.minCredit !== 0.5 || !course.breadths) return;
      const electives = getEngineeringElectives(course);
      if (electives.includes("HSS")) return "HSS";
      if (electives.includes("CS")) return "CS";
    });
    return tags.every((tag) => tag === tags[0]) ? tags[0] : undefined;
  };
}

/**
 * Engineering credit weights vary even among courses with the same H/Y suffix.
 * A required course is worth what its row says. An option in a choice uses its
 * offering's weight, never the entire choice target. The calendar also lists
 * options that don't run this year: those keep the weight printed for them.
 */
export function engineeringCourseWeight(
  program: DegreeProgram,
  graph: RequisiteGraph | null,
): (code: string) => number {
  const required = new Map<string, number>();
  const listed = new Map<string, number>();
  for (const { rows } of calendarTables(program)) {
    for (const { code, former, credits } of rows) {
      if (!code || credits === null) continue;
      for (const name of [code, ...former]) {
        if (!listed.has(name)) listed.set(name, credits);
      }
    }
  }
  for (const section of program.completion?.sections ?? []) {
    for (const { advisory, req, credits, courses } of section.clauses) {
      if (advisory || credits === null) continue;
      if (req?.kind === "course") {
        required.set(req.code, credits);
        continue;
      }
      // First-year substitutes and prose lists have no row of their own.
      for (const code of courses) {
        if (!listed.has(code)) listed.set(code, Math.min(credits, courseCreditWeight(code) ?? 0));
      }
    }
  }

  return (code) => {
    const weight = required.get(code)
      ?? preferredOffering(graph?.nodes.get(code)?.offerings ?? [])?.maxCredit
      ?? listed.get(code);
    // Leave unknown weights for manual review instead of inventing credits.
    return weight !== undefined && Number.isFinite(weight) && weight >= 0 ? weight : 0;
  };
}

/**
 * Widens a completed-courses weight map with the in-progress codes it does not
 * already contain.
 *
 * The input must already be a *credit weight* map (see
 * `creditWeightsFromCompleted`) — never the completed-courses store's raw
 * grades. Without a published weight added codes map to `null`, which tells the
 * evaluator to use the code's weight. Completed entries are never overwritten,
 * so a course that is both completed and pinned stays completed.
 */
export function unionCreditWeights(
  completedWeights: Readonly<Record<string, number | null>>,
  inProgressCodes: readonly string[],
  weightFor?: (code: string) => number | null,
): Record<string, number | null> {
  const union: Record<string, number | null> = { ...completedWeights };

  for (const code of inProgressCodes) {
    if (!Object.prototype.hasOwnProperty.call(union, code)) {
      union[code] = weightFor?.(code) ?? null;
    }
  }

  return union;
}

/** Codes that are in progress and not already completed. */
export function pendingInProgressCodes(
  completedWeights: Readonly<Record<string, number | null>>,
  inProgressCodes: readonly string[],
): string[] {
  return inProgressCodes.filter(
    (code) => !Object.prototype.hasOwnProperty.call(completedWeights, code),
  );
}

export interface ProgramProjection {
  /** Some program routes change the total when a full-year option is chosen. */
  totalCredits: number | null;
  /** Credits already earned (completed courses only). */
  earnedCredits: number;
  /** Extra credits the in-progress courses would contribute, never negative. */
  inProgressCredits: number;
  /** Completed-only percentage, clamped 0-100; null when the total is unknown. */
  percent: number | null;
  /** Completed + in-progress percentage, clamped; null when total is unknown. */
  projectedPercent: number | null;
}

/**
 * Folds a completed-only evaluation and a projected one into the numbers the
 * program card renders. Pass `projected === null` when there is nothing in
 * progress — the projection then collapses onto the completed figures.
 *
 * `evaluateProgram` already clamps `earnedCredits` to the program total, so a
 * program that is already complete reports a zero delta rather than overflowing.
 */
export function projectProgramProgress(
  progress: ProgramProgress,
  projected: ProgramProgress | null,
): ProgramProjection {
  const current = !projected || progress.creditConfirmation?.confirmed ? progress : projected;
  const totalCredits = current.earnedCredits > progress.earnedCredits ? current.totalCredits : progress.totalCredits;
  return {
    totalCredits,
    earnedCredits: progress.earnedCredits,
    inProgressCredits: Math.max(0, round2(current.earnedCredits - progress.earnedCredits)),
    percent: totalCredits && totalCredits !== progress.totalCredits
      ? round2(100 * progress.earnedCredits / totalCredits)
      : progress.percent,
    projectedPercent: current.percent,
  };
}
