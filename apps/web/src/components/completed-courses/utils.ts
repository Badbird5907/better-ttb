import { passedCourses } from "@/lib/passed-courses";
import * as React from "react";

import { courseCreditWeight } from "@better-ttb/shared";

import { useCatalogStore } from "@/stores/catalog";

export { formatCredits } from "@/lib/credits";

type Weights = ReadonlyMap<string, number>;
const cachedWeights = new WeakMap<object, Weights>();

/** Share the index across all course rows. An H/Y suffix alone can't tell us
 * how many credits an Engineering course is worth. */
export function useCreditWeights(): Weights | undefined {
  const courses = useCatalogStore((state) => state.catalog?.courses);
  if (!courses) return undefined;
  const cached = cachedWeights.get(courses);
  if (cached) return cached;
  const weights = new Map<string, number>();
  for (const course of courses) {
    if (Number.isFinite(course.maxCredit) && !weights.has(course.code)) {
      weights.set(course.code, course.maxCredit);
    }
  }
  cachedWeights.set(courses, weights);
  return weights;
}

export function creditWeightForCode(code: string, weights?: Weights): number {
  return weights?.get(code) ?? courseCreditWeight(code) ?? 0.5;
}

export function totalCredits(codes: readonly string[], weights?: Weights): number {
  return codes.reduce((sum, code) => sum + creditWeightForCode(code, weights), 0);
}

/**
 * Converts the completed-courses store's `code -> grade %` map into the
 * `code -> credit weight override` map `evaluateProgram` expects.
 *
 * The two maps are structurally identical (`Record<string, number | null>`)
 * but mean different things, so passing the store's map straight through makes
 * a course graded 78 count as 78 credits. `weightFor` gives the published weight,
 * as many H courses are worth 0: work terms, or projects marked "0.0 credit".
 * Without one, the evaluator uses the weight the code implies.
 */
export function creditWeightsFromCompleted(
  courses: Readonly<Record<string, number | null>>,
  weightFor?: (code: string) => number | null,
): Record<string, number | null> {
  const weights: Record<string, number | null> = {};

  for (const code of Object.keys(passedCourses(courses))) {
    weights[code] = weightFor?.(code) ?? null;
  }

  return weights;
}

export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * Course code -> name from the loaded catalog. The catalog holds one entry per
 * offering (F/S/Y), so the first name seen for a code wins. Returns an empty
 * map when the catalog hasn't loaded, which every consumer treats as "no name".
 */
export function useCourseNamesByCode(): ReadonlyMap<string, string> {
  const catalog = useCatalogStore((state) => state.catalog);

  return React.useMemo(() => {
    const namesByCode = new Map<string, string>();

    catalog?.courses.forEach((course) => {
      if (!namesByCode.has(course.code)) {
        namesByCode.set(course.code, course.name);
      }
    });

    return namesByCode;
  }, [catalog]);
}
