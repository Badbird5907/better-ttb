import type { Course } from "@better-ttb/shared";
import * as React from "react";

import { computeCreditTotals, courseKey, type CreditTotals } from "@/lib/timetable";
import { useCatalogStore } from "@/stores/catalog";
import { activePlanFromState, usePlanStore, type Plan } from "@/stores/plan";

const EMPTY_COURSES: Map<string, Course> = new Map();
const coursesByKeyCache = new WeakMap<readonly Course[], Map<string, Course>>();

export function useActivePlan(): Plan {
  return usePlanStore(activePlanFromState);
}

/**
 * The loaded catalog keyed by `code:sectionCode`. Cached on the courses array,
 * so the header and the page under it share one map.
 */
export function useCoursesByKey(): Map<string, Course> {
  const courses = useCatalogStore((state) => state.catalog?.courses);

  if (!courses) {
    return EMPTY_COURSES;
  }

  let map = coursesByKeyCache.get(courses);

  if (!map) {
    map = new Map(courses.map((course) => [courseKey(course), course]));
    coursesByKeyCache.set(courses, map);
  }

  return map;
}

/** The active plan's credits per term, or null until the catalog can price them. */
export function usePlanCredits(): CreditTotals | null {
  const plan = useActivePlan();
  const coursesByKey = useCoursesByKey();

  return React.useMemo(
    () => (coursesByKey.size > 0 ? computeCreditTotals(plan, coursesByKey) : null),
    [coursesByKey, plan],
  );
}
