import type { Course } from "@better-ttb/shared";
import * as React from "react";

import { buildRequisiteGraph, type RequisiteGraph } from "./graph";

let cachedCourses: readonly Course[] | null = null;
let cachedGraph: RequisiteGraph | null = null;

/**
 * Build (or reuse) the catalog-wide requisite graph. Cached module-wide by
 * catalog array reference so the ~3.7k-course parse happens once per catalog
 * load, shared across routes.
 */
export function getRequisiteGraph(courses: readonly Course[]): RequisiteGraph {
  if (cachedCourses !== courses || cachedGraph === null) {
    cachedGraph = buildRequisiteGraph(courses);
    cachedCourses = courses;
  }

  return cachedGraph;
}

export function useRequisiteGraph(
  courses: readonly Course[] | null | undefined,
): RequisiteGraph | null {
  return React.useMemo(
    () => (courses ? getRequisiteGraph(courses) : null),
    [courses],
  );
}

export { preferredOffering } from "./graph";
