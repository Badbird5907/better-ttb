import type {
  Course,
  DayNumber,
  DeliveryMode,
  SectionCode,
} from "@better-ttb/shared";
import MiniSearch from "minisearch";

import { stripHtml } from "@/lib/sanitize";
import type { Faculty } from "@/stores/term";

export interface CourseSearchDocument {
  id: string;
  code: string;
  name: string;
  description: string;
}

export interface CourseSearchIndex {
  courses: Course[];
  documents: CourseSearchDocument[];
  byId: Map<string, Course>;
  index: MiniSearch<CourseSearchDocument>;
}

export const ENGINEERING_ELECTIVES: Readonly<Record<string, string>> = {
  CS: "Complementary Studies",
  HSS: "Humanities & Social Sciences",
  NSC: "Natural Science",
};
const ENGINEERING_ELECTIVE_CODES = Object.keys(ENGINEERING_ELECTIVES);

export interface CourseSearchFilters {
  /** Default browsing scope. Shared pickers leave this at "all". */
  faculty: "all" | Faculty;
  engineeringElectives: string[];
  fitsSchedule: boolean;
  departments: string[];
  levels: string[];
  sectionCodes: SectionCode[];
  deliveryModes: DeliveryMode[];
  creditWeights: number[];
  breadthCodes: string[];
  instructor: string;
  days: DayNumber[];
  availableSpace: boolean;
  waitlistable: boolean;
}

export const DEFAULT_SEARCH_FILTERS: CourseSearchFilters = {
  faculty: "all",
  engineeringElectives: [],
  fitsSchedule: false,
  departments: [],
  levels: [],
  sectionCodes: [],
  deliveryModes: [],
  creditWeights: [],
  breadthCodes: [],
  instructor: "",
  days: [],
  availableSpace: false,
  waitlistable: false,
};

export const DAY_FILTERS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
] as const satisfies ReadonlyArray<{ value: DayNumber; label: string }>;

export const DELIVERY_MODE_LABELS: Record<DeliveryMode, string> = {
  ASYNC: "Async",
  HYBR: "Hybrid",
  INPER: "In person",
  SYNC: "Sync online",
};

export function createCourseSearch(courses: Course[]): CourseSearchIndex {
  const documents = courses.map((course) => ({
    id: courseSearchId(course),
    code: course.code,
    name: course.name,
    description: stripHtml(course.cmCourseInfo?.description ?? null),
  }));
  const byId = new Map<string, Course>();

  courses.forEach((course) => {
    byId.set(courseSearchId(course), course);
  });

  const index = new MiniSearch<CourseSearchDocument>({
    fields: ["code", "name", "description"],
    idField: "id",
    storeFields: ["code", "name"],
    searchOptions: {
      boost: { code: 4, name: 2, description: 1 },
      fuzzy: 0.2,
      prefix: true,
    },
  });

  index.addAll(documents);

  return {
    courses,
    documents,
    byId,
    index,
  };
}

export function getSearchFaculty(
  query: string,
  filters: CourseSearchFilters,
): CourseSearchFilters["faculty"] {
  // Departments and credit requirements can reach outside the home faculty.
  if (
    query.trim() ||
    filters.departments.length ||
    filters.breadthCodes.length ||
    filters.engineeringElectives.length
  ) {
    return "all";
  }
  return filters.faculty;
}

export function searchCourses(
  searchIndex: CourseSearchIndex,
  query: string,
  filters: CourseSearchFilters,
  scheduleFit?: (course: Course) => boolean,
): Course[] {
  const trimmedQuery = query.trim();
  const code = /^[a-z]{3,4}\s*\d{2,3}(?:[hy]\d?)?$/i.test(trimmedQuery)
    ? trimmedQuery.replace(/\s+/g, "").toUpperCase()
    : null;
  const candidates = trimmedQuery
    ? searchIndex.index
        .search(code ?? trimmedQuery)
        .map((result) => searchIndex.byId.get(String(result.id)))
        .filter((course): course is Course => course !== undefined)
    : searchIndex.courses;

  if (code) {
    // Keep all offerings ahead of fuzzy hits and mentions in other descriptions.
    candidates.sort(
      (a, b) => Number(b.code.startsWith(code)) - Number(a.code.startsWith(code)),
    );
  }

  return filterCourses(
    candidates,
    { ...filters, faculty: getSearchFaculty(query, filters) },
    scheduleFit,
  );
}

export function filterCourses(
  courses: readonly Course[],
  filters: CourseSearchFilters,
  scheduleFit?: (course: Course) => boolean,
): Course[] {
  return courses.filter((course) =>
    courseMatchesFilters(course, filters, scheduleFit),
  );
}

export function courseMatchesFilters(
  course: Course,
  filters: CourseSearchFilters,
  scheduleFit?: (course: Course) => boolean,
): boolean {
  return (
    (filters.faculty === "all" || course.faculty.code === filters.faculty) &&
    matchesDepartment(course, filters.departments) &&
    matchesLevel(course, filters.levels) &&
    matchesSectionCode(course, filters.sectionCodes) &&
    matchesDeliveryMode(course, filters.deliveryModes) &&
    matchesCreditWeight(course, filters.creditWeights) &&
    matchesBreadth(course, filters.breadthCodes) &&
    (filters.engineeringElectives.length === 0 ||
      getEngineeringElectives(course).some((code) =>
        filters.engineeringElectives.includes(code),
      )) &&
    matchesInstructor(course, filters.instructor) &&
    matchesDays(course, filters.days) &&
    (!filters.availableSpace || hasAvailableSpace(course)) &&
    (!filters.waitlistable || isWaitlistable(course)) &&
    (!filters.fitsSchedule || !scheduleFit || scheduleFit(course))
  );
}

export function hasActiveFilters(filters: CourseSearchFilters): boolean {
  return countActiveFilters(filters) > 0;
}

export function countActiveFilters(filters: CourseSearchFilters): number {
  return (
    filters.engineeringElectives.length +
    Number(filters.fitsSchedule) +
    filters.departments.length +
    filters.levels.length +
    filters.sectionCodes.length +
    filters.deliveryModes.length +
    filters.creditWeights.length +
    filters.breadthCodes.length +
    filters.days.length +
    (filters.instructor.trim() ? 1 : 0) +
    Number(filters.availableSpace) +
    Number(filters.waitlistable)
  );
}

export function courseSearchId(course: Course): string {
  return course.id || `${course.code}:${course.sectionCode}`;
}

export function getCourseLevel(course: Course): string | null {
  const digit = course.code.at(3);

  if (!digit || !/[1-5]/.test(digit)) {
    return null;
  }

  return `${digit}00`;
}

// The organization granting elective credit can differ from the teaching faculty.
export function getEngineeringElectives(course: Course): string[] {
  const codes = new Set<string>();

  for (const breadth of course.breadths) {
    if (!isRecord(breadth)) continue;
    const { org, breadthTypes } = breadth;
    if (!isRecord(org) || org.code !== "APSC" || !Array.isArray(breadthTypes)) {
      continue;
    }

    for (const type of breadthTypes) {
      if (
        isRecord(type) &&
        type.kind === "ELECTIVE" &&
        typeof type.code === "string"
      ) {
        codes.add(type.code);
      }
    }
  }

  return ENGINEERING_ELECTIVE_CODES.filter((code) => codes.has(code));
}

export function getCourseBreadthCodes(course: Course): string[] {
  const codes = new Set<string>();

  course.breadths.forEach((breadth) => collectBreadthCodes(breadth, codes));
  (course.cmCourseInfo?.breadthRequirements ?? []).forEach((breadth) => {
    const match = breadth.match(/\bBR\s*=?\s*([1-5])\b/i);

    if (match?.[1]) {
      codes.add(`BR=${match[1]}`);
    }
  });

  return [...codes].sort(compareBreadthCodes);
}

export function getCourseDeliveryModes(course: Course): DeliveryMode[] {
  const modes = new Set<DeliveryMode>();

  course.sections.forEach((section) => {
    section.deliveryModes.forEach((deliveryMode) => modes.add(deliveryMode.mode));

    if (section.tbaInd === "Y" || section.meetingTimes.length === 0) {
      modes.add("ASYNC");
    }
  });

  return [...modes].sort();
}

export function hasAvailableSpace(course: Course): boolean {
  return course.sections.some(
    (section) => section.currentEnrolment < section.maxEnrolment,
  );
}

export function isWaitlistable(course: Course): boolean {
  return (
    course.primaryWaitlistable ||
    course.sections.some((section) => section.waitlistInd === "Y")
  );
}

function matchesDepartment(course: Course, departments: readonly string[]): boolean {
  if (departments.length === 0) {
    return true;
  }

  return departments.some((department) => {
    const normalized = department.toLowerCase();

    return (
      course.department.code.toLowerCase() === normalized ||
      course.department.name.toLowerCase() === normalized
    );
  });
}

function matchesLevel(course: Course, levels: readonly string[]): boolean {
  return levels.length === 0 || levels.includes(getCourseLevel(course) ?? "");
}

function matchesSectionCode(
  course: Course,
  sectionCodes: readonly SectionCode[],
): boolean {
  return sectionCodes.length === 0 || sectionCodes.includes(course.sectionCode);
}

function matchesDeliveryMode(
  course: Course,
  deliveryModes: readonly DeliveryMode[],
): boolean {
  if (deliveryModes.length === 0) {
    return true;
  }

  const courseModes = getCourseDeliveryModes(course);
  return deliveryModes.some((mode) => courseModes.includes(mode));
}

function matchesCreditWeight(course: Course, creditWeights: readonly number[]): boolean {
  return creditWeights.length === 0 || creditWeights.includes(course.maxCredit);
}

function matchesBreadth(course: Course, breadthCodes: readonly string[]): boolean {
  if (breadthCodes.length === 0) {
    return true;
  }

  const courseBreadths = getCourseBreadthCodes(course);
  return breadthCodes.some((breadth) => courseBreadths.includes(breadth));
}

function matchesInstructor(course: Course, instructor: string): boolean {
  const normalized = instructor.trim().toLowerCase();

  if (normalized.length === 0) {
    return true;
  }

  return course.sections.some((section) =>
    section.instructors.some((entry) =>
      `${entry.firstName} ${entry.lastName}`.toLowerCase().includes(normalized),
    ),
  );
}

function matchesDays(course: Course, days: readonly DayNumber[]): boolean {
  if (days.length === 0) {
    return true;
  }

  return course.sections.some((section) =>
    section.meetingTimes.some((meeting) => days.includes(meeting.start.day)),
  );
}

function collectBreadthCodes(value: unknown, codes: Set<string>): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectBreadthCodes(entry, codes));
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  if (typeof value.code === "string" && /^BR=[1-5]$/i.test(value.code)) {
    codes.add(value.code.toUpperCase());
  }

  Object.values(value).forEach((entry) => collectBreadthCodes(entry, codes));
}

function compareBreadthCodes(left: string, right: string): number {
  return breadthRank(left) - breadthRank(right);
}

function breadthRank(value: string): number {
  const match = value.match(/([1-5])$/);
  return match?.[1] ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
