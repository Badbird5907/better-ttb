import type { Course } from "@better-ttb/shared";
import * as React from "react";

import {
  buildBreadthIndex,
  evaluateBreadth,
  type BreadthIndex,
  type BreadthProgress,
} from "@/lib/degree/breadth";
import { useInProgressCourseCodes } from "@/lib/degree/in-progress";
import { useBreadthStore } from "@/stores/breadth";
import { useCatalogStore } from "@/stores/catalog";
import { useCompletedCoursesStore } from "@/stores/completed-courses";

const indexCache = new WeakMap<readonly Course[], BreadthIndex>();

/** `null` until the timetable has loaded. */
export function useBreadthIndex(): BreadthIndex | null {
  const courses = useCatalogStore((state) => state.catalog?.courses);

  if (!courses) {
    return null;
  }

  let index = indexCache.get(courses);

  if (!index) {
    index = buildBreadthIndex(courses);
    indexCache.set(courses, index);
  }

  return index;
}

export interface BreadthState {
  /** Completed courses only. */
  progress: BreadthProgress;
  /** Completed plus everything pinned in the open plan. */
  projected: BreadthProgress;
  /** Codes behind `projected`. */
  codes: string[];
  index: BreadthIndex;
}

export function useBreadth(): BreadthState | null {
  const index = useBreadthIndex();
  const completed = useCompletedCoursesStore((state) => state.courses);
  const inProgress = useInProgressCourseCodes();
  const assignments = useBreadthStore((state) => state.assignments);

  return React.useMemo(() => {
    if (!index) {
      return null;
    }

    const done = Object.keys(completed);
    const codes = [...new Set([...done, ...inProgress])];

    return {
      progress: evaluateBreadth(done, index, assignments),
      projected: evaluateBreadth(codes, index, assignments),
      codes,
      index,
    };
  }, [assignments, completed, inProgress, index]);
}
