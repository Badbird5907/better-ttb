import { courseCreditWeight } from "@better-ttb/shared";

import { CREDIT_HEAD } from "./credits";
import {
  ANY_OF_MARKER,
  CODE,
  leadInLength,
  COURSE_OR_GROUP,
  COURSE_START,
  EQUIVALENT,
  EVERY_EQUIVALENT,
  matchGradePrefix,
  matchGradeSuffix,
  notAskedForLength,
  PERMISSION,
  PROTECTED_PROSE,
  QUANTIFIER,
  startsRequirement,
  startsRule,
  type GradeSuffix,
} from "./patterns";

/** Splits one rule into courses, credit totals, joins and leftover prose. */

export type Token =
  | { kind: "course"; code: string; minGrade?: number }
  | { kind: "credits"; raw: string }
  | { kind: "creditList"; n: number; codes: string[]; minGrade?: number }
  | { kind: "text"; text: string }
  | { kind: "minGrade"; minGrade: number; wholeList: boolean }
  | { kind: "op"; value: ";" | "," | "/" }
  | { kind: "and" }
  // `any` marks "and/or", where each option is clearly enough.
  | { kind: "or"; any?: boolean }
  // A closing "or permission of the instructor". It stands in for everything
  // before it in the brackets ("group") or in the comma list ("list").
  | { kind: "waiver"; text: string; covers: "group" | "list" }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "nOf"; n: number }
  | { kind: "anyOf" };

const QUANTIFIER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  "1": 1,
  "2": 2,
  "3": 3,
  "4": 4,
};

const JOIN = /^(and\/or|and|or|plus|[+&])\s+/i;
// "MIE231H1/MIE236H1, or" is cut off in the calendar.
const CUT_OFF_OR = /^or\W*$/i;
// What can follow "or" after a credit total without belonging to its subjects.
const NOT_A_SUBJECT =
  /^(?:(?:by|with|the|an?)\s+)*(?:permission|approval|consent|equivalent|enrol|placement|instructor|admission)/i;
// "or equivalent and permission of the instructor" has a second condition.
const SEPARATE_CONDITION =
  /^(?:(?:an?|the|successful|last)\s+)*(?:permission|approval|consent|[ac]?gpa|minimum|enrol|application|admission)/i;

const PROGRAM_CODE = /^(?:(?:and|or)\s+)?[A-Z]{5}\d{4}/;
const NAMED_LIST = new RegExp(`^\\s+from:?\\s+(?:the following:?\\s+)?${CODE}`);

export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    const rest = input.slice(i);

    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === "(" || ch === "[") {
      tokens.push({ kind: "lparen" });
      i += 1;
    } else if (ch === ")" || ch === "]") {
      tokens.push({ kind: "rparen" });
      i += 1 + consumeGradeSuffix(input.slice(i + 1), tokens);
    } else if (ch === "/" || ch === "," || ch === ";") {
      tokens.push({ kind: "op", value: ch });
      i += 1;
    } else {
      i += consumeItem(rest, tokens);
    }
  }

  return applyGradePrefixes(tokens);
}

/** Consumes one course, credit total, join or stretch of prose. */
function consumeItem(rest: string, tokens: Token[]): number {
  const prose = rest.match(PROTECTED_PROSE);
  if (prose) {
    tokens.push({ kind: "text", text: prose[1]! });
    return prose[0].length;
  }

  const gradePrefix = matchGradePrefix(rest);
  if (gradePrefix) {
    const { minGrade, wholeList, length } = gradePrefix;
    tokens.push({ kind: "minGrade", minGrade, wholeList });
    return length;
  }

  if (CUT_OFF_OR.test(rest) && tokens.length > 0) {
    if (tokens.at(-1)!.kind === "op") tokens.pop();
    tokens.push({ kind: "waiver", text: "Another option that is missing from the calendar", covers: "group" });
    return rest.length;
  }

  const joined = consumeJoin(rest, tokens);
  if (joined) return joined;

  const course = rest.match(COURSE_START);
  if (course) {
    tokens.push({ kind: "course", code: course[0] });
    return course[0].length + consumeGradeSuffix(rest.slice(course[0].length), tokens);
  }

  if (CREDIT_HEAD.test(rest)) return consumeCredits(rest, tokens);

  const anyOf = rest.match(ANY_OF_MARKER);
  if (anyOf) {
    tokens.push({ kind: "anyOf" });
    return anyOf[0].length;
  }

  const quantifier = rest.match(QUANTIFIER);
  if (quantifier) {
    tokens.push({ kind: "nOf", n: QUANTIFIER_WORDS[quantifier[1]!.toLowerCase()]! });
    return quantifier[0].length;
  }

  const leadIn = leadInLength(rest);
  if (leadIn) return leadIn;

  const length = proseEnd(rest, false);
  const text = rest.slice(0, length);
  // "CME321H1; equivalent or permission": an equivalent is never an extra rule.
  const previous = tokens.at(-1);
  if (EQUIVALENT.test(text) && previous?.kind === "op" && previous.value !== "/" && isOperand(tokens.at(-2))) {
    tokens[tokens.length - 1] = { kind: "or" };
  }
  pushText(text, tokens);
  return length;
}

function pushText(prose: string, tokens: Token[]): void {
  const text = prose.replace(/\s+/g, " ").trim();
  // Skip punctuation-only runs (e.g. a trailing ".") so they never become
  // text leaves that would wrongly downgrade parse confidence.
  if (/[a-z0-9]/i.test(text)) tokens.push({ kind: "text", text });
}

// ---------------------------------------------------------------------------
// Joins and prose
// ---------------------------------------------------------------------------

function isOperand(token: Token | undefined): boolean {
  return (
    token?.kind === "course" ||
    token?.kind === "rparen" ||
    token?.kind === "creditList" ||
    token?.kind === "credits" ||
    token?.kind === "text"
  );
}

/**
 * Reads "and" and "or" between two items. An "or" always joins, even when one
 * side is only prose: "FSL100H1 or a placement test" must not need both.
 */
function consumeJoin(rest: string, tokens: Token[]): number {
  const join = rest.match(JOIN);
  if (!join) return 0;

  const previous = tokens.at(-1);
  const separator = previous?.kind === "op" && previous.value !== "/" ? previous.value : null;
  const left = separator ? tokens.at(-2) : previous;
  // A leading "and", or one after a slash or bracket, joins nothing.
  if (!isOperand(left)) return join[0].length;

  const following = rest.slice(join[0].length);
  const readable = startsRule(following);
  const isOr = /or$/i.test(join[1]!);

  if (isOr) {
    if (separator) tokens.pop();
    if (readable) {
      tokens.push(/^and/i.test(join[1]!) ? { kind: "or", any: true } : { kind: "or" });
      return join[0].length;
    }
    return join[0].length + consumeAlternative(following, separator, tokens);
  }

  // End a preceding "one of A/B, and C" before C. A separate credit minimum,
  // a condition in prose and anything after prose also apply on their own.
  // "Plus" always adds to the option it follows.
  const adds = readable && /^(?:plus|\+)/i.test(join[1]!);
  if (!adds && (separator || !readable || left?.kind === "text" || CREDIT_HEAD.test(following))) {
    if (separator) tokens.pop();
    tokens.push({ kind: "op", value: ";" });
  } else {
    if (separator) tokens.pop();
    tokens.push({ kind: "and" });
  }
  return join[0].length;
}

/** An alternative in prose, kept as one piece up to where the next rule starts. */
function consumeAlternative(following: string, separator: ";" | "," | null, tokens: Token[]): number {
  const kept = following.match(PROTECTED_PROSE);
  const length = kept ? kept[0].length : proseEnd(following, true);
  const text = kept ? kept[1]! : following.slice(0, length).trim();
  const next = following.slice(length).trimStart()[0];
  const closesGroup = next === undefined || next === ")" || next === "]";
  const coversList =
    PERMISSION.test(text) || EVERY_EQUIVALENT.test(text) || (separator !== null && EQUIVALENT.test(text));

  if (coversList && (closesGroup || next === ";")) {
    const covers = closesGroup && !EVERY_EQUIVALENT.test(text) ? "group" : "list";
    tokens.push({ kind: "waiver", text, covers: separator === ";" ? "group" : covers });
  } else {
    tokens.push({ kind: "or" });
    pushText(text, tokens);
  }
  return length;
}

/**
 * Where a stretch of prose ends. Ordinary prose stops at the next separator or
 * readable rule. An alternative also names courses without requiring them
 * ("placement in FSL102H1 based on ..."), so it only stops at a new part.
 */
function proseEnd(text: string, alternative: boolean): number {
  let depth = 0;

  for (let i = 0; i < text.length; i += 1) {
    const unasked = depth === 0 ? notAskedForLength(text.slice(i)) : 0;
    if (unasked > 0) {
      i += unasked - 1;
      continue;
    }
    const ch = text[i]!;

    if (ch === "(" || ch === "[") {
      if (depth === 0 && !alternative && i > 0 && startsRequirement(text.slice(i + 1).trimStart())) return i;
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      if (depth === 0) return i;
      depth -= 1;
    } else if (depth > 0) {
      continue;
    } else if (ch === ";" || ch === ",") {
      // "enrolled in one of the following programs: A; B; C" and "registered in
      // ASMAJ0365, ASSPE0365" are each one condition.
      const next = text.slice(i + 1).trimStart();
      const continuesList = /:\s/.test(text.slice(0, i)) || PROGRAM_CODE.test(next);
      if (!continuesList || startsRule(next)) return i;
    } else if (ch === "/") {
      if (startsRequirement(text.slice(i + 1).trimStart())) return i;
    } else if (/\s/.test(ch)) {
      const next = text.slice(i).trimStart();
      const join = next.match(JOIN);
      const following = join ? next.slice(join[0].length) : next;
      if (join) {
        const isOr = /or$/i.test(join[1]!);
        if (startsRule(following) || (isOr ? PERMISSION.test(following) : alternative && SEPARATE_CONDITION.test(following))) {
          return i;
        }
      } else if (!alternative && !/^[([]/.test(next) && !notAskedForLength(next) && startsRequirement(next)) {
        return i;
      }
    }
  }

  return text.length;
}

// ---------------------------------------------------------------------------
// Credit totals
// ---------------------------------------------------------------------------

function consumeCredits(rest: string, tokens: Token[]): number {
  const head = rest.match(CREDIT_HEAD)!;
  const tail = rest.slice(head[0].length);

  // A total followed by named requirements is independent of the course
  // choices. Keep nested credit thresholds together for creditProgress.
  const list = creditList(tail, Number(head[1]));
  if (list) {
    tokens.push(list.token);
    return head[0].length + list.length;
  }

  const including = tail.match(/^(?: of courses)?,?\s+(?:including|which includes?|and)\s+/i);
  if (including) {
    const next = tail.slice(including[0].length);
    const nested = next.match(CREDIT_HEAD);
    if (
      COURSE_OR_GROUP.test(next) ||
      QUANTIFIER.test(next) ||
      (nested && NAMED_LIST.test(next.slice(nested[0].length)))
    ) {
      tokens.push({ kind: "credits", raw: head[0] }, { kind: "op", value: "," });
      return head[0].length + including[0].length;
    }
  }

  // A numeric target over an ambiguous list cannot be reduced to
  // independent slash alternatives (which could bypass the minimum).
  const ambiguousList = NAMED_LIST.test(tail);
  const raw = consumeCreditLeaf(rest, ambiguousList);
  // In "6.0 credits, including 0.5 credit in FLM or ENGA10H3" the choice is
  // only about the last part, so the total stays a rule of its own.
  const nested = raw.match(/^(.*?),?\s+(?:which\s+)?includ(?:ing|es?)\s+/i);
  if (nested && offersAnotherOption(rest.slice(raw.length))) {
    tokens.push({ kind: "credits", raw: nested[1]! }, { kind: "op", value: "," });
    return nested[0].length;
  }
  tokens.push(
    ambiguousList
      ? { kind: "text", text: raw.trim() }
      : { kind: "credits", raw: raw.trim() },
  );
  return raw.length;
}

// Convert only flat lists with a single separator and a known course count.
// One credit from three half courses requires two choices.
function creditList(tail: string, credits: number): { token: Token; length: number } | null {
  const match = tail.match(
    /^\s+from:?\s+(?:the following:?\s+)?([A-Z]{3,4}\d{2,3}[HY]\d(?:\s*[,/]\s*[A-Z]{3,4}\d{2,3}[HY]\d)+)\.?(?=$|[;)\]]| and \d+(?:\.\d+)? credits?\b)/,
  );
  if (!match) return null;

  const list = match[1]!;
  const codes = [...new Set(list.match(new RegExp(CODE, "g")))];
  const weights = codes.map(courseCreditWeight);
  const weight = weights[0];
  if (!weight || weights.includes(null) || (list.includes("/") && list.includes(","))) {
    return null;
  }

  // A half-credit minimum is satisfied by either a half or a full course.
  const n = Math.ceil(credits / weight);
  if (n < 1 || n > codes.length || (credits > 0.5 && weights.some((w) => w !== weight))) {
    return null;
  }
  return { token: { kind: "creditList", n, codes }, length: match[0].length };
}

/**
 * Consume a credit leaf starting at the beginning of `rest`: the credits phrase
 * plus its trailing qualifier up to the next top-level operator (`;`, `/`, a
 * comma that does NOT introduce a nested "including ..." clause, a join to
 * another rule, or an "any of the following" marker that hands the remaining
 * list to the parser).
 */
function consumeCreditLeaf(rest: string, ambiguousList: boolean): string {
  let depth = 0;
  let i = rest.match(CREDIT_HEAD)?.[0].length ?? 0;

  while (i < rest.length) {
    const unasked = depth === 0 ? notAskedForLength(rest.slice(i)) : 0;
    if (unasked > 0) {
      i += unasked;
      continue;
    }
    const ch = rest[i];

    if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      if (depth === 0) {
        break;
      }
      depth -= 1;
    } else if (depth === 0 && ch === ";") {
      break;
    } else if (ambiguousList) {
      // Keep all list separators until the enclosing group or segment ends.
      i += 1;
      continue;
    } else if (
      depth === 0 && ch === "/" &&
      ((/\b[A-Z]{3,4}\s*$/.test(rest.slice(0, i)) && /^\/\s*[A-Z]{3,4}\b/.test(rest.slice(i))) ||
        /^\d{3}\/\s?\d{3}\b/.test(rest.slice(i - 3)))
    ) {
      // "in FAH/VCC at the 300/400 level" is one credit pool.
      i += 1;
      continue;
    } else if (depth === 0 && ch === "/") {
      break;
    } else if (depth === 0 && /^\s/.test(rest.slice(i)) && ANY_OF_MARKER.test(rest.slice(i).trimStart())) {
      break;
    } else if (depth === 0 && ch === " " && joinsAnotherRule(rest.slice(0, i), rest.slice(i + 1))) {
      break;
    } else if (depth === 0 && ch === ",") {
      if (/^\s*including\b/i.test(rest.slice(i + 1))) {
        i += 1;
        continue;
      }
      break;
    }

    i += 1;
  }

  return rest.slice(0, i);
}

function offersAnotherOption(next: string): boolean {
  const join = next.trimStart().match(/^or\s+/i);
  return join !== null && startsRule(next.trimStart().slice(join[0].length));
}

/** True where a credit phrase is over and "and" or "or" starts another rule. */
function joinsAnotherRule(credits: string, next: string): boolean {
  const join = next.match(JOIN);
  if (!join) return false;

  const following = next.slice(join[0].length);
  // "1.0 credit from the following courses: A or B" is still one list.
  const listsCourses = new RegExp(`${CODE}|:|\\bfollowing\\b`).test(credits);
  if (listsCourses && COURSE_OR_GROUP.test(following)) return false;
  return startsRule(following) || (/or$/i.test(join[1]!) ? NOT_A_SUBJECT : SEPARATE_CONDITION).test(following);
}

// ---------------------------------------------------------------------------
// Minimum grades
// ---------------------------------------------------------------------------

function setGrade(token: Token, minGrade: number): void {
  if (token.kind === "course" || token.kind === "creditList") token.minGrade ??= minGrade;
}

/** Reads a grade written after a course or bracket and puts it on what it covers. */
function consumeGradeSuffix(rest: string, tokens: Token[]): number {
  const suffix = matchGradeSuffix(rest);
  // "CHM120H5 with a minimum grade of 60% in CHM120H5" names its own course.
  if (!suffix || matchGradePrefix(rest.trimStart())) return 0;
  for (const token of tokens.slice(coveredFrom(tokens, suffix.covers))) setGrade(token, suffix.minGrade);
  return suffix.length;
}

/** Index of the first token covered by a grade that closes the list so far. */
function coveredFrom(tokens: Token[], covers: GradeSuffix["covers"]): number {
  let depth = 0;

  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]!;
    if (token.kind === "rparen") depth += 1;
    else if (token.kind === "lparen") depth -= 1;
    if (depth < 0) return i + 1;
    if (depth > 0) continue;

    const before = tokens[i - 1];
    const continues =
      covers === "list"
        ? before !== undefined && !(before.kind === "op" && before.value === ";")
        : covers === "alternatives" &&
          (isSlash(token) || (before !== undefined && isSlash(before)));
    if (!continues) return i;
  }

  return 0;
}

function isSlash(token: Token): boolean {
  return token.kind === "op" && token.value === "/";
}

/**
 * Move each grade prefix onto the courses it covers, and drop the prefix.
 *
 * "73% in A or B or 67% in C" covers A and B at 73%, then C at 67%.
 * A comma or semicolon at the same level also ends the list, unless the grade
 * is for all "required courses:".
 */
function applyGradePrefixes(tokens: Token[]): Token[] {
  const result = tokens.map((token) => ({ ...token }));

  result.forEach((token, start) => {
    if (token.kind !== "minGrade") {
      return;
    }

    const end = gradeListEnd(result, start + 1, token.wholeList);
    for (const covered of result.slice(start + 1, end)) setGrade(covered, token.minGrade);
  });

  return result.filter((token) => token.kind !== "minGrade");
}

/** Index just past the courses sharing a grade across "/", "and" or "or". */
function gradeListEnd(tokens: Token[], start: number, wholeList: boolean): number {
  let depth = 0;
  let groupStart = start;
  const inBrackets = plainListInBrackets(tokens, start);
  if (inBrackets !== null) return inBrackets;

  for (let i = start; i < tokens.length; i += 1) {
    const token = tokens[i]!;

    if (token.kind === "minGrade") {
      // A later group with its own minimum is a separate option (CSC265H1).
      return depth > 0 && groupStart > start ? groupStart : i;
    }
    if (token.kind === "lparen") {
      if (depth === 0) groupStart = i;
      depth += 1;
    } else if (token.kind === "rparen") {
      depth -= 1;
      if (depth < 0) {
        return i;
      }
    } else if (depth === 0) {
      const continues =
        token.kind === "course" ||
        token.kind === "or" ||
        // "60% in CHM120H5 and [MAT132H5 ...]" starts a separate rule.
        (token.kind === "and" && tokens[i + 1]?.kind !== "lparen") ||
        isSlash(token) ||
        (wholeList && (token.kind === "creditList" || (token.kind === "op" && token.value === ",")));
      if (!continues) {
        return i;
      }
    }
  }

  return tokens.length;
}

/** "(minimum of 77% in MAT186H1, MAT187H1)" means both, so return its end. */
function plainListInBrackets(tokens: Token[], start: number): number | null {
  if (tokens[start - 2]?.kind !== "lparen") return null;
  let end = start;
  while (tokens[end]?.kind === "course" || (tokens[end]?.kind === "op" && !isSlash(tokens[end]!))) end += 1;
  return tokens[end]?.kind === "rparen" ? end : null;
}
