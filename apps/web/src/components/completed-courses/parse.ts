import { isValidCourseCode } from "@/stores/completed-courses";

export type CourseOutcome = "passed" | "failed" | "dropped" | "in-progress";

export interface ParsedCourse {
  code: string;
  grade: number | null;
  outcome: CourseOutcome;
}

export interface ParsedCourseText {
  courses: ParsedCourse[];
  /** Text shaped like a course code that isn't one, such as `XYZ999`. */
  unmatched: string[];
}

export interface ImportEntry extends ParsedCourse {
  /** `grade` fills in the missing grade of a course that is already added. */
  kind: "new" | "grade" | "added";
  selectedByDefault: boolean;
}

// A complete code needs no word boundary ("CSC148H1F", or codes run together by
// a single-line input). A partial one ("CSC148", "csc 148 h1") does.
const CODE_LIKE =
  /[A-Z]{3,4}\d{2,3}[HY]\d(?!\d)|\b[A-Z]{3,4} ?\d{2,3}(?: ?[HY]\d?)?\b/gi;
const PARTIAL_CODE = /^(?:[A-Z]{3}\d{3}|[A-Z]{3}[A-D]\d{2})[HY]?$/;
const MEETING_CODE = /^(?:LEC|TUT|PRA)/;

const CREDIT_WEIGHT = /(?:^|\s)(?:0\.[0257]\d?|1\.00?)\s+/;
const STATUS_OUTCOMES: Readonly<Record<string, CourseOutcome>> = {
  IPR: "in-progress",
  LWD: "dropped",
  WDR: "dropped",
  NCR: "failed",
};
const PASS_MARK = 50;

const OUTCOME_RANK: Readonly<Record<CourseOutcome, number>> = {
  passed: 3,
  "in-progress": 2,
  failed: 1,
  dropped: 0,
};

/**
 * Reads course codes, and any grades beside them, out of a typed list or pasted
 * transcript text. Short codes are completed from `knownCodes` when exactly one
 * course fits.
 */
export function parseCourseText(
  text: string,
  knownCodes: Pick<ReadonlyMap<string, unknown>, "has" | "keys">,
): ParsedCourseText {
  // Unmatched codes stay in this list, so text after one isn't credited to the
  // course before it.
  const found: { code: string | null; start: number; end: number }[] = [];
  const unmatched = new Set<string>();

  for (const match of text.matchAll(CODE_LIKE)) {
    const spaced = /\s/.test(match[0]);
    const candidate = match[0].replace(/\s/g, "").toUpperCase();
    const code = resolveCode(candidate, spaced, knownCodes);

    if (code === null) {
      if (
        spaced ||
        !PARTIAL_CODE.test(candidate) ||
        MEETING_CODE.test(candidate)
      ) {
        continue;
      }

      unmatched.add(candidate);
    }

    found.push({ code, start: match.index, end: match.index + match[0].length });
  }

  const courses = new Map<string, ParsedCourse>();

  found.forEach(({ code, end }, index) => {
    if (code === null) {
      return;
    }

    const course = { code, ...readResult(text.slice(end, found[index + 1]?.start)) };
    const previous = courses.get(code);

    // A repeated course is on a transcript once per attempt; keep the best.
    if (!previous || isBetterAttempt(course, previous)) {
      courses.set(code, course);
    }
  });

  return { courses: [...courses.values()], unmatched: [...unmatched] };
}

/** Whether text is a list to add in one go, rather than something to search. */
export function isCourseList({ courses, unmatched }: ParsedCourseText): boolean {
  const [first] = courses;

  return (
    first !== undefined &&
    (courses.length + unmatched.length > 1 ||
      first.grade !== null ||
      first.outcome !== "passed")
  );
}

/** What adding the parsed courses would do. A grade already entered is kept. */
export function planImport(
  courses: readonly ParsedCourse[],
  completed: Readonly<Record<string, number | null>>,
): ImportEntry[] {
  return courses.map((course) => {
    const passed = course.outcome === "passed";

    if (!(course.code in completed)) {
      return { ...course, kind: "new", selectedByDefault: passed };
    }

    const fillsGrade =
      passed && course.grade !== null && completed[course.code] === null;

    return {
      ...course,
      kind: fillsGrade ? "grade" : "added",
      selectedByDefault: fillsGrade,
    };
  });
}

function resolveCode(
  candidate: string,
  spaced: boolean,
  knownCodes: Pick<ReadonlyMap<string, unknown>, "has" | "keys">,
): string | null {
  if (isValidCourseCode(candidate)) {
    // "CSC148H1" is taken at its word, since older courses leave the catalog.
    return !spaced || knownCodes.has(candidate) ? candidate : null;
  }

  if (!PARTIAL_CODE.test(candidate)) {
    return null;
  }

  const fits = [...knownCodes.keys()].filter(
    (code) => code.startsWith(candidate) && isValidCourseCode(code),
  );

  return fits.length === 1 ? fits[0]! : null;
}

/** `after` is the text between a course code and the next one. */
function readResult(after: string): Pick<ParsedCourse, "grade" | "outcome"> {
  const weight = CREDIT_WEIGHT.exec(after);

  // Transcript rows run code, title, weight, mark, letter grade. The weight
  // anchors the mark, so numbers in titles and GPAs further on are ignored.
  if (weight) {
    const [first = "", second = ""] = after
      .slice(weight.index + weight[0].length)
      .split(/\s+/);
    const mark = /^\d{1,3}$/.test(first) ? toGrade(first) : null;
    const status = STATUS_OUTCOMES[first] ?? STATUS_OUTCOMES[second];

    if (status) {
      return { grade: null, outcome: status };
    }

    return first === "F" ? { grade: null, outcome: "failed" } : graded(mark);
  }

  const line = after.split(/[\r\n]/, 1)[0] ?? "";
  const status = line.split(/[\s,;:]+/).find((word) => word in STATUS_OUTCOMES);

  if (status) {
    return { grade: null, outcome: STATUS_OUTCOMES[status]! };
  }

  const mark =
    /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s*%/.exec(line) ??
    // Two digits at least, so the "2." of a numbered list isn't a grade.
    /^[\s,:;=|–-]*\(?(\d{2,3})\)?[\s,;|]*(?:[A-F][+-]?)?[\s,;|]*$/.exec(line) ??
    /(?:[\t,:|]| {2}| [–-] )\s*(\d{2,3})[\s,;|]*(?:[A-F][+-]?)?[\s,;|]*$/.exec(line);

  return graded(mark ? toGrade(mark[1]!) : null);
}

function graded(grade: number | null): Pick<ParsedCourse, "grade" | "outcome"> {
  return {
    grade,
    outcome: grade !== null && grade < PASS_MARK ? "failed" : "passed",
  };
}

function toGrade(value: string): number | null {
  const grade = Math.round(Number(value));

  return grade <= 100 ? grade : null;
}

function isBetterAttempt(next: ParsedCourse, previous: ParsedCourse): boolean {
  const difference = OUTCOME_RANK[next.outcome] - OUTCOME_RANK[previous.outcome];

  return (
    difference > 0 || (difference === 0 && (next.grade ?? -1) > (previous.grade ?? -1))
  );
}
