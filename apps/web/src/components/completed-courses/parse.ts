import { blankTitleCodes } from "@/lib/title-codes";

export type CourseOutcome = "passed" | "failed" | "dropped" | "in-progress";

/**
 * Something only the student can settle, so the course isn't ticked for them.
 * - `credit-only`: a CR counts for credits and breadth, but UTM and UTSC don't
 *   count it toward a program and Arts & Science normally doesn't.
 * - `fall-or-failed`: an F with no mark can be the term or the grade.
 */
export type ImportQuestion = "credit-only" | "fall-or-failed";

interface CourseResult {
  grade: number | null;
  outcome: CourseOutcome;
  question?: ImportQuestion;
}

export interface ParsedCourse extends CourseResult {
  code: string;
  /** The short code this one was completed from, such as `CSC148`. */
  typedAs?: string;
}

export interface ParsedCourseText {
  courses: ParsedCourse[];
  /** Codes that can't be added as written: `XYZ999`, `MAT1**H1`, `CSC2515H`. */
  unmatched: string[];
}

export interface ImportEntry extends ParsedCourse {
  /** `grade` fills in the missing grade of a course that is already added. */
  kind: "new" | "grade" | "added";
  selectedByDefault: boolean;
}

type KnownCodes = Pick<ReadonlyMap<string, unknown>, "has" | "keys">;

/** A code in the text, up to the row of text it begins. */
interface CodeMatch {
  /** Null when the code isn't recognised. Its row still ends the one before it. */
  code: string | null;
  text: string;
  start: number;
  end: number;
}

// Three letters and three digits, or at UTSC a level from A to D and two digits.
const COMPLETE_CODE = /^[A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]\d$/;
const SHORT_CODE = /^[A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]?$/;
const MEETING_CODE = /^(?:LEC|TUT|PRA)/;

const CODE_LIKE = new RegExp(
  [
    // A single-line input can run codes together, with a section or grade letter
    // in between ("CSC148H1FMAT137Y1"), so this needs no word boundary.
    String.raw`(?:(?<![A-Z])[A-FSY])?([A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]\d)(?!\d)`,
    String.raw`\b[A-Z]{3}(?:[ -]?\d{3}|[A-D][ -]?\d{2})[ -]?[HY]\d(?!\d)`,
    // Graduate codes, and transfer credit without a course: "***100", "MAT1**H1".
    String.raw`\b[A-Z]{3} ?\d{4}[HY]\d?\b`,
    String.raw`(?<![\w*])(?:\*{3}\d{3}|[A-Z]{3}[A-D\d*][\d*]\*)(?:[HY]\d)?`,
    // Misspelt codes such as "MATH135H5", then short ones.
    String.raw`\b[A-Z]{3,4}\d{2,3}[HY]\d(?!\d)`,
    String.raw`\b[A-Z]{3,4} ?\d{2,3}(?: ?[HY]\d?)?\b`,
  ].join("|"),
  "gi",
);

const CREDIT_WEIGHT = /(?:^|[\s,;|"(])(?:0\.\d{1,2}|1\.00?)(?=[\s,;|")]|$)/;
// Results from the regulations of all four faculties that give no credit, or
// none yet. FL% and NC% count in the grade point average.
const STATUS_OUTCOMES: Readonly<Record<string, CourseOutcome>> = {
  IPR: "in-progress",
  SDF: "in-progress",
  GWR: "in-progress",
  NGA: "in-progress",
  INC: "in-progress",
  LWD: "dropped",
  WDR: "dropped",
  NCR: "failed",
  "NC%": "failed",
  FL: "failed",
  "FL%": "failed",
  DNW: "failed",
};
const LETTER_GRADE = /^[A-F][+-]?$/;
const NUMBER = /^\d{1,3}(?:\.\d+)?%?$/;
// A number after one of these is part of a section, a term or a place.
const NUMBERED_LABEL = /^(?:LEC|TUT|PRA|SEC|SECTION|FALL|WINTER|SUMMER|YEAR|ROOM)$/;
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
 * course fits and it's at the campus of the student's faculty.
 */
export function parseCourseText(
  text: string,
  knownCodes: KnownCodes,
  faculty = "ARTSC",
): ParsedCourseText {
  const source = blankTitleCodes(text.replace(/[\u00a0\u202f]/g, " "));
  const rows = withoutTitleCodes(source, findCodes(source, knownCodes, faculty));
  const results = readResults(source, rows, faculty);
  const courses = new Map<string, ParsedCourse>();
  const unmatched = new Set<string>();

  rows.forEach(({ code, text }, index) => {
    if (code === null) {
      unmatched.add(text);
      return;
    }

    const course: ParsedCourse = {
      code,
      ...results[index]!,
      ...(code === text ? {} : { typedAs: text }),
    };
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
    courses.length + unmatched.length > 1 ||
    (first !== undefined &&
      (first.grade !== null ||
        first.outcome !== "passed" ||
        first.question === "credit-only"))
  );
}

/** What adding the parsed courses would do. A grade already entered is kept. */
export function planImport(
  courses: readonly ParsedCourse[],
  completed: Readonly<Record<string, number | null>>,
): ImportEntry[] {
  return courses.map((course) => {
    const passed = course.outcome === "passed" && !course.question;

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

function findCodes(source: string, knownCodes: KnownCodes, faculty: string): CodeMatch[] {
  return [...source.matchAll(CODE_LIKE)].flatMap((match) => {
    const start = match.index;
    const end = start + match[0].length;
    const spaced = match[0].includes(" ");
    const text = (match[1] ?? match[0]).replace(/[ -]/g, "").toUpperCase();

    if (COMPLETE_CODE.test(text)) {
      // Taken at its word, since older courses leave the catalog.
      return { code: text, text, start, end };
    }
    if (MEETING_CODE.test(text)) {
      return [];
    }

    if (!SHORT_CODE.test(text)) {
      const isCode =
        /\*|[HY]\d$/.test(text) || (!spaced && /[HY]$|^[A-Z]{4}\d{3}$/.test(text));

      return isCode ? { code: null, text, start, end } : [];
    }

    const [letters = ""] = /^[A-Z]+/.exec(text) ?? [];
    const subject = [...knownCodes.keys()].filter((code) => code.startsWith(letters));
    const code = completeCode(text, subject, faculty);
    // "GPA 350" and "top 100" have the shape of a spaced short code too.
    const isCode =
      code !== null ||
      !spaced ||
      /[HY]$/.test(text) ||
      subject.length > 0 ||
      isWholeItem(source, start, end);

    return isCode ? { code, text, start, end } : [];
  });
}

function completeCode(
  short: string,
  codes: readonly string[],
  faculty: string,
): string | null {
  const fits = codes.filter((code) => code.startsWith(short) && COMPLETE_CODE.test(code));
  const [code] = fits;

  // The student may have taken a course their own campus no longer offers.
  return fits.length === 1 && code && isAtCampusOf(code, faculty) ? code : null;
}

function isAtCampusOf(code: string, faculty: string): boolean {
  // The fourth letter already says a course is at UTSC.
  if (/^[A-Z]{4}/.test(code)) {
    return true;
  }

  const campus = code.endsWith("5") ? "ERIN" : code.endsWith("3") ? "SCAR" : null;

  return campus === (faculty === "ERIN" || faculty === "SCAR" ? faculty : null);
}

function isWholeItem(source: string, start: number, end: number): boolean {
  return (
    /(?:^|[\n,;])\s*$/.test(source.slice(Math.max(0, start - 20), start)) &&
    /^\s*(?:$|[\n,;]|\d)/.test(source.slice(end))
  );
}

/**
 * Leaves out codes that are part of a title. A transcript has one credit weight
 * per row, so a code between a row's title and its weight doesn't start a row.
 */
function withoutTitleCodes(source: string, codes: readonly CodeMatch[]): CodeMatch[] {
  const rows: CodeMatch[] = [];

  codes.forEach((found, index) => {
    const row = rows.at(-1);

    if (row && !startsLine(source, found)) {
      const before = source.slice(row.end, found.start);
      const next = codes.slice(index + 1).find((other) => startsLine(source, other));

      if (
        /\b(?!(?:also|then|plus|with)\b)[a-z]{4,}/i.test(before) &&
        !CREDIT_WEIGHT.test(before) &&
        !readLine(before) &&
        CREDIT_WEIGHT.test(source.slice(found.end, next?.start))
      ) {
        return;
      }
    }

    rows.push(found);
  });

  return rows;
}

function startsLine(source: string, { start }: CodeMatch): boolean {
  const line = source.slice(source.lastIndexOf("\n", start - 1) + 1, start);

  return start === 0 || !/[a-z]/i.test(line);
}

function readResults(
  source: string,
  rows: readonly CodeMatch[],
  faculty: string,
): CourseResult[] {
  const leading = leadingNumbers(source, rows);

  if (leading?.are === "marks") {
    return leading.numbers.map(graded);
  }

  const bodies = rows.map(({ end }, index) => {
    const next = rows[index + 1];
    const body = source.slice(end, next?.start);
    const text = next && leading ? body.replace(LEADING_NUMBER, "") : body;
    // What is left of the next row's line belongs to that row.
    return next && text.includes("\n") ? text.slice(0, text.lastIndexOf("\n")) : text;
  });
  // "CSC148H1 F, MAT137Y1 Y" gives terms, so its F isn't a failing grade.
  const listsTerms = bodies.some((body) => /^[ \t,-]+[SY](?![\w-])/i.test(body));

  return bodies.map((body) => {
    const result = readResult(body);

    if (
      (result.question === "fall-or-failed" && listsTerms) ||
      // Engineering only gives CR where that is how the requirement is graded.
      (result.question === "credit-only" && faculty === "APSC")
    ) {
      return graded(null);
    }

    return result;
  });
}

const LEADING_NUMBER = /(?:^|[\n,;|])\s*\(?(\d{1,3})([.):]?)[\s,–-]*$/;

/**
 * Numbers in front of every code either number the list or, as in "84 CSC148H1,
 * 41 MAT137Y1", are marks.
 */
function leadingNumbers(
  source: string,
  rows: readonly CodeMatch[],
): { are: "positions" | "marks"; numbers: number[] } | null {
  const found = rows.flatMap((row, index) => {
    const match = LEADING_NUMBER.exec(source.slice(rows[index - 1]?.end ?? 0, row.start));

    return match ? { number: Number(match[1]), punctuated: match[2] !== "" } : [];
  });
  const [first] = found;
  const last = rows.at(-1);

  if (!first || !last || found.length < rows.length) {
    return null;
  }

  const numbers = found.map(({ number }) => number);

  if (
    numbers.length > 1 &&
    (first.number <= 1 || first.punctuated) &&
    numbers.every((number, index) => number === first.number + index)
  ) {
    return { are: "positions", numbers };
  }

  return numbers.every((number) => number >= 10 && number <= 100) &&
    !found.some(({ punctuated }) => punctuated) &&
    !/\d/.test(source.slice(last.end))
    ? { are: "marks", numbers }
    : null;
}

/** `body` is the text between a course code and the next one. */
function readResult(body: string): CourseResult {
  // Section letters are written against the code: "CSC148H1F", "CSC148H1-F".
  const text = body.replace(/^-?[FSY](?![A-Z])/i, "");
  const weight = CREDIT_WEIGHT.exec(text);

  // Transcript rows run code, title, weight, mark, letter grade. The weight
  // anchors the mark, so numbers in titles and GPAs further on are ignored.
  if (weight) {
    const after = text.slice(weight.index + weight[0].length);

    return readColumns(after) ?? readLine(firstLine(after)) ?? graded(null);
  }

  return readLine(firstLine(text)) ?? readCells(text) ?? graded(null);
}

/** Reads the columns that follow a credit weight, on one line or one per line. */
function readColumns(after: string): CourseResult | null {
  const [first = "", second = ""] = cellsOf(after);
  const status = readStatus([first, second, ...cellsOf(firstLine(after))]);

  if (status) {
    return status;
  }
  if (first === "F") {
    return { grade: null, outcome: "failed" };
  }
  if (NUMBER.test(first)) {
    return graded(toGrade(first));
  }
  if (/^(?:[A-E][+-]?|EXT|XTR|X)$/.test(first) && NUMBER.test(second)) {
    return graded(toGrade(second));
  }

  // Anything else, such as a title after the weight, isn't a result.
  return /^(?:P|PASS|AEG|EXT|XTR|X)$/.test(first) ? graded(null) : null;
}

/** Reads a mark, a letter or a status beside a code that has no credit weight. */
function readLine(line: string): CourseResult | null {
  // The "2)" of a numbered list isn't a mark, but "(84)" is.
  const cells = cellsOf(line.replace(/(?<![(\d])\d{1,3}\)/g, " "));
  const status = readStatus(cells);

  if (status) {
    return status;
  }

  let end = cells.length;
  while (end > 0 && LETTER_GRADE.test(cells[end - 1]!)) {
    end -= 1;
  }
  const last = cells[end - 1];
  const mark =
    cells.find((cell, index) => isMark(cell) && isLetterFor(toGrade(cell), cells[index + 1])) ??
    cells.slice(0, 1).find(isMark) ??
    /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s*%/.exec(line)?.[1] ??
    (isMark(last) && !NUMBERED_LABEL.test(cells[end - 2] ?? "") ? last : undefined);

  if (mark !== undefined) {
    return graded(toGrade(mark));
  }

  return cells.includes("F", end)
    ? { grade: null, outcome: "passed", question: "fall-or-failed" }
    : null;
}

/** Two digits at least, so the "2" of a numbered list isn't a grade. */
function isMark(cell = ""): boolean {
  return /^[1-9]\d/.test(cell) && NUMBER.test(cell) && toGrade(cell) !== null;
}

/** Reads a mark or status on a line of its own, below the code or its title. */
function readCells(body: string): CourseResult | null {
  const lines = body.split(/[\r\n]+/).slice(1).filter((line) => line.trim() !== "");
  const isResult = (line: string) => {
    const [cell = "", ...others] = cellsOf(line);

    return (
      others.length === 0 &&
      (NUMBER.test(cell) || LETTER_GRADE.test(cell) || readStatus([cell]) !== null)
    );
  };
  const start = lines.findIndex(isResult);

  if (start < 0 || start > 1) {
    return null;
  }

  const end = lines.findIndex((line, index) => index > start && !isResult(line));

  return readLine(lines.slice(start, end < 0 ? undefined : end).join(" "));
}

function readStatus(cells: readonly string[]): CourseResult | null {
  const status = cells.find((cell) => cell in STATUS_OUTCOMES);

  if (status) {
    return { grade: null, outcome: STATUS_OUTCOMES[status]! };
  }

  return cells.includes("CR")
    ? { grade: null, outcome: "passed", question: "credit-only" }
    : null;
}

function cellsOf(text: string): string[] {
  return text
    .toUpperCase()
    .split(/[\s,;:|="()]+/)
    .map((cell) => cell.replace(/^[–—-]+/, ""))
    .filter((cell) => cell !== "");
}

function firstLine(text: string): string {
  return text.split(/[\r\n]/, 1)[0] ?? "";
}

function graded(grade: number | null): CourseResult {
  return {
    grade,
    outcome: grade !== null && grade < PASS_MARK ? "failed" : "passed",
  };
}

function toGrade(value: string): number | null {
  const grade = Math.round(Number(value.replace("%", "")));

  return grade <= 100 ? grade : null;
}

/** Whether a letter is the grade a mark earns, so the two belong together. */
function isLetterFor(mark: number | null, letter = ""): boolean {
  if (mark === null || !LETTER_GRADE.test(letter)) {
    return false;
  }

  return letter[0] === (mark >= 80 ? "A" : mark >= 70 ? "B" : mark >= 60 ? "C" : mark >= 50 ? "D" : "F");
}

function isBetterAttempt(next: ParsedCourse, previous: ParsedCourse): boolean {
  const difference = OUTCOME_RANK[next.outcome] - OUTCOME_RANK[previous.outcome];

  if (difference !== 0) {
    return difference > 0;
  }

  // With no mark on either, a row that says more than the code alone is kept.
  return next.grade === previous.grade
    ? next.question !== undefined && previous.question === undefined
    : (next.grade ?? -1) > (previous.grade ?? -1);
}
