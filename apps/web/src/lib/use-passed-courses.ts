import { useMemo } from "react";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { passedCourses } from "./passed-courses";

export function usePassedCourses() {
  const courses = useCompletedCoursesStore((state) => state.courses);
  return useMemo(() => passedCourses(courses), [courses]);
}
