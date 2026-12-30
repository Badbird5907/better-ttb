import { PASS_MARK } from "@/lib/passed-courses";
import { blankTitleCodes } from "@/lib/title-codes";

import { blankLabels } from "./blank-labels";

export type CourseOutcome = "passed" | "failed" | "dropped" | "in-progress";

/**
 * Something only the student can settle, so the course isn't ticked for them.
 * - `credit-only`: a CR counts for credits and breadth, but UTM and UTSC don't
 *   count it toward a program and Arts & Science normally doesn't.
 * - `extra`: an EXT can count toward a program, but in every faculty not toward
 *   the credits for a degree.
 * - `unclear`: the row has competing results or no clear owner.
 * - `fall-or-failed`: an F with no mark can be the term or the grade.
 */
export type ImportQuestion = "credit-only" | "extra" | "fall-or-failed" | "unclear";

interface CourseResult {
  grade: number | null;
  outcome: CourseOutcome;
  question?: ImportQuestion;
  rowText?: string;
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
  /** `grade` fills in a missing grade or offers a passed retake for review. */
  kind: "new" | "grade" | "added";
  previousGrade?: number;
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
  INCOMPLETE: "in-progress",
  "IN-PROGRESS": "in-progress",
  PENDING: "in-progress",
  WITHDRAWN: "dropped",
  DROPPED: "dropped",
  FAILED: "failed",
  FAIL: "failed",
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
  const normalized = text.replace(/\r\n?/g, "\n").replace(/[\u00a0\u202f]/g, " ");
  const titles = withoutCatalogTitles(normalized, knownCodes);
  // Year ranges cut short in history titles, before the year itself is blanked.
  const dated = titles.replace(/\b(?:1\d{3}-|\d{2}th *-) +\d{1,2}\b/gi, (range) =>
    " ".repeat(range.length),
  );
  const source = blankLabels(blankTitleCodes(dated));

  const rows = findCodes(source, knownCodes, faculty).filter(
    (row, index, all) => !isInTitle(row, all[index - 1], source, knownCodes),
  );
  const results = readResults(source, normalized, rows, faculty, knownCodes);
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

/** Never replace a saved grade by default. */
export function planImport(
  courses: readonly ParsedCourse[],
  completed: Readonly<Record<string, number | null>>,
): ImportEntry[] {
  return courses.map((course) => {
    const passed = course.outcome === "passed" && !course.question;

    if (!(course.code in completed)) {
      return { ...course, kind: "new", selectedByDefault: passed };
    }

    const previousGrade = completed[course.code];
    if (
      passed && course.grade !== null && course.grade >= PASS_MARK &&
      previousGrade != null && previousGrade < PASS_MARK
    ) {
      return { ...course, kind: "grade", previousGrade, selectedByDefault: false };
    }
    const fillsGrade = passed && course.grade !== null && previousGrade === null;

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
    const code = match[0].replace(/[ -]/g, "").toUpperCase();
    const title = knownCodes.get(code);
    if (typeof title !== "string" || !title || title === code) continue;

    const end = match.index + match[0].length;
    // Count line wraps inside the exact catalogue title as spaces before
    // considering a truncated title. A former code can start the next line.
    const rest = text.slice(end);
    const first = /^[ \t,;|"\n]*[^\n]*/.exec(rest)![0];
    const joined = rest.slice(0, first.length + title.length + 1).replaceAll("\n", " ");
    let start = joined.indexOf(title);
    if (start >= first.length) start = -1;
    const line = start >= 0 ? joined : first;
    let length = title.length;
    if (start < 0 || /\w/.test(line[start - 1] ?? "") || /\w/.test(line[start + length] ?? "")) {
      start = line.search(/[^ \t\n,;|"–—-]/);
      if (start < 0) continue;
      length = 0;
      while (length < title.length && title[length] === line[start + length]) length++;
      const prefix = line.slice(start, start + length).trimEnd();
      if (!prefix.includes(" ") || /\w/.test(line[start + prefix.length] ?? "")) continue;
      length = prefix.length;
    }
    // Keep offsets so we can show the student the original row.
    parts.push(text.slice(copied, end + start), "~".padEnd(length));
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

  const column = source.slice(previous.end, start - 1).trimEnd().split(/[\t\r\n,;|]/).at(-1)!.trim();
  if (!column) return false;

  // The catalog can confirm a title cut off partway through the annotation.
  const title = String((previous.code && knownCodes.get(previous.code)) ?? "").toUpperCase();
  const annotation = title.indexOf(`(${text} TRANSFER)`);
  const after = source.slice(end);
  const closed = /^[^()\t\r\n,;|]*\)/.test(after);
  const transfer = /^[ \n]+transfer\)/i.test(after);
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
    !cellsOf(column).some((cell) => NUMBER.test(cell) || isStatus(cell))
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

/** An item of a numbered list. It can follow a title or several courses. */
const ITEM_NUMBER = /(?:^|[\s,;|])\(?(\d{1,3})[.):][\s,–-]*$/;

/** Numbered lists can start at item two if the first number wasn't copied. */
function listNumbering(gaps: string[]): boolean {
  const numbers = gaps.flatMap((gap) => {
    const match = ITEM_NUMBER.exec(gap);
    return match ? [Number(match[1])] : [];
  });
  return (
    (ITEM_NUMBER.test(gaps[0]!) ? numbers.length > 1 : numbers[0] === 2) &&
    numbers.every((n, i) => i === 0 || n === 1 || n === numbers[i - 1]! + 1)
  );
}

const UNCLEAR: CourseResult = { grade: null, outcome: "passed", question: "unclear" };
const EXTRA = /^(?:EXT|XTR|X)$/;
const CR = /^CR(?:\/NCR)?$/;
const PASS = /^(?:PASS|PASSED|P|AEG)$/;

function isStatus(cell: string): boolean {
  return cell in STATUS_OUTCOMES || CR.test(cell) || PASS.test(cell) || EXTRA.test(cell);
}

function isResult(cell: string): boolean {
  return NUMBER.test(cell) || LETTER_GRADE.test(cell) || isStatus(cell);
}

function tableHeader(prefix: string) {
  const line = prefix
    .split("\n")
    .reverse()
    .find(
      (line) =>
        /\b(?:course|code)\b/i.test(line) && /\b(?:mrk|mark|grade|grd|status|avg|average)\b/i.test(line),
    );
  if (!line) return;
  const separator = line.match(/[\t,;|]/)?.[0];
  const labels = line
    .toLowerCase()
    .replaceAll('"', "")
    .split(separator ?? / +/)
    .map((s) => s.trim());
  const code = labels.findIndex((s) => /^(?:course(?: code)?|code)$/.test(s));
  if (code >= 0) return { labels, code, separator };
}

/** A newline can also separate cells. In a table count back from each code
 * by the same number of fields, even when its result is on the line above. */
function readResults(
  source: string,
  original: string,
  rows: readonly CodeMatch[],
  faculty: string,
  knownCodes: KnownCodes,
): CourseResult[] {
  if (!rows.length) return [];
  const header = tableHeader(original.slice(0, rows[0]!.start));
  const gaps = rows.map(({ start }, i) => source.slice(rows[i - 1]?.end ?? 0, start));
  const first = gaps[0]!;
  const numbered = !header && listNumbering(gaps);
  const separator = header?.separator ?? first.match(/([,;|]) *"?$/)?.[1] ?? "\t";
  const split = new RegExp("[" + separator + "\\n]");
  const leading = !header && !numbered && cellsOf(first).some(isResult);
  const leadingColumns =
    header?.code ?? (first.includes("\t") || leading ? first.split(split).length - 1 : 0);
  const unclear = new Set<number>();
  const starts = rows.map(({ start }, i) => {
    const gap = gaps[i]!;
    const item = numbered && ITEM_NUMBER.exec(gap);
    if (item) return start - item[0].length;
    if (leadingColumns && (!header || header.separator)) {
      const prefix = gap.split(split).slice(-leadingColumns - 1);
      const boundary = start - prefix.join(separator).length;
      if (i && source[boundary - 1] !== "\n") {
        // Leading columns would have to be taken from the previous line.
        unclear.add(i - 1);
        unclear.add(i);
        return start - gap.length + gap.lastIndexOf("\n") + 1;
      }
      return boundary;
    }
    // A list of "41% CSC207H1, 84% STA130H1" has no table headings.
    const prefix = gap.slice(
      Math.max(gap.lastIndexOf("\n"), gap.lastIndexOf(","), gap.lastIndexOf(";")) + 1,
    );
    if (
      leading ||
      (!header && /[ ,;]$/.test(gap) && /[,;]/.test(gap) && cellsOf(prefix).some(isResult))
    ) {
      return start - prefix.length;
    }
    return i && !gap.includes("\n") ? start : start - gap.length + gap.lastIndexOf("\n") + 1;
  });

  const bodies = rows.map(({ start, end }, i) => {
    const prefix = source.slice(starts[i], start);
    const before = numbered ? prefix.replace(ITEM_NUMBER, "") : prefix;
    const raw = original.slice(end, starts[i + 1]);
    const section = /^\s*F\s+(?:LEC|TUT|PRA)\d/i.test(raw);
    const after = source
      .slice(end, starts[i + 1])
      .split(
        /\n\s*(?:legend\b|(?:sessional|cumulative)\s+gpa\b|(?:INC|EXT|IPR|NCR|CR) +[-–—] +)/i,
        1,
      )[0]!
      .replace(section ? /^\s*F/i : /^-?[FSY](?![A-Z])/i, "");
    // A bare 1 beside a full-credit code could be its weight or a mark.
    if (/Y\d$/.test(rows[i]!.text) && /^ +1 *,? *$/.test(after)) unclear.add(i);
    return { before, after };
  });
  const listsTerms = bodies.some(({ after }) => /^[ \t,-]+[SY](?![\w-])/i.test(after));
  const results = bodies.map(({ before, after }, i) =>
    unclear.has(i) ? UNCLEAR : readRow(before, after, header, knownCodes.get(rows[i]!.code ?? "")),
  );

  // A loose result between a complete row and a bare code can be the
  // end of the first row or the beginning of the second. Show it on both.
  if (!header) {
    for (let i = 1; i < rows.length; i++) {
      const previous = bodies[i - 1]!.after;
      const end = previous.trimEnd();
      const last = end.includes("\n") ? end.lastIndexOf("\n") : end.search(/\s+\S+$/);
      if (last < 0 || hasResult(results[i]!) || !cellsOf(previous.slice(last)).some(isResult)) continue;
      const prior = readRow("", previous.slice(0, last), undefined);
      if (!hasResult(prior) || results[i - 1]?.grade !== null) continue;
      starts[i] = rows[i - 1]!.end + last;
      results[i - 1] = { ...UNCLEAR, rowText: original.slice(starts[i - 1], rows[i]!.start).trim() };
      results[i] = UNCLEAR;
    }
  }

  return results.map((result, i) => {
    if (result.question === "unclear" && !result.rowText) {
      return { ...result, rowText: original.slice(starts[i], starts[i + 1]).trim() };
    }
    // Engineering uses CR where the requirement itself is graded that way.
    if (result.question === "credit-only" && faculty === "APSC") return graded(null);
    if (result.question === "fall-or-failed" && listsTerms) return graded(null);
    return result;
  });
}

/** Use a heading only with its own column. A shifted or unrecognized result
 * must not turn into a title, a term or an average. */
function readRow(
  before: string,
  after: string,
  header: ReturnType<typeof tableHeader>,
  title?: unknown,
): CourseResult {
  let text = before + " " + after;
  let declaredGrade = false;
  let gradePoints: number | undefined;
  if (header) {
    const { separator, labels, code } = header;
    const row = (before + "#" + after).replaceAll('"', "").replace(/^\n|\n$/g, "");
    const delimited = separator && (row.includes(separator) || row.includes("\n"));
    const fields = delimited ? row.split(new RegExp("[" + separator + "\\n]")) : row.trim().split(/\s+/);
    if (fields.length !== labels.length || fields[code]?.trim() !== "#") {
      // Fixed-width ACORN rows can lose empty cells between spaces.
      if (delimited || labels.join(" ") !== "course title wgt mrk grd crsavg") return UNCLEAR;
    } else {
      const results: string[] = [];
      for (const [i, field] of fields.entries()) {
        const label = labels[i]!;
        const value = field.trim().toUpperCase();
        if (!value || i === code) continue;
        if (label === "title" && typeof title === "string" && title.toUpperCase() === value) continue;
        if (/^(?:term|session|semester)$/.test(label) && /^[FSY]$/.test(value)) continue;
        if (/^(?:credits?|wgt|weight)$/.test(label) && /^[01](?:\.\d+)?$/.test(value)) continue;
        if (/(?:avg|average)/.test(label)) {
          if (NUMBER.test(value) || LETTER_GRADE.test(value)) continue;
          return UNCLEAR;
        }
        // An explicit points column can contain 0.00 and 1.00, which
        // would otherwise look just like the weight of a course.
        if (/^grade points?$/.test(label)) {
          if (gradePoints !== undefined || !/^\d(?:\.\d+)?$/.test(value) || Number(value) > MAX_POINTS) return UNCLEAR;
          gradePoints = Number(value);
          continue;
        }
        const grade = /^(?:final )?(?:grade|grd)$/.test(label);
        const mark = /^(?:final )?(?:mark|mrk)$/.test(label);
        if ((grade || mark || label === "status") && !cellsOf(value).every(isResult)) {
          return UNCLEAR;
        }
        if (grade) declaredGrade = true;
        results.push(
          (mark || grade) && NUMBER.test(value)
            ? value.replace(/%?$/, "%")
            : value,
        );
      }
      text = results.join("\t");
    }
  }
  const cells = resultCells(text, title);
  if (header && !cells.length && gradePoints === undefined) return UNCLEAR;
  const result = interpret(
    cells.filter((cell) => !EXTRA.test(cell)),
    declaredGrade,
    gradePoints,
  );
  return cells.some((cell) => EXTRA.test(cell)) && !result.question && result.outcome === "passed"
    ? { ...result, question: "extra" }
    : result;
}

/** A title and a result can share a cell. Read both ends, including results
 * wrapped across lines, and keep every number or status that could be a grade. */
function resultCells(text: string, title?: unknown): string[] {
  const clean = text
    .replace(/\bin\s+progress\b/gi, "IN-PROGRESS")
    .replace(/\b(?:not\s+passed|did\s+not\s+pass|no\s+credit)\b/gi, "NCR")
    .replace(/([a-z]{3,}), +Cr +(?=0\.\d)/g, "$1 ")
    .replace(/ +[-–—] +/g, "\t")
    .replace(
      /\b(?:class |course )?(?:average|avg)\s*[:=]?\s*(?:\d+(?:\.\d+)?%?|[A-F][+-]?)(?=$|[\s,;|])/gi,
      " ",
    )
    .replace(/\b(?:mark|mrk)\s*[:=]?\s*(\d+(?:\.\d+)?)%?/gi, "$1%")
    .replace(/^\s*([01]\.\d+\s+)?\(\d\)(?= +[A-Z]{2})/i, "$1");
  const columns = clean.split(clean.includes("\t") ? /[\t\n]/ : /[\n,;|]/);
  // With the term before a title and the mark after credits, F is Fall.
  // Require title words here. A grade or status in that spot isn't a title.
  const nonempty = columns.filter((column) => column.trim());
  const [term, name, weight, mark] = nonempty;
  if (term?.trim() === "F" && name && /[a-z]{3}|~/i.test(name) && !cellsOf(name).some(isResult)
      && CREDIT_WEIGHT.test(weight ?? "") && NUMBER.test(mark?.trim() ?? "")) {
    nonempty.shift();
  }
  const weightColumn = nonempty.findIndex((column) => CREDIT_WEIGHT.test(column));
  return nonempty.flatMap((column, index) => {
    // The title can be on another line or even before the code.
    if (column.trim() === title) return [];
    const cells = cellsOf(column);
    return cells.filter((cell, i) => {
      if (isStatus(cell)) return true;
      if (cell === "S" || cell === "Y") return false;
      if (LETTER_GRADE.test(cell)) {
        return cell === "F" || !i || NUMBER.test(cells[i - 1]!) || /[+-]/.test(cell);
      }
      if (!NUMBER.test(cell)) {
        // Keep malformed or joined results. They cannot be silently skipped.
        if (/^\d[A-D]$/.test(cell) && CREDIT_WEIGHT.test(column) && cells.length > 2) return false;
        if (weightColumn >= 0 && index > weightColumn && /^[A-Z]{1,4}$/.test(column.trim())) return true;
        return /%$|^\?+$|^\d{1,2}[/–-]\d{1,2}$|^\d{1,3}%?[-/]?[A-F][+-]?$/.test(cell);
      }
      if (toGrade(cell) === null && cells.some((word) => /^[A-Z]{2,}$/.test(word))) return false;
      // A number inside a phrase ("Polish Culture in 10 Images") or a
      // part number at the end of a title ("Acting 2") isn't a mark.
      if (i && /^[A-Z]{2,}$/.test(cells[i - 1]!) && !isStatus(cells[i - 1]!)) {
        if (
          /^\d$/.test(cell) &&
          !/^(?:GRADE|MARK|FINAL)$/.test(cells[i - 1]!) &&
          (CREDIT_WEIGHT.test(column) || /[,"]/.test(column))
        ) return false;
        if (/^[A-Z]{2,}$/.test(cells[i + 1] ?? "") && !isStatus(cells[i + 1]!)) return false;
      }
      return true;
    });
  });
}

/** Reduce the row to one student result. Only a recognized weight, points
 * or an average can account for another number. Never choose between marks. */
function interpret(cells: string[], declaredGrade: boolean, gradePoints?: number): CourseResult {
  if (cells.some((cell) => !isResult(cell))) return UNCLEAR;
  const status = cells.find((cell) => cell in STATUS_OUTCOMES);
  if (status) {
    const outcome = STATUS_OUTCOMES[status]!;
    const conflict = cells.some(
      (cell) => PASS.test(cell) || (cell in STATUS_OUTCOMES && STATUS_OUTCOMES[cell] !== outcome),
    );
    if (conflict) return UNCLEAR;
    return { grade: null, outcome };
  }
  const credit = cells.some((cell) => CR.test(cell));
  const weight = cells.findIndex((cell) => /^(?:0\.\d{2}|0\.[1-9]|1\.00?)$/.test(cell));
  const values = cells.filter((_, i) => i !== weight);
  const letters = values.filter((cell) => LETTER_GRADE.test(cell));
  const numbers = values.filter((cell) => NUMBER.test(cell));
  const [letter = "", average] = letters;

  // Grade, letter, weight, numeric average. The pair identifies the student's
  // result only in this order. Two arbitrary numbers aren't interchangeable.
  const [first = "", second = ""] = cells;
  if (
    cells.length === weight + 2 &&
    NUMBER.test(cells.at(-1)!) &&
    ((weight === 1 && CR.test(first)) ||
      (weight === 2 &&
        NUMBER.test(first) &&
        LETTER_GRADE.test(second) &&
        second[0] === letterFor(toGrade(first) ?? -1)))
  ) {
    // A failing number in that position could itself be the mark.
    if ((toGrade(cells.at(-1)!) ?? 0) < PASS_MARK) return UNCLEAR;
    numbers.pop();
  }
  if (credit) {
    if (numbers.length || letter === "F" || average || gradePoints === 0) return UNCLEAR;
    return { grade: null, outcome: "passed", question: "credit-only" };
  }

  // A spreadsheet may display 4.0 as 4. A bare digit needs a matching
  // grade to establish points. A labeled mark always retains its percent sign.
  const high = numbers.find((n) => Number(n) >= 10);
  const expectedPoints = LETTER_POINTS[letter[0] ?? (high && letterFor(Number(high))) ?? ""];
  const points = numbers.find(
    (n) =>
      (/^\d\.\d+$/.test(n) && Number(n) <= MAX_POINTS) ||
      (/^\d$/.test(n) && Number(n) === expectedPoints),
  );
  if (points) numbers.splice(numbers.indexOf(points), 1);
  const zeroPoints = gradePoints === 0 || Number(points) === 0;
  if (numbers.length > 1 || letters.length > 2) return UNCLEAR;
  const passed = cells.some((cell) => PASS.test(cell));
  const mark = numbers[0];
  if (mark) {
    const grade = toGrade(mark);
    if (grade === null) return UNCLEAR;
    if (grade < PASS_MARK && (passed || (declaredGrade && letter && letter !== "F"))) return UNCLEAR;
    const mismatch = letter && letter[0] !== letterFor(grade);
    if (grade >= PASS_MARK && (mismatch || average === "F" || zeroPoints)) return UNCLEAR;
    return graded(grade);
  }
  if (letter === "F" || zeroPoints) {
    if (passed) return UNCLEAR;
    return declaredGrade || zeroPoints || (weight >= 0 && cells.indexOf("F") > weight)
      ? { grade: null, outcome: "failed" }
      : { grade: null, outcome: "passed", question: "fall-or-failed" };
  }
  return average ? UNCLEAR : graded(null);
}

function cellsOf(text: string): string[] {
  return text
    .toUpperCase()
    .replace(/\bIN\s+PROGRESS\b/g, "IN-PROGRESS")
    // "41/100" and "41/F" hold a mark, but "10/2025" and "CR/NCR" don't.
    .replace(/(?<=[\d%])\/(?:100\b|(?=[A-Z]))|(?<=[A-Z+-])\/(?=\d)/g, " ")
    .split(/[\s,;:|="()[\]]+/)
    .map((cell) => cell.replace(/^[–—/-]+|[./]+$|(?<=\d)[–—-]+$/g, ""))
    .filter((cell) => cell !== "");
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

function letterFor(mark: number): string {
  return mark >= 80 ? "A" : mark >= 70 ? "B" : mark >= 60 ? "C" : mark >= 50 ? "D" : "F";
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
