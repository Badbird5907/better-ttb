import { completeCampusDigits, courseCreditWeight } from "@better-ttb/shared";

import {
  collectCourseCodes,
  containsStructuralLeaf,
  containsTextLeaf,
  isGroupNode,
  isTextNode,
  type ParseConfidence,
  type ParsedRequisite,
  type ReqNode,
} from "./ast";
import { canEvaluateCredits, COURSE_FROM_RANGE, CREDIT_HEAD } from "./credits";

// UofT course codes: 3 or 4 letters, then 2-3 digits (UTSC/UTM 4-letter codes
// use 2 digits, e.g. CSCC69H3), a session length H/Y, and a campus digit.
const COURSE_CODE = /[A-Z]{3,4}\d{2,3}[HY]\d/g;

// Only unqualified alternatives can stand alone as a single unknown branch.
const WAIVER =
  /^(?:equivalents?|instructor permission|permission of (?:the )?(?:instructor|department|centre|(?:DH )?program coordinator|undergraduate associate director))\.?$/i;

const cache = new Map<string, ParsedRequisite>();

export function parseRequisite(
  html: string | null | undefined,
): ParsedRequisite {
  const key = html ?? "\u0000__nullish__";
  const cached = cache.get(key);

  if (cached) {
    return cached;
  }

  const result = computeParsedRequisite(html);
  cache.set(key, result);
  return result;
}

function computeParsedRequisite(
  html: string | null | undefined,
): ParsedRequisite {
  const paragraphs = htmlToParagraphs(html);
  const strippedAll = paragraphs.map((p) => p.text).join(" ");

  try {
    if (paragraphs.every((p) => p.text.trim().length === 0)) {
      return { root: null, confidence: "full", notes: [], courseCodes: [] };
    }

    const notes: string[] = [];
    const primaryParagraphs: string[] = [];

    for (const paragraph of paragraphs) {
      const text = paragraph.text.trim();

      if (text.length === 0) {
        continue;
      }

      if (paragraph.isAudience) {
        notes.push(text);
        continue;
      }

      if (primaryParagraphs.length === 0) {
        primaryParagraphs.push(text);
      } else {
        // Subsequent non-audience paragraphs are usually "Note:" blocks.
        notes.push(text);
      }
    }

    const rawPrimary = primaryParagraphs[0] ?? "";
    const { primary, extractedNotes } = extractInlineNotes(rawPrimary);
    notes.push(...extractedNotes);

    const courseCodes = scanCourseCodes(strippedAll);
    const cleaned = completeCampusDigits(primary.trim());

    if (cleaned.length === 0) {
      // Nothing structural to parse in the primary (e.g. it was all a Note).
      return {
        root: null,
        confidence: courseCodes.length > 0 ? "none" : "full",
        notes,
        courseCodes,
      };
    }

    // A final ", or permission ..." can waive the entire preceding list.
    // Keep this distinct from a local alternative inside a group.
    const suffix = cleaned.match(/[,;]\s+or\s+([^,;()[\]]+)$/i);
    const waiver = suffix && WAIVER.test(suffix[1]!) ? suffix : null;
    const tokens = tokenize(waiver ? cleaned.slice(0, waiver.index).trim() : cleaned);

    if (!bracketsBalanced(tokens)) {
      return {
        root: { type: "text", text: cleaned },
        confidence: "none",
        notes,
        courseCodes,
      };
    }

    const parser = new Parser(tokens);
    const parsedRoot = parser.parseSequence(false);
    const root = normalize(
      waiver
        ? { type: "or", children: [parsedRoot, { type: "text", text: waiver[1]! }] }
        : parsedRoot,
    );
    const confidence = scoreConfidence(root);

    return {
      root,
      confidence,
      notes,
      courseCodes: [...new Set([...courseCodes, ...collectCourseCodes(root)])],
    };
  } catch {
    const notes = collectNotesOnError(paragraphs);
    const trimmed = strippedAll.trim();
    return {
      root: trimmed.length > 0 ? { type: "text", text: trimmed } : null,
      confidence: "none",
      notes,
      courseCodes: scanCourseCodes(strippedAll),
    };
  }
}

function collectNotesOnError(paragraphs: Paragraph[]): string[] {
  const notes: string[] = [];
  let seenPrimary = false;

  for (const paragraph of paragraphs) {
    const text = paragraph.text.trim();

    if (text.length === 0) {
      continue;
    }

    if (paragraph.isAudience) {
      notes.push(text);
      continue;
    }

    if (!seenPrimary) {
      seenPrimary = true;
      continue;
    }

    notes.push(text);
  }

  return notes;
}

// ---------------------------------------------------------------------------
// HTML handling
// ---------------------------------------------------------------------------

interface Paragraph {
  text: string;
  isAudience: boolean;
}

const AUDIENCE_HEADER =
  /^(prerequisite|corequisite|exclusion|recommended\s+preparation)s?\s+for\s+.+?students?:/i;

function htmlToParagraphs(html: string | null | undefined): Paragraph[] {
  if (html === null || html === undefined) {
    return [];
  }

  const source = String(html);
  const hasParagraphs = /<p\b/i.test(source);
  let chunks: string[];

  if (hasParagraphs) {
    chunks = source
      .split(/<\/p\s*>|<p\b[^>]*>/i)
      .filter((chunk) => chunk.trim().length > 0);
  } else {
    chunks = [source];
  }

  return chunks.map((chunk) => {
    const startsAudienceMarkup = /^\s*<strong\b[^>]*>[^<]*students?\s*:/i.test(
      chunk,
    );
    const text = stripTags(chunk);
    const isAudience = startsAudienceMarkup || AUDIENCE_HEADER.test(text.trim());
    return { text, isAudience };
  });
}

const STYLE_TAGS = "(?:<\\/?(?:b|em|font|i|small|span|strong|sub|sup|u)\\b[^>]*>)+";

/** Styling that splits a code or number, "<span>RLG200H</span><span>1</span>". */
const SPLIT_BY_STYLE = new RegExp(
  `([\\p{L}\\p{N}])${STYLE_TAGS}(?=[\\p{L}\\p{N}.])|(\\.)${STYLE_TAGS}(?=\\d)`,
  "gu",
);

function stripTags(chunk: string): string {
  return decodeEntities(
    chunk
      .replace(SPLIT_BY_STYLE, "$1$2")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .replace(/[\s\u200b]+/g, " ")
    // Handle POL 478H1 and Aps106H1 without inferring missing suffixes.
    .replace(/\b([A-Z]{3,4}) (\d{2,3}[HY]\d)\b/g, "$1$2")
    .replace(/\b[A-Z][a-z]{2,3}\d{2,3}[HY]\d\b/g, (code) => code.toUpperCase())
    .trim();
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };

  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
    (entity, code: string) => {
      const normalized = code.toLowerCase();

      if (normalized.startsWith("#x")) {
        return codePoint(Number.parseInt(normalized.slice(2), 16), entity);
      }

      if (normalized.startsWith("#")) {
        return codePoint(Number.parseInt(normalized.slice(1), 10), entity);
      }

      return named[normalized] ?? entity;
    },
  );
}

function codePoint(value: number, fallback: string): string {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  try {
    return String.fromCodePoint(value);
  } catch {
    return fallback;
  }
}

/**
 * Regex-only course-code extraction over entity-decoded, tag-stripped text.
 * Used for exclusions and as a fallback when full parsing is not needed.
 */
export function extractCourseCodes(html: string | null | undefined): string[] {
  if (html === null || html === undefined) {
    return [];
  }

  const stripped = htmlToParagraphs(html)
    .map((paragraph) => paragraph.text)
    .join(" ");
  return scanCourseCodes(stripped);
}

function scanCourseCodes(text: string): string[] {
  const codes: string[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(COURSE_CODE)) {
    const code = match[0];

    if (!seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }

  return codes;
}

// ---------------------------------------------------------------------------
// Note extraction from the primary paragraph
// ---------------------------------------------------------------------------

function extractInlineNotes(paragraph: string): {
  primary: string;
  extractedNotes: string[];
} {
  const extractedNotes: string[] = [];
  const match = paragraph.match(/\b(Notes?|NOTE)\s*:/);

  if (!match || match.index === undefined) {
    return { primary: paragraph, extractedNotes };
  }

  const note = paragraph
    .slice(match.index)
    .trim()
    .replace(/\.\s*$/, "");
  extractedNotes.push(note);
  const primary = paragraph.slice(0, match.index).trim();
  return { primary, extractedNotes };
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type Token =
  | { kind: "course"; code: string; minGrade?: number }
  | { kind: "credits"; raw: string }
  | { kind: "creditList"; n: number; codes: string[] }
  | { kind: "text"; text: string; unknownCode?: boolean }
  | { kind: "minGrade"; minGrade: number }
  | { kind: "op"; value: ";" | "," | "/" }
  | { kind: "and" | "or" }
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

// A grade written before what it applies to: "60% or higher in", "minimum of
// 77% in", "a minimum grade of 73% in", "85% in".
const GRADE_PREFIX =
  /^(?:(?:and\s+)?(?:with\s+)?(?:a\s+)?(?:minimum|at\s+least)(?:\s+(?:grade|mark))?(?:\s+of)?\s+)?(\d{1,3})\s*%(?:\s+or\s+(?:higher|better|more|greater))?\s+in\s+/i;
const COURSE_OR_GROUP = /^(?:[A-Z]{3,4}\d{2,3}[HY]\d|[([])/;

/** Matches a grade prefix only when a course or bracketed group follows it. */
function matchGradePrefix(rest: string): { minGrade: number; length: number } | null {
  const match = rest.match(GRADE_PREFIX);

  if (!match || !COURSE_OR_GROUP.test(rest.slice(match[0].length))) {
    return null;
  }

  return { minGrade: Number.parseInt(match[1]!, 10), length: match[0].length };
}

const QUANTIFIER = /^(?:at least )?(one|two|three|four|1|2|3|4)\s+of\b/i;

function startsRequirement(text: string): boolean {
  return (
    COURSE_OR_GROUP.test(text) ||
    CREDIT_HEAD.test(text) ||
    QUANTIFIER.test(text) ||
    matchGradePrefix(text) !== null
  );
}

/**
 * A code in a list that names no undergraduate course we can match, such as
 * "MAF2001H", "CDPD00" or "FAH287". It is one unknown option, so the options
 * beside it still count. Returns null when the code is part of a sentence.
 */
function matchUnknownCode(rest: string): string | null {
  const code = rest.match(/^[A-Z]{3,4}\d{2,4}(?:[HY]\d?)?(?![\w-])/)?.[0];
  if (!code || COURSE_OR_GROUP.test(rest)) return null;

  const following = rest.slice(code.length);
  const join = following.match(/^\s*,?\s*(?:and|or)\s+/i);
  if (!join) return /^\s*(?:\.?\s*$|[,;/)\]])/.test(following) ? code : null;
  const next = following.slice(join[0].length);
  return startsRequirement(next) || matchUnknownCode(next) ? code : null;
}

// Written "and" binds more tightly than "or" in Engineering pairs, while
// slash lists bind more tightly than either (A/B and C).
function consumeJoin(rest: string, tokens: Token[]): number {
  const join = rest.match(/^(and|or|plus)\s+/i);
  if (!join) return 0;

  const previous = tokens.at(-1);
  const comma = previous?.kind === "op" && previous.value === ",";
  const left = comma ? tokens.at(-2) : previous;
  const joinable =
    left?.kind === "course" || left?.kind === "rparen" || left?.kind === "creditList" ||
    (left?.kind === "text" && left.unknownCode);
  if (!joinable) return 0;

  const following = rest.slice(join[0].length);
  const op = join[1]!.toLowerCase() === "or" ? "or" : "and";
  const fallback = op === "or" && WAIVER.test(following.split(/[;)\]]/, 1)[0]!);
  if (!startsRequirement(following) && !matchUnknownCode(following) && !fallback) return 0;

  if (comma) tokens.pop();
  // End a preceding "one of A/B, and C" before C. A separate credit
  // minimum also applies to the entire choice of courses.
  if (op === "and" && (comma || CREDIT_HEAD.test(following))) {
    tokens.push({ kind: "op", value: ";" });
  } else {
    tokens.push({ kind: op });
  }
  return join[0].length;
}

const NAMED_LIST = /^\s+from:?\s+(?:the following:?\s+)?[A-Z]{3,4}\d{2,3}[HY]\d/;

// Convert only flat lists with a single separator and a known course count.
// One credit from three half courses requires two choices.
function creditList(tail: string, credits: number): { token: Token; length: number } | null {
  const match = tail.match(
    /^\s+from:?\s+(?:the following:?\s+)?([A-Z]{3,4}\d{2,3}[HY]\d(?:\s*[,/]\s*[A-Z]{3,4}\d{2,3}[HY]\d)+)\.?(?=$|[;)\]]| and \d+(?:\.\d+)? credits?\b)/,
  );
  if (!match) return null;

  const list = match[1]!;
  const codes = scanCourseCodes(list);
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

function tokenize(input: string): Token[] {
  const completion = input.match(/^(?:successful )?(?:completion of|completed)\s+/i);
  if (completion && startsRequirement(input.slice(completion[0].length))) {
    input = input.slice(completion[0].length);
  }

  const tokens: Token[] = [];
  let textBuffer: string[] = [];

  const flushText = (): void => {
    const text = textBuffer.join(" ").replace(/\s+/g, " ").trim();
    // Skip punctuation-only runs (e.g. a trailing ".") so they never become
    // text leaves that would wrongly downgrade parse confidence.
    if (text.length > 0 && /[a-z0-9]/i.test(text)) {
      tokens.push({ kind: "text", text });
    }
    textBuffer = [];
  };

  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(" || ch === "[") {
      flushText();
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }

    if (ch === ")" || ch === "]") {
      flushText();
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }

    if (ch === "/" || ch === "," || ch === ";") {
      flushText();
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }

    const rest = input.slice(i);

    // Prefix grade: "60% or higher in CSC148H1", "minimum of 77% in (...)"
    const gradePrefix = matchGradePrefix(rest);
    if (gradePrefix) {
      flushText();
      tokens.push({ kind: "minGrade", minGrade: gradePrefix.minGrade });
      i += gradePrefix.length;
      continue;
    }

    const joined = textBuffer.length === 0 ? consumeJoin(rest, tokens) : 0;
    if (joined) {
      i += joined;
      continue;
    }

    const unknownCode = textBuffer.length === 0 ? matchUnknownCode(rest) : null;
    if (unknownCode) {
      tokens.push({ kind: "text", text: unknownCode, unknownCode: true });
      i += unknownCode.length;
      continue;
    }

    const range = rest.match(COURSE_FROM_RANGE);
    if (range) {
      flushText();
      tokens.push({ kind: "credits", raw: range[0] });
      i += range[0].length;
      continue;
    }

    // Course code (optionally followed by grade suffix)
    const courseMatch = rest.match(/^[A-Z]{3,4}\d{2,3}[HY]\d/);
    if (courseMatch) {
      flushText();
      const code = courseMatch[0];
      let consumed = code.length;
      let minGrade: number | undefined;

      const gradeSuffix = rest.slice(consumed).match(/^\s*\(\s*(\d{1,3})\s*%\s*\)/);
      if (gradeSuffix) {
        minGrade = Number.parseInt(gradeSuffix[1]!, 10);
        consumed += gradeSuffix[0].length;
      }

      tokens.push(
        minGrade === undefined
          ? { kind: "course", code }
          : { kind: "course", code, minGrade },
      );
      i += consumed;
      continue;
    }

    // Credit leaf: number + credit(s) + qualifier up to next top-level operator.
    const head = rest.match(CREDIT_HEAD);
    if (head) {
      flushText();
      // A total followed by named requirements is independent of the course
      // choices. Keep nested credit thresholds together for creditProgress.
      const tail = rest.slice(head[0].length);
      const list = creditList(tail, Number(head[1]));
      if (list) {
        tokens.push(list.token);
        i += head[0].length + list.length;
        continue;
      }
      const including = tail.match(/^(?: of courses)?,?\s+(?:including|and)\s+/i);
      if (including) {
        const next = tail.slice(including[0].length);
        const nested = next.match(CREDIT_HEAD);
        if (
          COURSE_OR_GROUP.test(next) ||
          QUANTIFIER.test(next) ||
          (nested && NAMED_LIST.test(next.slice(nested[0].length)))
        ) {
          tokens.push({ kind: "credits", raw: head[0] }, { kind: "op", value: "," });
          i += head[0].length + including[0].length;
          continue;
        }
      }
      // A numeric target over an ambiguous list cannot be reduced to
      // independent slash alternatives (which could bypass the minimum).
      const ambiguousList = NAMED_LIST.test(tail);
      const raw = consumeCreditLeaf(rest, ambiguousList);
      tokens.push(
        ambiguousList
          ? { kind: "text", text: raw.trim() }
          : { kind: "credits", raw: raw.trim() },
      );
      i += raw.length;
      continue;
    }

    // "any of the following:" marker
    const anyOf = rest.match(
      /^(?:from\s+)?any(?:\s+one)?\s+of(?:\s+the\s+following)?\s*:?/i,
    );
    if (anyOf) {
      flushText();
      tokens.push({ kind: "anyOf" });
      i += anyOf[0].length;
      continue;
    }

    // Quantifier: "two of", "one of", "2 of"
    const quantifier = rest.match(QUANTIFIER);
    if (quantifier) {
      const n = QUANTIFIER_WORDS[quantifier[1]!.toLowerCase()];

      if (n !== undefined) {
        flushText();
        tokens.push({ kind: "nOf", n });
        i += quantifier[0].length;
        continue;
      }
    }

    // Otherwise accumulate a word into the text buffer.
    const word = rest.match(/^[^\s/,;()[\]]+/);
    if (word) {
      textBuffer.push(word[0]);
      i += word[0].length;
    } else {
      i += 1;
    }
  }

  flushText();
  return applyGradePrefixes(tokens);
}

/**
 * Move each grade prefix onto the courses it covers, and drop the prefix.
 *
 * "73% in A or B or 67% in C" covers A and B at 73%, then C at 67%.
 * A comma or semicolon at the same level also ends the list.
 */
function applyGradePrefixes(tokens: Token[]): Token[] {
  const result = tokens.map((token) => ({ ...token }));

  result.forEach((token, start) => {
    if (token.kind !== "minGrade") {
      return;
    }

    const end = gradeListEnd(result, start + 1);

    for (const covered of result.slice(start + 1, end)) {
      if (covered.kind === "course") {
        covered.minGrade ??= token.minGrade;
      }
    }
  });

  return result.filter((token) => token.kind !== "minGrade");
}

/** Index just past the courses sharing a grade across "/", "and" or "or". */
function gradeListEnd(tokens: Token[], start: number): number {
  let depth = 0;
  let groupStart = start;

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
        token.kind === "and" ||
        (token.kind === "op" && token.value === "/");
      if (!continues) {
        return i;
      }
    }
  }

  return tokens.length;
}

// Marker phrases that introduce an OR list (e.g. "from any of the following:").
// A credit leaf must stop before one so the list parses as its own OR group.
const ANY_OF_MARKER = /^\s*(?:from\s+)?any(?:\s+one)?\s+of(?:\s+the\s+following)?\s*:?/i;

/**
 * Consume a credit leaf starting at the beginning of `rest`: the credits phrase
 * plus its trailing qualifier up to the next top-level operator (`;`, `/`, a
 * comma that does NOT introduce a nested "including ..." clause, or an "any of
 * the following" marker that hands the remaining list to the parser).
 */
function consumeCreditLeaf(rest: string, ambiguousList: boolean): string {
  let depth = 0;
  const head = rest.match(CREDIT_HEAD);
  let i = head ? head[0].length : 0;

  while (i < rest.length) {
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
      /\b[A-Z]{3,4}\s*$/.test(rest.slice(0, i)) &&
      /^\/\s*[A-Z]{3,4}\b/.test(rest.slice(i))
    ) {
      // A slash between subject prefixes belongs to the same credit pool.
      i += 1;
      continue;
    } else if (depth === 0 && ch === "/") {
      break;
    } else if (depth === 0 && ANY_OF_MARKER.test(rest.slice(i))) {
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

function bracketsBalanced(tokens: Token[]): boolean {
  let depth = 0;

  for (const token of tokens) {
    if (token.kind === "lparen") {
      depth += 1;
    } else if (token.kind === "rparen") {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }

  return depth === 0;
}

// ---------------------------------------------------------------------------
// Recursive-descent parser
// ---------------------------------------------------------------------------

class Parser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private atSegmentEnd(): boolean {
    const token = this.peek();
    if (token === undefined || token.kind === "rparen") {
      return true;
    }
    return token.kind === "op" && token.value === ";";
  }

  /** A sequence separated by `;` (AND). */
  parseSequence(_insideGroup: boolean): ReqNode {
    const parts: ReqNode[] = [this.parseCommaList()];

    while (this.peek()?.kind === "op" && (this.peek() as { value: string }).value === ";") {
      this.next();
      parts.push(this.parseCommaList());
    }

    return parts.length === 1 ? parts[0]! : { type: "and", children: parts };
  }

  /**
   * A comma-separated list. Commas mean AND unless an "any of the following"
   * marker at this level switches them to OR. An `nOf` marker consumes the
   * remainder of the comma list as its children.
   */
  private parseCommaList(): ReqNode {
    let orMode = false;
    const parts: ReqNode[] = [];

    // A leading "any of the following" flips the whole list to OR.
    if (this.peek()?.kind === "anyOf") {
      this.next();
      orMode = true;
    }

    while (!this.atSegmentEnd()) {
      const token = this.peek();

      if (token?.kind === "nOf") {
        this.next();
        parts.push(this.parseNOf(token.n));
        continue;
      }

      if (token?.kind === "anyOf") {
        this.next();
        if (parts.length === 0) {
          // No preceding content: the whole list is the OR options.
          orMode = true;
          continue;
        }
        // Preceding content (e.g. a credits leaf): the following list is a
        // self-contained OR group ANDed with what came before.
        parts.push(this.parseOrList());
        continue;
      }

      parts.push(this.parseWordOr());

      const sep = this.peek();
      if (sep?.kind === "op" && sep.value === ",") {
        this.next();
      }
      // Otherwise fall through: adjacent items with no comma separator (e.g.
      // "1.0 credit from any of the following: A, B") continue the same list.
      // Punctuation-only runs are dropped by the tokenizer, so trailing "."
      // does not leak in as a spurious text leaf here.
    }

    if (parts.length === 1) {
      return parts[0]!;
    }

    return { type: orMode ? "or" : "and", children: parts };
  }

  /**
   * Parse the remainder of the current segment as an OR of comma/`/`-separated
   * options (used after a mid-list "any of the following" marker).
   */
  private parseOrList(): ReqNode {
    const options: ReqNode[] = [];

    while (!this.atSegmentEnd()) {
      options.push(this.parseWordOr());

      const sep = this.peek();
      if (sep?.kind === "op" && sep.value === ",") {
        this.next();
        continue;
      }
      break;
    }

    return options.length === 1
      ? options[0]!
      : { type: "or", children: options };
  }

  /**
   * `nOf`: consumes a comma-separated list (each element may be an OR of
   * `/`-joined items) until the segment ends (rparen, `;`, or end of input).
   */
  private parseNOf(n: number): ReqNode {
    const children: ReqNode[] = [];

    while (!this.atSegmentEnd()) {
      // Repeated quantifiers introduce separate requirements (HMB310H1).
      if (children.length && this.peek()?.kind === "nOf") break;
      // A final "or" enumerates another choice. Parenthesized alternatives
      // and slash chains still form a single choice within the count.
      children.push(this.parseWordAnd());

      const sep = this.peek();
      if (sep?.kind === "or" || (sep?.kind === "op" && sep.value === ",")) {
        this.next();
        continue;
      }
      break;
    }

    return { type: "nOf", n, children };
  }

  private parseWordOr(): ReqNode {
    const options = [this.parseWordAnd()];
    while (this.peek()?.kind === "or") {
      this.next();
      options.push(this.parseWordAnd());
    }
    return options.length === 1 ? options[0]! : { type: "or", children: options };
  }

  private parseWordAnd(): ReqNode {
    const parts = [this.parseSlashList()];
    while (this.peek()?.kind === "and") {
      this.next();
      parts.push(this.parseSlashList());
    }
    return parts.length === 1 ? parts[0]! : { type: "and", children: parts };
  }

  /** An OR chain joined by `/`. */
  private parseSlashList(): ReqNode {
    const parts: ReqNode[] = [this.parsePrimary()];

    while (this.peek()?.kind === "op" && (this.peek() as { value: string }).value === "/") {
      this.next();
      parts.push(this.parsePrimary());
    }

    return parts.length === 1 ? parts[0]! : { type: "or", children: parts };
  }

  private parsePrimary(): ReqNode {
    const token = this.next();

    if (token === undefined) {
      return { type: "text", text: "" };
    }

    if (token.kind === "lparen") {
      const inner = this.parseSequence(true);
      if (this.peek()?.kind === "rparen") {
        this.next();
      }
      return inner;
    }

    if (token.kind === "course") {
      return token.minGrade === undefined
        ? { type: "course", code: token.code }
        : { type: "course", code: token.code, minGrade: token.minGrade };
    }

    if (token.kind === "creditList") {
      return {
        type: "nOf",
        n: token.n,
        children: token.codes.map((code) => ({ type: "course", code })),
      };
    }

    if (token.kind === "credits") {
      // A quantity introducing a course list isn't an unrestricted total.
      if (this.peek()?.kind === "anyOf") return { type: "text", text: token.raw };
      return { type: "credits", raw: token.raw };
    }

    if (token.kind === "text") {
      return { type: "text", text: token.text };
    }

    if (token.kind === "nOf") {
      return this.parseNOf(token.n);
    }

    // Stray anyOf / operator / rparen: empty text leaf (dropped on normalize).
    return { type: "text", text: "" };
  }
}

// ---------------------------------------------------------------------------
// Post-processing
// ---------------------------------------------------------------------------

function normalize(node: ReqNode): ReqNode {
  if (!isGroupNode(node)) {
    return node;
  }

  let children = node.children
    .map(normalize)
    .filter((child) => !(isTextNode(child) && child.text.trim().length === 0));

  if (node.type === "and" || node.type === "or") {
    const flattened: ReqNode[] = [];
    for (const child of children) {
      if (child.type === node.type) {
        flattened.push(...child.children);
      } else {
        flattened.push(child);
      }
    }
    children = flattened;
  }

  children = dedupe(children);

  if (node.type === "nOf") {
    return { type: "nOf", n: node.n, children };
  }

  if (children.length === 1) {
    return children[0]!;
  }

  if (children.length === 0) {
    return { type: "text", text: "" };
  }

  return { type: node.type, children };
}

function dedupe(children: ReqNode[]): ReqNode[] {
  const seen = new Set<string>();
  const result: ReqNode[] = [];

  for (const child of children) {
    const key = leafKey(child);
    if (key !== null) {
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    result.push(child);
  }

  return result;
}

function leafKey(node: ReqNode): string | null {
  if (node.type === "course") {
    return `course:${node.code}:${node.minGrade ?? ""}`;
  }
  if (node.type === "credits") {
    return `credits:${node.raw}`;
  }
  if (node.type === "text") {
    return `text:${node.text}`;
  }
  return null;
}

function containsUnknownCredits(node: ReqNode): boolean {
  if (node.type === "credits") return !canEvaluateCredits(node.raw);
  return isGroupNode(node) && node.children.some(containsUnknownCredits);
}

function scoreConfidence(root: ReqNode): ParseConfidence {
  if (isTextNode(root)) {
    return "none";
  }

  const hasStructural = containsStructuralLeaf(root);
  const hasText = containsTextLeaf(root);

  if (!hasStructural) {
    return "none";
  }

  return hasText || containsUnknownCredits(root) ? "partial" : "full";
}

export { collectCourseCodes };
