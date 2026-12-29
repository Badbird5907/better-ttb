import { blankTitleCodes } from "@/lib/title-codes";

import { blankLabels } from "./blank-labels";

export type CourseOutcome = "passed" | "failed" | "dropped" | "in-progress";

/**
 * Something only the student can settle, so the course isn't ticked for them.
 * - `credit-only`: a CR counts for credits and breadth, but UTM and UTSC don't
 *   count it toward a program and Arts & Science normally doesn't.
 * - `extra`: an EXT can count toward a program, but in every faculty not toward
 *   the credits for a degree.
 * - `fall-or-failed`: an F with no mark can be the term or the grade.
 */
export type ImportQuestion = "credit-only" | "extra" | "fall-or-failed";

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
  /** Show why a single unsupported transcript row cannot be added. */
  unsupportedRow?: true;
}

export interface ImportEntry extends ParsedCourse {
  /** `grade` fills in the missing grade of a course that is already added. */
  kind: "new" | "grade" | "added";
  selectedByDefault: boolean;
}

/** The codes in the timetable, each with its title. */
type KnownCodes = Pick<ReadonlyMap<string, unknown>, "get" | "has" | "keys">;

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
    // Any letters in front end the row above ("CSC148H1FMAT137Y1", when a
    // single-line input runs codes together) or misspell the code ("BIOL120H1").
    String.raw`(?<![A-Z])([A-Z]*?)([A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]\d)(?!\d)`,
    String.raw`\b[A-Z]{3}(?:[ -]?\d{3}|[A-D][ -]?\d{2})[ -]?[HY]\d(?!\d)`,
    // UTSC's level letter written with the number: "MAT A31H3", "MAT A31".
    String.raw`\b[A-Z]{3}[ -][A-D](?:[ -]?\d{2}[ -]?[HY]3(?!\d)|\d{2}(?: ?[HY])?\b)`,
    // Graduate codes, and transfer credit without a course: "***100", "MAT1**H1".
    String.raw`\b[A-Z]{3} ?\d{4}[HY]\d?\b`,
    String.raw`(?<![\w*])(?:\*{3}\d{3}|[A-Z]{3}[A-D\d*][\d*]\*)(?:[HY]\d)?`,
    // Misspelt codes such as "MATH135H5", then short ones.
    String.raw`\b[A-Z]{3,4}\d{2,3}[HY]\d(?!\d)`,
    String.raw`\b[A-Z]{3,4} ?\d{2,3}(?: ?[HY]\d?)?\b`,
  ].join("|"),
  "gi",
);

const CREDIT_WEIGHT = /(?:^|[\s,;:|"(])(?:0\.\d{1,2}|1\.00?)(?=[\s,;:|")]|$)/;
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
const PASS_MARK = 50;
const LETTER_POINTS: Readonly<Record<string, number>> = { A: 4, B: 3, C: 2, D: 1, F: 0 };
/** An A+ is 4.0 here, but 4.3 at some universities. */
const MAX_POINTS = 4.3;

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
  const normalized = text.replace(/[\u00a0\u202f]/g, " ");
  const source = blankLabels(blankTitleCodes(withoutCatalogTitles(normalized, knownCodes)));
  const rows = findCodes(source, knownCodes, faculty).filter(
    (row, index, all) => !isInTitle(row, all[index - 1], source, knownCodes),
  );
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

  const parsed: ParsedCourseText = { courses: [...courses.values()], unmatched: [...unmatched] };
  const [row] = rows;
  if (rows.length === 1 && row?.code === null && /\*|\d{4}/.test(row.text)) {
    const body = source.slice(row.end).trimEnd();
    const result = results[0]!;
    if (/[\t\n,;|]/.test(body) || CREDIT_WEIGHT.test(body) || hasResult(result)) {
      parsed.unsupportedRow = true;
    }
  }
  return parsed;
}

/** Whether text is a list to add in one go, rather than something to search. */
export function isCourseList({ courses, unmatched, unsupportedRow }: ParsedCourseText): boolean {
  const [first] = courses;

  return (
    unsupportedRow === true ||
    courses.length + unmatched.length > 1 ||
    (first !== undefined && hasResult(first))
  );
}

function hasResult(result: CourseResult): boolean {
  return result.grade !== null || result.outcome !== "passed" || result.question !== undefined;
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

/** Keep a known title out of the label and code readers. Otherwise "41 People
 * Management ..." looks like a count and "Methods in Psyc 41" like PSYC41.
 * ACORN can cut a title mid-word immediately before the mark. */
function withoutCatalogTitles(text: string, knownCodes: KnownCodes): string {
  const parts: string[] = [];
  let copied = 0;
  for (const match of text.matchAll(CODE_LIKE)) {
    if (match.index < copied) continue;
    const code = match[0].toUpperCase();
    const title = knownCodes.get(code);
    if (typeof title !== "string" || !title || title === code) continue;

    const end = match.index + match[0].length;
    const line = firstLine(text.slice(end));
    let start = line.indexOf(title);
    let length = title.length;
    // "Senior Seminar 1" must not consume the first digit of a 17.
    if (start < 0 || /\w/.test(line[start - 1] ?? "") || /\w/.test(line[start + length] ?? "")) {
      start = line.search(/[^ \t,;|–—-]/);
      if (start < 0) continue;
      // Stop before a mark, not a credit weight. A preceding F may be the result.
      const prefix = /^(.+?) +\d{1,3}\b(?!\.\d)/.exec(line.slice(start))?.[1];
      if (!prefix || !prefix.includes(" ") || !title.startsWith(prefix)) continue;
      length = prefix.length;
    }
    parts.push(text.slice(copied, end + start), "Title");
    copied = end + start + length;
  }
  return parts.length ? parts.join("") + text.slice(copied) : text;
}

function findCodes(source: string, knownCodes: KnownCodes, faculty: string): CodeMatch[] {
  return [...source.matchAll(CODE_LIKE)].flatMap((match) => {
    const [whole, leftover = "", joined = ""] = match;
    const end = match.index + whole.length;
    const isJoined =
      leftover !== "" &&
      endsRow(leftover.toUpperCase(), lineBefore(source, match.index)) &&
      codesIn(joined.slice(0, 3).toUpperCase(), knownCodes).length > 0;
    const start = isJoined ? match.index + leftover.length : match.index;
    const spaced = whole.includes(" ");
    const text = (isJoined ? joined : whole).replace(/[ -]/g, "").toUpperCase();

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
    const subject = codesIn(letters, knownCodes);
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

/** A transfer annotation follows title words in the same column. A separate
 * "(APS164)" can start a new row even if the previous title mentions APS164. */
function isInTitle(
  { text, start, end }: CodeMatch,
  previous: CodeMatch | undefined,
  source: string,
  knownCodes: KnownCodes,
): boolean {
  if (!previous || source[start - 1] !== "(" || !SHORT_CODE.test(text)) return false;

  const column = source.slice(previous.end, start - 1).split(/[\t\r\n,;|]/).at(-1)!.trim();
  if (!column) return false;

  // The catalog can confirm a title cut off partway through the annotation.
  const title = String((previous.code && knownCodes.get(previous.code)) ?? "").toUpperCase();
  const annotation = title.indexOf(`(${text} TRANSFER)`);
  const after = source.slice(end);
  const closed = /^[^()\t\r\n,;|]*\)/.test(after);
  const transfer = /^ +transfer\)/i.test(after);
  if (
    annotation > 0 &&
    column.toUpperCase().endsWith(title.slice(0, annotation).trim()) &&
    (!closed || transfer)
  ) {
    return true;
  }

  // While the catalog loads, require the whole annotation and no intervening result.
  return (
    transfer &&
    /[a-z]{3}/i.test(column) &&
    !cellsOf(column).some((cell) => NUMBER.test(cell) || readStatus([cell]))
  );
}

function codesIn(subject: string, knownCodes: KnownCodes): string[] {
  return [...knownCodes.keys()].filter((code) => code.startsWith(subject));
}

/** Whether letters written against a code are the last of the row above it. */
function endsRow(letters: string, before: string): boolean {
  return (
    letters in STATUS_OUTCOMES ||
    letters === "CR" ||
    // A section or grade straight after a code, or a grade in a later column.
    (/^[A-FSY]$/.test(letters) && /[HY]\d(?:.*\t[^\t]{1,3}\t)?$/i.test(before)) ||
    (/^[FSY]$/.test(letters) && /[HY]\d\s$/i.test(before))
  );
}

function lineBefore(source: string, index: number): string {
  return source.slice(source.lastIndexOf("\n", index - 1) + 1, index);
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

function readResults(
  source: string,
  rows: readonly CodeMatch[],
  faculty: string,
): CourseResult[] {
  const leading = leadingResults(source, rows);

  if (leading) {
    return leading;
  }

  const numbering = listNumbering(source, rows);
  const bodies = rows.map(({ start, end }, index) => {
    const next = rows[index + 1];
    const line = lineBefore(source, start);
    const rest = source.slice(end, next?.start);
    // Otherwise the end of "(STA130H1 70)" looks like the "70)" of a list.
    const body = line.lastIndexOf("(") > line.lastIndexOf(")") ? rest.replace(")", "") : rest;
    const text = next && numbering ? body.replace(numbering, "") : body;
    // What is left of the next row's line belongs to that row.
    return next && text.includes("\n") ? text.slice(0, text.lastIndexOf("\n")) : text;
  });
  // "CSC148H1 F, MAT137Y1 Y" gives terms, so its F isn't a failing grade.
  const listsTerms = bodies.some((body) => /^[ \t,-]+[SY](?![\w-])/i.test(body));

  return bodies.map((body) => {
    const result = readResult(body);
    const isSettled =
      (result.question === "fall-or-failed" && listsTerms) ||
      // Engineering only gives CR where that is how the requirement is graded.
      (result.question === "credit-only" && faculty === "APSC");

    return isMarkedExtra(body) ? asExtra(result) : isSettled ? graded(null) : result;
  });
}

/** Whether EXT is on the row, or among its cells when each has its own line. */
function isMarkedExtra(body: string): boolean {
  return body.split(/[\r\n]+/, 7).some((line, index) => {
    const cells = cellsOf(line);

    return (index === 0 || cells.length === 1) && cells.some((cell) => /^(?:EXT|XTR)$/.test(cell));
  });
}

function asExtra(result: CourseResult): CourseResult {
  return result.outcome === "passed" ? { ...result, question: "extra" } : result;
}

const LEADING_RESULT = new RegExp(
  String.raw`(?:^|[\n,;|])\s*\(?(\d{1,3}|CR|${Object.keys(STATUS_OUTCOMES).join("|")})[\s,–-]*$`,
  "i",
);
/** An item of a numbered list. It can follow a title or several courses. */
const ITEM_NUMBER = /(?:^|[\s,;|])\(?(\d{1,3})[.):][\s,–-]*$/;

/** Results in front of every code, as in "84 CSC148H1, LWD MAT137Y1". */
function leadingResults(source: string, rows: readonly CodeMatch[]): CourseResult[] | null {
  const results = matchesBefore(source, rows, LEADING_RESULT).flatMap((cell) =>
    isMark(cell) ? graded(toGrade(cell)) : (readStatus([cell.toUpperCase()]) ?? []),
  );
  // With one after the last code, each belongs to the code before it.
  const last = readResult(source.slice(rows.at(-1)?.end));

  return results.length === rows.length && last.grade === null && last.outcome === "passed"
    ? results
    : null;
}

/** The pattern of the list numbers in front of codes, which can look like marks. */
function listNumbering(source: string, rows: readonly CodeMatch[]): RegExp | null {
  const isSequence = (numbers: readonly number[]) =>
    numbers.every((number, index) => index === 0 || number === 1 || number === numbers[index - 1]! + 1);
  const items = matchesBefore(source, rows, ITEM_NUMBER);
  const numbers = items.filter((item) => item !== "").map(Number);

  // The first number can be left out of what was copied.
  if ((items[0] === "" ? numbers[0] === 2 : numbers.length > 1) && isSequence(numbers)) {
    return ITEM_NUMBER;
  }

  const plain = matchesBefore(source, rows, LEADING_RESULT);

  return /^[01]$/.test(plain[0] ?? "") && !plain.includes("") && isSequence(plain.map(Number))
    ? LEADING_RESULT
    : null;
}

/** What `pattern` captures in front of each code, or nothing. */
function matchesBefore(source: string, rows: readonly CodeMatch[], pattern: RegExp): string[] {
  return rows.map(
    ({ start }, index) => pattern.exec(source.slice(rows[index - 1]?.end ?? 0, start))?.[1] ?? "",
  );
}

/** `body` is the text between a course code and the next one. */
function readResult(body: string): CourseResult {
  // Section letters are written against the code: "CSC148H1F", "CSC148H1-F".
  const text = body.replace(/^-?[FSY](?![A-Z])/i, "");
  const weight = CREDIT_WEIGHT.exec(text);

  if (!weight) {
    return readLine(resultLine(text)) ?? graded(null);
  }

  const start = weight.index + weight[0].search(/\d/);
  const end = weight.index + weight[0].length;
  const before = text.slice(0, start);
  // "(1) Introduction to Forensic Science" is a title, not a mark of 1.
  const after = resultLine(text.slice(end)).replace(/^([^\w()]*)\(\d\)(?=\s+[A-Z]{2})/i, "$1");
  const cells = cellsOf(after);
  const [first = "", second = ""] = cells;
  const status = readStatus(cells);
  if (status) return status;

  const columns = columnsBefore(before);
  const early = readEarlyColumns(columns, letterIn([first, second]));
  const settled = early?.question === "fall-or-failed" ? null : early;

  // In a list of code, title, grade, credits, a lone number after those is the
  // class average.
  if (settled && NUMBER.test(first) && !LETTER_GRADE.test(second)) {
    return settled;
  }
  // In "F 0.0 0.50" the points of an F come first, and also look like credits.
  if (Number(text.slice(start, end)) === 0 && isGradePoints(first)) {
    return { grade: null, outcome: "failed" };
  }

  // Transcript rows run code, title, weight, mark, letter grade. The weight
  // anchors the mark, so numbers in titles and GPAs further on are ignored.
  return (
    readColumns(cells, columns, settled) ??
    readLine(after) ??
    early ??
    (before.includes("\t") ? null : readLine(firstLine(before))) ??
    graded(null)
  );
}

/** Splits the text between a code and its credits at whatever comes before the credits. */
function columnsBefore(before: string): string[] {
  const separator = /\t/.test(before)
    ? /[\t\n]/
    : /[,;|][\s"(]*$/.test(before)
      ? /[,;|]/
      : /\s[–—-]\s+$/.test(before)
        ? /\s[–—-]\s/
        : "\n";

  return before.split(separator).filter((column) => column.trim() !== "");
}

/**
 * Reads a grade written before the credits. It has columns to itself, since a
 * title cut short can end in a number or in "Cr". A word like NCR can't be one.
 * `letter` is the one after the credits.
 */
function readEarlyColumns(columns: readonly string[], letter?: string): CourseResult | null {
  const hasResultColumn = (column: string) => {
    const cells = cellsOf(column);

    return (
      (cells.every(isResultCell) && !cells.every((cell) => isGradePoints(cell, letter))) ||
      cells.some((cell) => cell in STATUS_OUTCOMES && !/^(?:FL|INC)$/.test(cell))
    );
  };

  return readLine(columns.map((column) => (hasResultColumn(column) ? column : "title")).join(" "));
}

/**
 * Reads the columns that follow a credit weight, on one line or one per line.
 * `early` is the result read from the columns before it, if any.
 */
function readColumns(
  cells: readonly string[],
  before: readonly string[],
  early: CourseResult | null,
): CourseResult | null {
  const [first = "", second = ""] = cells;
  if (first === "F") {
    return early?.outcome === "failed" ? early : { grade: null, outcome: "failed" };
  }

  const points = readGradePoints(cells, before, early);

  if (points) {
    return points;
  }
  if (NUMBER.test(first)) {
    return graded(toGrade(first));
  }
  if (/^(?:EXT|XTR|X)$/.test(first)) {
    return asExtra(graded(isMark(second) ? toGrade(second) : null));
  }
  if (/^[A-E][+-]?$/.test(first) && NUMBER.test(second)) {
    return graded(toGrade(second));
  }

  // Anything else, such as a title after the weight, isn't a result.
  return /^(?:P|PASS|AEG)$/.test(first) ? graded(null) : null;
}

/** Reads "0.50 B+ 3.3", "0.50 3.3 B+", "B+ 0.50 3.3" and "0.50 3.3", from the credits on. */
function readGradePoints(
  cells: readonly string[],
  before: readonly string[],
  early: CourseResult | null,
): CourseResult | null {
  const [first = "", second = "", third = ""] = cells;
  const isAfterLetter = LETTER_GRADE.test(first);
  const points = isAfterLetter ? second : first;
  // An F before the credits is left out, since it can be the term.
  const lettersBefore = before
    .map((column) => cellsOf(column).join(" "))
    .filter((cell) => /^[A-D][+-]?$/.test(cell));
  const letter = letterIn([first, second, ...lettersBefore]);

  // Nothing under 10 is the mark for a letter in front of it, whatever it counts.
  if (isAfterLetter ? !NUMBER.test(points) || isMark(points) : !isGradePoints(points, letter)) {
    return null;
  }

  const earned = Number(points) === 0 ? "F" : letter;
  const mark = [second, third].find((cell) => isMark(cell) && isLetterFor(toGrade(cell), earned));

  if (mark) {
    return graded(toGrade(mark));
  }

  return earned === "F" ? { grade: null, outcome: "failed" } : (early ?? graded(null));
}

/**
 * Whether a number is grade points, from 0.0 to 4.0, and not a very low mark.
 * Points are often written without the ".0", but then only the letter shows it.
 */
function isGradePoints(cell: string, letter = ""): boolean {
  const points = Number(cell);

  return cell.includes(".")
    ? points <= MAX_POINTS || (points < 10 && /^[A-D]/.test(letter))
    : /^\d$/.test(cell) && points === LETTER_POINTS[letter.charAt(0)];
}

/** Read delimited results as columns so the last word of a title (e.g.
 * "Physics of the Changing Environment A") can't turn a mark into points.
 * A comma inside a tab-delimited title isn't a column break. */
function resultColumns(line: string): string[] | null {
  const separator = /^[" ]*([\t,;|])/.exec(line)?.[1];
  if (!separator) return null;

  const results: string[] = [];
  for (const column of line.split(separator)) {
    const cells = cellsOf(column);
    if (cells.every(isResultCell)) {
      results.push(...cells);
    } else if (readStatus(cells)) {
      return null;
    }
  }
  // A letter alone can accompany a mark written in the title column.
  return results.some((cell) => NUMBER.test(cell)) || readStatus(results) ? results : null;
}

/** Reads a mark, a letter or a status beside a code that has no credit weight. */
function readLine(line: string): CourseResult | null {
  // The "2)" of a numbered list isn't a mark, but "(84)" is.
  const text = line.replace(/(?<!\d)\d{1,3}\)(?<!\([^()]*\))/g, " ");
  const columns = resultColumns(text);
  const cells = columns ?? cellsOf(text);
  const status = readStatus(cells);

  if (status) {
    return status;
  }

  // Grade points can follow a mark or its letter, as in "84 4" and "B+ 3.3".
  const isPoints = (cell: string, before = "") =>
    /^\d(?:\.\d+)?$/.test(cell) && (LETTER_GRADE.test(before) || isMark(before));

  let end = cells.length;
  while (end > 0 && (LETTER_GRADE.test(cells[end - 1]!) || isPoints(cells[end - 1]!, cells[end - 2]))) {
    end -= 1;
  }
  const first = LETTER_GRADE.test(cells[0] ?? "") ? cells[1] : cells[0];
  const last = cells[end - 1];
  const mark =
    cells.find((cell, index) => isMark(cell) && isLetterFor(toGrade(cell), cells[index + 1])) ??
    (isMark(first) ? first : undefined) ??
    /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s*%/.exec(line)?.[1] ??
    (isMark(last) ? last : undefined) ??
    // A single digit in a mark column, distinct from a number in the title.
    (columns && last && /^\d$/.test(last) && !isGradePoints(last, cells[end]) ? last : undefined) ??
    // A lone digit can be a mark too, except that "MAT137Y1 1" gives its credits.
    (cells.length === 1 && /^[02-9]$/.test(cells[0]!) ? cells[0] : undefined);

  if (mark !== undefined) {
    return graded(toGrade(mark));
  }

  return cells[0] === "F" || cells.includes("F", end)
    ? { grade: null, outcome: "passed", question: "fall-or-failed" }
    : null;
}

/** Two digits at least, so the "2" of a numbered list isn't a grade. */
function isMark(cell = ""): boolean {
  return /^\d{2}/.test(cell) && NUMBER.test(cell) && toGrade(cell) !== null;
}

/** Keep consecutive result cells together even when copying the table puts
 * each cell on its own line. Stop before a legend or session summary. */
function resultLine(body: string): string {
  const [first = "", ...lines] = body.split(/[\r\n]+/);
  const columns = [first];
  let canSkipTitle = !first.trim();
  for (const line of lines) {
    const cells = cellsOf(line);
    if (!cells.length) continue;
    if (cells.length === 1 && isResultCell(cells[0]!)) {
      columns.push(line);
    } else if (!canSkipTitle) {
      break;
    }
    canSkipTitle = false;
  }
  return columns.join("\t");
}

function isResultCell(cell: string): boolean {
  return NUMBER.test(cell) || LETTER_GRADE.test(cell) || readStatus([cell]) !== null;
}

function readStatus(cells: readonly string[]): CourseResult | null {
  const status = cells.find((cell) => cell in STATUS_OUTCOMES);

  if (status) {
    return { grade: null, outcome: STATUS_OUTCOMES[status]! };
  }

  return cells.some((cell) => cell === "CR" || cell === "CR/NCR")
    ? { grade: null, outcome: "passed", question: "credit-only" }
    : null;
}

function cellsOf(text: string): string[] {
  return text
    .toUpperCase()
    // "41/100" and "41/F" hold a mark, but "10/2025" and "CR/NCR" don't.
    .replace(/(?<=[\d%])\/(?:100\b|(?=[A-Z]))|(?<=[A-Z+-])\/(?=\d)/g, " ")
    .split(/[\s,;:|="()[\]]+/)
    .map((cell) => cell.replace(/^[–—/-]+|[./]+$|(?<=\d)[–—-]+$/g, ""))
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

  return letter[0] === letterFor(mark);
}

function letterFor(mark: number): string {
  return mark >= 80 ? "A" : mark >= 70 ? "B" : mark >= 60 ? "C" : mark >= 50 ? "D" : "F";
}

/** The first letter grade among some cells, or else the one that a mark there earns. */
function letterIn(cells: readonly string[]): string | undefined {
  const mark = cells.find(isMark);

  return (
    cells.find((cell) => LETTER_GRADE.test(cell)) ?? (mark && letterFor(toGrade(mark) ?? 0))
  );
}

function isBetterAttempt(next: ParsedCourse, previous: ParsedCourse): boolean {
  const difference = OUTCOME_RANK[next.outcome] - OUTCOME_RANK[previous.outcome];

  if (difference !== 0) {
    return difference > 0;
  }

  if (Boolean(next.question) !== Boolean(previous.question)) {
    const plain = next.question ? previous : next;

    // The one that counts for everything, unless it's only a code and says less.
    return (plain.grade !== null) === (plain === next);
  }

  return (next.grade ?? -1) > (previous.grade ?? -1);
}
