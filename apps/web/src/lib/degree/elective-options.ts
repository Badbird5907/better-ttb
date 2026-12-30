import { requirementAccepts, type Course, type DegreeProgram, type ProgramReq } from "@better-ttb/shared";

import { hasAvailableSpace, CAMPUS_CATEGORIES, ENGINEERING_ELECTIVES, getCourseBreadthCodes, getEngineeringElectives } from "@/lib/search";
import { TERM_LABELS, otherTerm } from "@/lib/term";
import { courseAppliesToTerm, type Term } from "@/lib/timetable";
import type { Faculty } from "@/stores/term";

import { BREADTH_CATEGORIES, BREADTH_NAMES } from "./breadth";
import { isEngineeringProgram, programKey } from "./calendar";
import { programElectiveCodes } from "./engineering-plan";
import { engineeringSupplement } from "./engineering-supplements";
import { isMinor } from "./minors";

/** The courses one of the student's programs lists. */
export interface ElectiveList {
  id: string;
  name: string;
  has: (code: string) => boolean;
  /** On the Faculty's page but not in the calendar, so credit needs confirming. */
  unofficial?: ReadonlySet<string>;
}

type Pool = Extract<ProgramReq, { kind: "pool" }>;

/** "Any 300-level CSC course" narrows things down. "Any course" doesn't. */
function subjectPools(req: ProgramReq): Pool[] {
  switch (req.kind) {
    case "pool": return req.subject || req.subjects ? [req] : [];
    case "allOf":
    case "oneOf": return req.items.flatMap(subjectPools);
    case "chooseCredits": return req.from.flatMap(subjectPools);
    default: return [];
  }
}

export function electiveList(program: DegreeProgram): ElectiveList {
  const { id, name } = program;
  if (isEngineeringProgram(id) && !isMinor(program)) {
    const codes = programElectiveCodes(program);
    return { id, name, has: (code) => codes.has(code) };
  }
  const sections = (program.completion?.sections ?? []).filter(({ label }) => label !== "Conditions and exclusions");
  const codes = new Set(sections.flatMap(({ clauses }) => clauses.flatMap((clause) => clause.courses)));
  // The Faculty's page can be ahead of the calendar.
  const page = isEngineeringProgram(id) ? engineeringSupplement(programKey(id)) : undefined;
  for (const code of page?.codes ?? []) codes.add(code);
  const pools = sections.flatMap(({ clauses }) =>
    clauses.flatMap(({ req, advisory }) => (req && !advisory ? subjectPools(req) : [])),
  );
  return {
    id, name,
    has: (code) => codes.has(code) || pools.some((pool) => requirementAccepts(pool, code)),
    unofficial: new Set(page?.additional),
  };
}

/** Elective or breadth categories, by the code `electiveTypes` returns. */
export function electiveCategories(faculty: Faculty): [code: string, name: string][] {
  if (faculty === "APSC") return Object.entries(ENGINEERING_ELECTIVES);
  if (faculty === "ARTSC") return BREADTH_CATEGORIES.map((n) => [`BR=${n}`, `Breadth ${n} · ${BREADTH_NAMES[n]}`]);
  return Object.entries(CAMPUS_CATEGORIES[faculty]);
}

export function electiveTypes(course: Course, faculty: Faculty): string[] {
  return faculty === "APSC" ? getEngineeringElectives(course) : getCourseBreadthCodes(course, faculty);
}

export interface ElectiveOption {
  course: Course;
  types: string[];
  lists: ElectiveList[];
  /** False for a course that only a search can reach. */
  listed: boolean;
  /** Why it can't be added as things stand. */
  blocked: string | null;
  full: boolean;
}

type Finder = (course: Course) => Iterator<unknown>;

export interface ElectiveListing {
  courses: Iterable<Course>;
  term: Term;
  faculty: Faculty;
  lists: readonly ElectiveList[];
  pinned: ReadonlySet<string>;
  /** Section combinations that fit the plan, and ones that exist at all. */
  fits: Finder;
  exists: Finder;
}

function whyBlocked(course: Course, { term, pinned, fits, exists }: ElectiveListing): string | null {
  if (pinned.has(course.code)) return "Already in your plan";
  if (!courseAppliesToTerm(course.sectionCode, term)) return `Only offered in ${TERM_LABELS[otherTerm(term)]}`;
  const running = course.sections.filter((section) => section.cancelInd !== "Y");
  if (course.cancelInd === "Y" || (course.sections.length > 0 && !running.length)) return "Cancelled";
  if (!running.length) return "No sections published yet";
  if (!fits(course).next().done) return null;
  if (!exists(course).next().done) return "Conflicts with your timetable";
  const closed = running.filter((section) => section.teachMethod === course.primaryTeachMethod)
    .every((section) => section.openLimitInd === "C");
  return closed ? "Closed for enrolment" : "Times not announced yet";
}

function matcher(query: string): ((course: Course) => boolean) | null {
  const text = query.trim().toLowerCase();
  if (!text) return null;
  const compact = text.replace(/\s+/g, "");
  const words = text.split(/\s+/);
  return ({ code, name }) => {
    const title = `${code} ${name}`.toLowerCase();
    return title.replace(/\s+/g, "").includes(compact) || words.every((word) => title.includes(word));
  };
}

/**
 * Electives for the term. Nothing on the student's lists is dropped: a course
 * that can't be added comes back with the reason. A search covers the whole
 * timetable, since a free elective can be almost anything.
 */
export function listElectives(listing: ElectiveListing, query = "", category = ""): ElectiveOption[] {
  const { courses, term, faculty, lists } = listing;
  const matches = matcher(query);
  const found: Omit<ElectiveOption, "blocked" | "full">[] = [];
  const inTerm = new Set<string>();

  for (const course of courses) {
    if (course.maxCredit === 0 || (matches && !matches(course))) continue;
    const types = electiveTypes(course, faculty);
    const own = lists.filter((list) => list.has(course.code));
    const listed = own.length > 0 || (faculty === "APSC" ? types.length > 0 : course.faculty.code === faculty);
    if (!listed && !matches) continue;
    if (category && !types.includes(category) && !own.some(({ id }) => id === category)) continue;
    if (courseAppliesToTerm(course.sectionCode, term)) inTerm.add(course.code);
    found.push({ course, types, lists: own, listed });
  }

  const compact = query.replace(/\s+/g, "").toUpperCase();
  const byCode = ({ course }: { course: Course }) => (compact && course.code.startsWith(compact) ? 0 : 1);
  return found
    .filter(({ course }) => courseAppliesToTerm(course.sectionCode, term) || !inTerm.has(course.code))
    .map((option) => ({
      ...option,
      blocked: whyBlocked(option.course, listing),
      full: !hasAvailableSpace(option.course),
    }))
    .sort((a, b) =>
      byCode(a) - byCode(b) ||
      Number(b.listed) - Number(a.listed) ||
      a.course.code.localeCompare(b.course.code));
}
