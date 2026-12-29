import type { DegreeProgram, ProgramProgress } from "@better-ttb/shared";

import type { RequisiteGraph } from "@/lib/requisites/graph";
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

/**
 * Engineering credit weights vary even among courses with the same H/Y suffix.
 * Only a single named course has an unambiguous weight in a calendar row.
 * For choices, use the offering's own weight, never the entire choice target.
 */
export function engineeringCourseWeight(
  program: DegreeProgram,
  graph: RequisiteGraph | null,
): (code: string) => number {
  const published = new Map<string, number>();
  for (const section of program.completion?.sections ?? []) {
    for (const { advisory, req, credits } of section.clauses) {
      if (!advisory && req?.kind === "course" && credits !== null) {
        published.set(req.code, credits);
      }
    }
  }

  return (code) => {
    const weight = published.get(code)
      ?? preferredOffering(graph?.nodes.get(code)?.offerings ?? [])?.maxCredit;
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
  if (projected === null) {
    return {
      earnedCredits: progress.earnedCredits,
      inProgressCredits: 0,
      percent: progress.percent,
      projectedPercent: progress.percent,
    };
  }

  return {
    earnedCredits: progress.earnedCredits,
    inProgressCredits: Math.max(
      0,
      round2(projected.earnedCredits - progress.earnedCredits),
    ),
    percent: progress.percent,
    projectedPercent: projected.percent,
  };
}
