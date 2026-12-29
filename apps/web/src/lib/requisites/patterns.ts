import { CODE, CODE_LIST } from "./codes";
import { matchCredits } from "./credits";

/**
 * Wording that both the statement splitter and the tokenizer need to agree on:
 * what a course code looks like, and what counts as the start of a readable rule.
 */

// Graduate alternatives sometimes have no campus digit. Keep the exact spelling.
export const REQUIREMENT_CODE = `(?:${CODE}|[A-Z]{3,4}\\d{4}[HY]\\d?\\b)`;
export const COURSE_START = new RegExp(`^${REQUIREMENT_CODE}`);
export const COURSE_OR_GROUP = new RegExp(`^(?:${REQUIREMENT_CODE}|[([])`);
export const QUANTIFIER = /^(?:at least )?(one|two|three|four|1|2|3|4)\s+of\b(?:\s+either\b)?(?!\s+(?:which|these|those)\b)(?:\s+the\s+following(?:\s+(?:[\w-]+\s+)?courses?)?(?:\s+(?:is|are)\s+required)?\s*:?)?/i;

/** "any of the following:" introduces a list of alternatives. */
export const ANY_OF_MARKER = /^(?:from\s+)?any(?:\s+one)?\s+of(?:\s+the\s+following(?:\s+[\w-]+\s+courses)?)?\s*:?/i;

/** Lead-ins that add nothing to the rule after them. */
const LEAD_IN = new RegExp(
  "^(?:(?:(?:(?:(?:\\w+\\s+\\d00-level\\s+courses\\s+are\\s+)?open\\s+to\\s+)?students\\s+(?:must|who)\\s+|must\\s+)?have\\s+)?" +
    "(?:the\\s+)?(?:(?:successful(?:ly)?|satisfactory)\\s+)?" +
    "(?:completion\\s+of|completed|taken|obtained\\s+standing\\s+in)" +
    "|(?:a|one)\\s+course\\s+in\\s+\\w+\\s+from|the\\s+combination\\s+of|including|which\\s+(?:must\\s+)?includes?|in(?=\\s+any\\s+\\d))\\s+",
  "i",
);

const OR_HIGHER = "(?:\\s+or\\s+(?:higher|better|more|greater|above))?";

// A grade written before what it applies to: "60% or higher in", "minimum of
// 77% in", "A final grade of 75% or higher in each of", "85% in".
const GRADE_PREFIX = new RegExp(
  "^(?:and\\s+)?(?:with\\s+)?(?:an?\\s+)?(?:(?:final|minimum|min\\.|at\\s+least)\\s+)*" +
    "(?:(?:grade|mark)\\s+)?(?:of\\s+)?(?:at\\s+least\\s+)?" +
    `(\\d{1,3})\\s*%${OR_HIGHER}(\\s+is\\s+required)?\\s+in\\s+` +
    "(?:(each\\s+of|both|all\\s+of|required\\s+courses:)\\s+)?",
  "i",
);

/** A grade that covers what follows it. `wholeList` also crosses commas. */
export interface GradePrefix {
  minGrade: number;
  length: number;
  wholeList: boolean;
}

/** Matches a grade prefix only when a course or bracketed group follows it. */
export function matchGradePrefix(rest: string): GradePrefix | null {
  const match = rest.match(GRADE_PREFIX);

  if (!match || !COURSE_OR_GROUP.test(rest.slice(match[0].length))) {
    return null;
  }

  return {
    minGrade: Number.parseInt(match[1]!, 10),
    length: match[0].length,
    wholeList: match[2] !== undefined || match[3] !== undefined,
  };
}

// "(75%)", "(70% or higher)", "(63% minimum)", "(with a minimum mark of at least 85%)"
const GRADE_IN_BRACKETS = new RegExp(
  "^\\s*\\(\\s*(?:with\\s+)?(?:an?\\s+)?(?:minimum\\s+)?(?:(?:grade|mark)\\s+)?(?:of\\s+)?" +
    `(?:at\\s+least\\s+)?(\\d{1,3})\\s*%${OR_HIGHER}(?:\\s+(?:minimum|grade|mark))?\\s*\\)`,
  "i",
);
// "with a minimum grade of 63%", "with a minimum mark of 77", "with a grade of
// 70% or higher", "with a minimum grade of 68% in each course"
const GRADE_AFTER = new RegExp(
  "^\\s*,?\\s*with\\s+(?:an?\\s+)?(?:minimum\\s+(?:(?:grade|mark)\\s+)?|(?:grade|mark)\\s+)of\\s+" +
    `(?:at\\s+least\\s+)?(\\d{2,3})\\s*%?${OR_HIGHER}(\\s+in\\s+(?:each|both)(?:\\s+courses?)?)?(?=\\s*(?:$|[.,;/)\\]]|or\\b|and\\b))`,
  "i",
);

/** How much of what comes before a trailing grade it covers. */
export interface GradeSuffix {
  minGrade: number;
  length: number;
  covers: "item" | "alternatives" | "list";
}

export function matchGradeSuffix(rest: string): GradeSuffix | null {
  const inBrackets = rest.match(GRADE_IN_BRACKETS);
  if (inBrackets) {
    return {
      minGrade: Number.parseInt(inBrackets[1]!, 10),
      length: inBrackets[0].length,
      covers: "item",
    };
  }

  const after = rest.match(GRADE_AFTER);
  if (!after) return null;
  return {
    minGrade: Number.parseInt(after[1]!, 10),
    length: after[0].length,
    covers: after[2] === undefined ? "alternatives" : "list",
  };
}

/** True where a course, bracket, credit total, count, list or grade starts. */
export function startsRequirement(text: string): boolean {
  return (
    COURSE_OR_GROUP.test(text) ||
    matchCredits(text) !== null ||
    QUANTIFIER.test(text) ||
    ANY_OF_MARKER.test(text) ||
    matchGradePrefix(text) !== null
  );
}

/** Length of a leading "Completion of" and the like when a readable rule follows it. */
export function leadInLength(text: string): number {
  const have = text.match(/^have\s+/i);
  if (have && matchCredits(text.slice(have[0].length))) return have[0].length;
  const match = text.match(LEAD_IN);
  return match && startsRequirement(text.slice(match[0].length)) ? match[0].length : 0;
}

/** Like `startsRequirement`, but also allows a lead-in such as "Completion of". */
export function startsRule(text: string): boolean {
  return startsRequirement(text) || leadInLength(text) > 0;
}

/**
 * What is named without being asked for: "excluding HIS262H1", a range such as
 * "FREB01H3-FREB84H3", "placement in FSL102H1", where the course is where a
 * test would put you, "the same instructor as BIOD98Y3", or a GPA "over the
 * last 5.0 credits".
 */
const NOT_ASKED_FOR =
  "\\b(?:except(?:\\s+for)?|excluding|other\\s+than|placement\\s+in(?:to)?|same\\s+\\w+\\s+as):?\\s+" +
  `(?:${CODE_LIST}|[([]\\s*${CODE_LIST}\\s*[)\\]])|${CODE}\\s?[-\u2013]\\s?${CODE}` +
  "|\\blast\\s+\\d+(?:\\.\\d+)?\\s+credits?\\b(?:\\s+equivalents?)?";
const STARTS_NOT_ASKED_FOR = new RegExp(`^(?:,\\s*)?(?:${NOT_ASKED_FOR})`, "i");

/** Length of a leading "excluding A, B", or 0. */
export function notAskedForLength(text: string): number {
  return text.match(STARTS_NOT_ASKED_FOR)?.[0].length ?? 0;
}

export function withoutUnaskedCourses(text: string): string {
  return text.replace(new RegExp(NOT_ASKED_FOR, "gi"), "");
}

/** Permission instead of, or on top of, the listed courses. */
export const PERMISSION =
  /^(?:(?:by|with|the|an?|written|prior)\s+)*(?:permission|approval|consent|(?:instructor|department(?:al)?)(?:['\u2019]?s)?\s+(?:permission|approval|consent))\b/i;

/** Something other than the listed courses that the department may accept. */
export const EQUIVALENT = /^(?:an?\s+|its\s+|the\s+)?equivalent/i;
/** A plural covers every course listed before it, not only the last one. */
export const EVERY_EQUIVALENT = /^equivalents\b|^equivalent\s+.*(?:courses|readings)\b/i;

// Marks prose that must stay in one piece, even when it names courses.
const PROSE_START = "\u0002";
const PROSE_END = "\u0003";
export const PROTECTED_PROSE = new RegExp(`^${PROSE_START}([^${PROSE_END}]*)${PROSE_END}`);

export function protectProse(prose: string): string {
  return `${PROSE_START}${prose}${PROSE_END}`;
}
