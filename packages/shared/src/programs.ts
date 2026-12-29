/**
 * Degree programs: types for U of T program catalogues, a
 * parser for the calendar's "completion requirements" HTML, and a deterministic
 * progress evaluator.
 *
 * The calendar publishes completion requirements as loosely-structured HTML.
 * There is no formal grammar, so this parser is a best-effort tokenizer over a
 * handful of stable conventions (see `parseCompletionRequirements`). Every
 * program keeps its `rawHtml` so the UI can always fall back to rendering the
 * original text, and each parse reports a `confidence` so callers can tell how
 * much of the structure was actually recovered.
 *
 * Guiding principle: prefer an honest "unknown" over a confident guess.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ProgramType =
  | "engineering"
  | "specialist"
  | "major"
  | "minor"
  | "focus"
  | "certificate";

export type ProgramParseConfidence = "full" | "partial" | "none";

export type ProgramReq =
  | { kind: "course"; code: string }
  | { kind: "allOf"; items: ProgramReq[] }
  | { kind: "oneOf"; items: ProgramReq[] }
  /** "1.0 credit from: A/B/C" — earn `credits` worth from the `from` options. */
  | {
      kind: "chooseCredits";
      credits: number;
      from: ProgramReq[];
      /** Nested minimums are part of the target, not extra credits. */
      minimums?: { level: number; credits: number; exact?: boolean }[];
      /** Shared maximum for a named subset of the options. */
      limit?: { courses: string[]; credits: number };
    }
  /** "any 300+ level CSC course", "additional PHL courses to a total of 4.0". */
  | ({ kind: "pool" } & PoolSpec)
  /**
   * "(8.0 credits, including at least 0.5 credit at the 400-level)": a minimum
   * over everything the program already counts. It claims no courses and adds no
   * credits, so it belongs in a clause of its own.
   */
  | ({ kind: "coverage" } & Omit<PoolSpec, "credits"> & { credits: number; courses?: string[] })
  /** Unparseable leaf — keep readable plain text so the UI can show it. */
  | { kind: "text"; text: string };

export interface ProgramClause {
  /** "1", "2a", or null for unnumbered clauses. */
  index: string | null;
  /** Plain text of the clause (tags stripped, zero-width spaces stripped). */
  text: string;
  /** Structured requirement, or null when the clause is purely advisory. */
  req: ProgramReq | null;
  /** Credit quantity this clause contributes, when stated or unambiguous. */
  credits: number | null;
  /** Every course code referenced in the clause, in first-seen order. */
  courses: string[];
  /** Notes / recommendations / consult-the-department prose. */
  advisory: boolean;
}

export interface ProgramReqSection {
  label: string | null;
  credits: number | null;
  clauses: ProgramClause[];
}

export interface ProgramCompletion {
  /** The original `field_completion_requirements.value` HTML, unmodified. */
  rawHtml: string;
  totalCredits: number | null;
  sections: ProgramReqSection[];
  confidence: ProgramParseConfidence;
}

export interface DegreeProgram {
  /** Post code (trimmed) for coded programs, path slug otherwise. */
  id: string;
  /** e.g. "ASMAJ1689"; null for the handful of programs with no post code. */
  code: string | null;
  /** Path alias tail, lowercase. */
  slug: string;
  /** Full calendar title. */
  title: string;
  /** Display name: title minus the trailing code and the degree parenthetical. */
  name: string;
  degree: "arts" | "science" | null;
  type: ProgramType;
  /** Subject areas (`field_section`). */
  sections: string[];
  changed: string;
  url: string;
  enrolmentRawHtml: string | null;
  completion: ProgramCompletion | null;
  /** Union of every course code appearing in the completion requirements. */
  courseCodes: string[];
}

export interface ProgramCatalog {
  version: 1;
  scrapedAt: string;
  source: string;
  programs: DegreeProgram[];
}

// ---------------------------------------------------------------------------
// Course + program code helpers
// ---------------------------------------------------------------------------

/** Engineering degrees, majors, minors and certificates share the AE prefix. */
export function isEngineeringProgram(id: string): boolean {
  return /^AE[A-Z0-9]+(?:@\d{4}-\d{2})?$/.test(id);
}

/**
 * U of T course codes: 3-4 letters, 2-3 digits (UTSC/UTM four-letter codes use
 * two), a session-length letter (H/Y) and a campus digit. Matches the regex
 * used by the requisites parser in the web app.
 */
const COURSE_CODE_SOURCE = "[A-Z]{3,4}\\d{2,3}[HY]\\d";
const COURSE_CODE_ANCHORED = new RegExp(`^${COURSE_CODE_SOURCE}$`);
const COURSE_CODE_GLOBAL = new RegExp(COURSE_CODE_SOURCE, "g");
const COURSE_CODE_IN_TEXT = new RegExp(COURSE_CODE_SOURCE);

/**
 * Credit weight implied by a course code's session-length letter. UTSC co-op
 * courses (COP) "have no credit weight", and many of the ones its programs name
 * are missing from the timetable, which would otherwise say so.
 */
export function courseCreditWeight(code: string): number | null {
  if (!COURSE_CODE_ANCHORED.test(code)) {
    return null;
  }
  if (/^COP[A-D]?\d{2}[HY]3$/.test(code)) return 0;

  // The session-length letter is the second-to-last character.
  const letter = code[code.length - 2];
  if (letter === "H") return 0.5;
  if (letter === "Y") return 1;
  return null;
}

/**
 * Subject prefix of a course code, e.g. "CSC110Y1" -> "CSC". The fourth letter
 * of a UTSC code is its level, so "CSCC24H3" is also "CSC".
 */
export function courseSubject(code: string): string | null {
  const match = code.match(/^([A-Z]{3})(?:\d|[A-D]\d{2}(?!\d))/) ?? code.match(/^([A-Z]{4})\d/);
  return match?.[1] ?? null;
}

/**
 * Course level, e.g. "CSC373H1" -> 300, "CSCC69H3" -> 300.
 *
 * St. George codes carry the level in the first of three digits; UTSC/UTM
 * codes are four letters + two digits, with the fourth letter as the level
 * (A=100 ... D=400). A greedy `[A-Z]{3,4}` must not eat the fourth letter and
 * then read a course-number digit as the level.
 */
export function courseLevel(code: string): number | null {
  const stGeorge = code.match(/^[A-Z]{3}(\d)\d{2}/);
  if (stGeorge?.[1] !== undefined) {
    const value = Number.parseInt(stGeorge[1], 10);
    return value >= 1 && value <= 9 ? value * 100 : null;
  }

  const suburban = code.match(/^[A-Z]{3}([A-D])\d{2}/);
  if (suburban?.[1] !== undefined) {
    return (suburban[1].charCodeAt(0) - 64) * 100;
  }

  return null;
}

/** Place in the subject's numbering, e.g. "SOC317H1" -> 317, "FREB17H3" -> 217. */
function courseNumber(code: string): number | null {
  const level = courseLevel(code);
  return level === null ? null : level + Number(code.match(/\d{2}(?=[HY])/)?.[0]);
}

/**
 * Post codes look like `ASMAJ1689`, sometimes with a stream letter suffix
 * (`ASMAJ1445C`) and occasionally an internal space (`AS CHRM`). Codes without
 * a four-digit number (only `AS CHRM`) are not treated as codes.
 */
const PROGRAM_CODE_RE = /^AS ?([A-Z]{3,4})(\d{4})([A-Z])?$/;

const TYPE_BY_PREFIX: Readonly<Record<string, ProgramType>> = {
  SPE: "specialist",
  MAJ: "major",
  MIN: "minor",
  FOC: "focus",
  CER: "certificate",
};

export interface ParsedProgramCode {
  code: string;
  prefix: string;
  number: string;
  /** Stream suffix letter, e.g. the "C" in ASMAJ1445C. */
  stream: string | null;
  type: ProgramType | null;
}

/** Parses a `field_post_code` value; returns null when it is not a post code. */
export function parseProgramCode(
  raw: string | null | undefined,
): ParsedProgramCode | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(PROGRAM_CODE_RE);
  if (!match) return null;

  const prefix = match[1] ?? "";
  return {
    code: trimmed,
    prefix,
    number: match[2] ?? "",
    stream: match[3] ?? null,
    type: TYPE_BY_PREFIX[prefix] ?? null,
  };
}

/**
 * Infers a program type from free text (title or slug). Used for the few
 * programs that have no post code. Ordered most- to least-specific.
 */
export function inferProgramType(text: string): ProgramType | null {
  const lower = text.toLowerCase();
  if (/\bspecialist\b/.test(lower)) return "specialist";
  if (/\bcertificate\b/.test(lower)) return "certificate";
  if (/\bfocus\b/.test(lower)) return "focus";
  if (/\bmajor\b/.test(lower)) return "major";
  if (/\bminor\b/.test(lower)) return "minor";
  return null;
}

export interface ProgramTitleParts {
  name: string;
  degree: "arts" | "science" | null;
}

/**
 * Cleans a calendar title into a display name: drops the trailing
 * " - ASXXX1234" (or the repeated-name suffix used by uncoded programs) and
 * lifts the "(Arts Program)" / "(Science Program)" parenthetical into `degree`.
 * Other parentheticals (streams, categories) are preserved in the name.
 */
export function parseProgramTitle(title: string): ProgramTitleParts {
  let name = title.trim();

  // Drop the trailing " - <post code>" or " - <repeated title>".
  const dashIndex = name.lastIndexOf(" - ");
  if (dashIndex > 0) {
    const head = name.slice(0, dashIndex).trim();
    if (head.length > 0) {
      name = head;
    }
  }

  let degree: "arts" | "science" | null = null;
  name = name
    .replace(/\s*\((Arts|Science) Program\)/i, (_full, kind: string) => {
      degree = kind.toLowerCase() === "arts" ? "arts" : "science";
      return "";
    })
    .replace(/\s+/g, " ")
    .trim();

  return { name, degree };
}

// ---------------------------------------------------------------------------
// HTML utilities
// ---------------------------------------------------------------------------

const ZERO_WIDTH_SPACE = "​";

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  ndash: "–",
  mdash: "—",
  hellip: "…",
};

function codePoint(value: number, fallback: string): string {
  if (!Number.isFinite(value)) return fallback;
  try {
    return String.fromCodePoint(value);
  } catch {
    return fallback;
  }
}

function decodeEntities(value: string): string {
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
      return NAMED_ENTITIES[normalized] ?? entity;
    },
  );
}

const COURSE_LINK_RE = new RegExp(
  `<a\\b[^>]*href=['"][^'"]*\\/course\\/(${COURSE_CODE_SOURCE})[^'"]*['"][^>]*>([\\s\\S]*?)<\\/a>`,
  "gi",
);

/** The code a course link prints. A mistyped link target must not replace it. */
function linkedCourse(target: string, label: string): string {
  const printed = label.replace(/<[^>]+>/g, "").trim().toUpperCase();
  return COURSE_CODE_ANCHORED.test(printed) ? printed : target.toUpperCase();
}

/** A capital styled apart from the rest of its word: "<strong>E</strong>thics". */
const SPLIT_WORD_RE =
  /(^|[^\p{L}\p{N}])(\p{Lu})(?:<\/?(?:b|em|i|span|strong|u)\b[^>]*>)+(?=\p{Ll})/gu;

/**
 * Converts a fragment of requirement HTML to plain text: course anchors become
 * their bare code, remaining tags are dropped, entities are decoded and the
 * zero-width space used as the calendar's "or" marker is removed.
 */
function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(COURSE_LINK_RE, (_, target: string, label: string) => ` ${linkedCourse(target, label)} `)
      .replace(SPLIT_WORD_RE, "$1$2")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|li|ol|ul|div|tr)\s*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .split(ZERO_WIDTH_SPACE)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Joins a spaced code ("POL 200Y1", "CHM397H 0") and gives slash shorthand its
 * subject ("ITA360H1/ 363H1/371H1"). Nothing here is inferred.
 */
function spellOutCourses(text: string): string {
  return text
    .replace(/\b([A-Z]{3,4}) (\d{2,3}[HY]\d?)\b/g, "$1$2")
    .replace(/\b([A-Z]{3,4}\d{2,3}[HY]) (\d)(?=\s*(?:[,;)\]]|$))/g, "$1$2")
    .replace(
      /\b([A-Z]{3})\d{3}[HY]\d(?:\s*\/\s*\d{3}[HY]\d\b)+/g,
      (list, subject: string) => list.replace(/(\/\s*)(?=\d)/g, `$1${subject}`),
    );
}

const SHORT_CODE_RE = /\b[A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]\b/g;

/** The rest of a sentence about a list of courses, "..., EAS325H, and EAS361Y are counted". */
const CODES_IN_PROSE_RE =
  /^(?:[\s,/]*(?:(?:and|or)\s+)?[A-Z]{3,4}\d{2,3}[HY]\d?)*\s+(?:will|is|are|cannot|recommended)\b/i;

/**
 * Completes codes printed without their campus digit ("CDN307H"). The other
 * codes in the text settle which campus is meant, those of the same subject
 * first. UTSC numbers its own courses differently, so beside those "MAT240H" is
 * either other campus's course.
 */
export function completeCampusDigits(text: string): string {
  const codes = (text.match(COURSE_CODE_GLOBAL) ?? []).filter((code) => !code.endsWith("0"));
  if (codes.length === 0) return text;
  return text.replace(SHORT_CODE_RE, (code, at: number) => {
    // "These do not count: ENG100H", "PHY136H will not be accepted" and "in the
    // same term as ECE361H" are prose.
    if (
      /\bnot\b[^.;]*$|\bas\s+$/i.test(text.slice(0, at)) ||
      CODES_IN_PROSE_RE.test(text.slice(at + code.length))
    ) {
      return code;
    }
    if (/^[A-Z]{4}/.test(code)) return `${code}3`;
    const sameSubject = codes.filter((other) => courseSubject(other) === courseSubject(code));
    const [campus, ...others] = new Set(
      (sameSubject.length ? sameSubject : codes).map((other) => other.slice(-1)),
    );
    return others.length === 0 && campus !== "3" ? code + campus : `(${code}1 / ${code}5)`;
  });
}

/** Makes a course and the number it used to have one choice instead of two requirements. */
function joinFormerCodes(text: string): string {
  const code = `(${COURSE_CODE_SOURCE})`;
  const formerly = "(?:formerly|previously)";
  return text
    // "JPE251H5 and JPE252H5 (formerly JPE250Y5)": one full course became two halves.
    .replace(
      new RegExp(`${code} and ${code} ?\\( ?${formerly} ([A-Z]{3,4}\\d{2,3}Y\\d) ?\\)`, "g"),
      (all, first: string, second: string, former: string) =>
        courseCreditWeight(first) === 0.5 && courseCreditWeight(second) === 0.5
          ? `((${first}, ${second}) / ${former})`
          : all,
    )
    .replace(new RegExp(`${code} ?\\( ?${formerly} ${code} ?\\)`, "g"), "($1 / $2)")
    .replace(new RegExp(`^${code} ?\\( ?${code} ?\\)\\.?$`), "$1 / $2");
}

/** Course codes referenced by a fragment: linked codes plus a bare-text scan. */
function extractCourseCodes(html: string): string[] {
  const linked = [...html.matchAll(COURSE_LINK_RE)].map((match) =>
    linkedCourse(match[1]!, match[2]!),
  );
  // ~200 references across the catalogue are plain text rather than links
  // (mostly UTM/UTSC codes), so union in a text scan.
  const printed = spellOutCourses(htmlToText(html)).match(COURSE_CODE_GLOBAL) ?? [];
  return [...new Set([...linked, ...printed])];
}

/** Finds the index just past the matching close tag for `name` opened at `from`. */
function findBlockEnd(html: string, name: string, from: number): number {
  const re = new RegExp(`<(\\/?)${name}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  let match: RegExpExecArray | null;

  while ((match = re.exec(html)) !== null) {
    if (match[1] === "/") {
      depth -= 1;
      if (depth === 0) return match.index;
    } else if (!match[0].endsWith("/>")) {
      depth += 1;
    }
  }

  return html.length;
}

type ListKind = "decimal" | "alpha" | "bullet";

interface RawBlock {
  html: string;
  /** Which list (if any) this block came from. */
  list: ListKind | null;
  /** 1-based position within a decimal list. */
  ordinal: number | null;
  /** 1-based position of the table this row came from. */
  table?: number;
  /** Text set straight into a wrapper instead of a paragraph. */
  loose?: boolean;
}

const BLOCK_TAG_RE = /<(p|ol|ul|table)\b([^>]*)>/gi;

function listKindFromAttrs(tag: string, attrs: string): ListKind {
  if (tag === "ul") return "bullet";
  return /list-style-type:\s*(?:lower|upper)-(?:alpha|roman)/i.test(attrs)
    ? "alpha"
    : "decimal";
}

/** Contents of each `tags` element in a fragment, e.g. "li" or "td|th". */
function extractElements(inner: string, tags: string): string[] {
  const items: string[] = [];
  const openRe = new RegExp(`<(${tags})\\b[^>]*>`, "gi");
  let match: RegExpExecArray | null;

  while ((match = openRe.exec(inner)) !== null) {
    const start = match.index + match[0].length;
    const end = findBlockEnd(inner, match[1]!, start);
    items.push(inner.slice(start, end));
    openRe.lastIndex = Math.max(end, start);
  }

  return items;
}

/** Text a page sets straight into its wrappers, between paragraphs and lists. */
function looseBlocks(html: string): RawBlock[] {
  return html
    // A heading tag only introduces the rows below it.
    .replace(/<(h[1-6])\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .split(/<\/?div\b[^>]*>/i)
    .filter((piece) => /[\p{L}\p{N}]/u.test(htmlToText(piece)))
    .map((piece) => ({ html: piece, list: null, ordinal: null, loose: true }));
}

/** Splits requirement HTML into ordered paragraph / list-item / table-row blocks. */
function extractBlocks(html: string): RawBlock[] {
  const blocks: RawBlock[] = [];
  let tables = 0;
  let done = 0;
  BLOCK_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  // Wrappers such as div are not matched, so the search descends into them.
  while ((match = BLOCK_TAG_RE.exec(html)) !== null) {
    const tag = (match[1] ?? "").toLowerCase();
    const attrs = match[2] ?? "";
    const start = match.index + match[0].length;
    const end = findBlockEnd(html, tag, start);
    const inner = html.slice(start, end);
    blocks.push(...looseBlocks(html.slice(done, match.index)));
    done = Math.max(end, start);
    BLOCK_TAG_RE.lastIndex = done;

    if (tag === "p") {
      blocks.push({ html: inner, list: null, ordinal: null });
    } else if (tag === "table") {
      tables += 1;
      for (const row of extractElements(inner, "tr")) {
        const cells = extractElements(row, "td|th").filter((cell) => htmlToText(cell));
        blocks.push({ html: cells.join(": "), list: null, ordinal: null, table: tables });
      }
    } else {
      const kind = listKindFromAttrs(tag, attrs);
      for (const [i, item] of extractElements(inner, "li").entries()) {
        blocks.push({ html: item, list: kind, ordinal: kind === "decimal" ? i + 1 : null });
      }
    }
  }

  // A page without any paragraph or list is one block.
  if (blocks.length === 0) return html.trim() ? [{ html, list: null, ordinal: null }] : [];
  return [...blocks, ...looseBlocks(html.slice(done))];
}

const NUMBER_PREFIX_RE = /^\s*(?:<[^>]+>\s*)*(\d{1,2}[a-z]?)[.)]\s/;

/**
 * Splits a paragraph on `<br>`. Numbered clauses are frequently packed into a
 * single `<p>` separated by line breaks, but line breaks are also used for
 * plain wrapping — so a break only starts a new line when the following
 * fragment begins with a clause number.
 */
function splitParagraphLines(html: string): string[] {
  const pieces = html.split(/<br\s*\/?>/gi);
  if (pieces.length <= 1) return [html];

  const lines: string[] = [];

  for (const piece of pieces) {
    if (piece.trim().length === 0) continue;
    if (lines.length === 0 || NUMBER_PREFIX_RE.test(piece)) {
      lines.push(piece);
    } else {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${piece}`;
    }
  }

  return lines.length > 0 ? lines : [html];
}

// ---------------------------------------------------------------------------
// Block classification
// ---------------------------------------------------------------------------

const SECTION_HEADER_RE =
  /^((?:first|second|third|fourth|higher|later|upper|final)\b[^:(]{0,60}?)(?:\s*\((\d+(?:\.\d+)?)\s*(?:credits?|FCEs?)\))?\s*[:*]\s*(?:\((\d+(?:\.\d+)?)\s*(?:credits?|FCEs?)\)\s*:?\s*)?/i;

/** Lead-ins for prose that restates or constrains an already-counted clause. */
const RESTATEMENT_RE =
  /^(?:these\s+\d|the\s+choices\s+in\b|of\s+these\b|the\s+above\b|note\b|notes\b|nb\b)/i;

const ADVISORY_RE =
  /^(?:notes?\s*:|\*|consult\b|students?\s+(?:are|who|with|may|should|must\s+consult|in\s+this\s+program\s+have|cannot|enrolled)|it\s+is\s+the\s+student|transfer\s+credits\b|courses?\s+with\s+a\b|this\s+program\b|we\s+recommend\b|recommended\b|no\s+more\s+than\b|please\b|for\s+(?:more\s+)?information\b|admission\b|the\s+following\s+courses\s+are\s+recommended)/i;

/** Lead-ins whose following `<ul>` bullets are whole alternatives, not a list. */
const ALTERNATIVE_LEAD_RE =
  /\b(?:either|any\s+one\s+of|one\s+of\s+the\s+following)\s*:?\s*$/i;

/** "STA130H1 is also strongly recommended.": advice, not a requirement. */
const RECOMMENDED_RE = new RegExp(
  `^[\\s(]*${COURSE_CODE_SOURCE}(?:\\s*(?:,|/|and|or)\\s*${COURSE_CODE_SOURCE}){0,2}[\\s)]*(?:(?:is|are)\\s+)?(?:(?:also|strongly|highly)\\s+)*recommended(?:\\s+but\\s+not\\s+required)?[\\s.)]*$`,
  "i",
);

/** A note on one course in a list: "MAT133Y1 (70%)/", "CHM135H1 (recommended)". */
const COURSE_NOTE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE})\\s*\\((?:\\d{2}%\\+?|(?:strongly\\s+|highly\\s+)?recommended)\\)`,
  "gi",
);

/** "1.0 credit from A, OR 0.5 credit from B"; "two of the following selections". */
const ALTERNATIVE_QUANTITIES_RE = /\bor\s+\d|\bfollowing\s+selections\b/i;

/** "Any 2 courses (1.0 credit) from A, B": the quantity sits in brackets. */
const COUNTED_CREDITS_RE =
  /\b(?:any\s+)?(?:(?:\d|one|two|three|four)\s+)?courses?\s*\((\d+(?:\.\d+)?)\s*credits?\)\s*(?=from\b(?!\s+Group\b))/gi;

const TOTAL_CREDITS_RE = /^\((\d+(?:\.\d+)?)\s*credits?\b/i;
const LABELLED_TOTAL_RE =
  /^(?:\(?total\s*[:=]|program course requirements:)\s*(\d+(?:\.\d+)?)\s*credits?\b|^total credits:\s*(\d+(?:\.\d+)?)\b/i;
const SUBJECT_CREDITS_RE =
  /^\(?(\d+(?:\.\d+)?)\s+[A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*\s+credits?\b/;
const ADDITIONAL_CREDITS_RE = /^(\d+(?:\.\d+)?) additional credits?\b/i;
const ANY_CREDITS_RE = /(\d+(?:\.\d+)?)\s*credits?\b/i;

/** Archived calendars use full-course equivalents. Keep the original clause
 * wording for display, but give the grammar the same unit in every year. */
function normalizeCreditUnits(text: string): string {
  return text.replace(
    /\b(\d+(?:\.\d+)?)\s*(?:FCEs?|full[- ]courses?(?:[- ]equivalents?| or (?:their )?equivalent)?)\b/gi,
    "$1 credits",
  );
}

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "(MAT148H1, MAT149H1/ MAT137Y1)": two half courses, or the year course that covers both. */
const PAIR_OR_YEAR_RE =
  /\(\s*(([A-Z]{3,4})\d{2,3}H\d)\s*,\s*(\2\d{2,3}H\d)\s*\/\s*(\2\d{2,3}Y\d)\s*(?:\)|(?=;))/g;
const ONE_OR_BOTH_RE = new RegExp(
  `\\bone or both of \\(\\s*(${COURSE_CODE_SOURCE}) and (${COURSE_CODE_SOURCE})\\s*\\)`,
  "gi",
);
const BRACKETED_PAIR_RE = new RegExp(
  `(\\bor |\\[)\\((${COURSE_CODE_SOURCE})\\) and \\((${COURSE_CODE_SOURCE})\\)`,
  "g",
);
/** "POL386Y1, or the combination of POL347H1 and POL386H1" */
const OR_COMBINATION_RE = new RegExp(
  `,?\\s+or the combination of (${COURSE_CODE_SOURCE}) and (${COURSE_CODE_SOURCE})`,
  "g",
);
/**
 * One amount for one list. A second amount in the clause may belong to its own
 * list. "Two courses" is an amount only where every course listed is a half course.
 */
const WORDED_AMOUNT_RE = new RegExp(
  `^(${NUMBER_WORDS.join("|")}) (FCE(?:['’]?s)?|(?:full|half)[- ]courses?(?:[- ]equivalents?)?|courses(?!.*\\dY\\d)) ` +
    `(?=from(?: the following[a-z ]*)?:?[\\s(]*${COURSE_CODE_SOURCE}` +
    "(?!.*\\b(?:FCEs?|full|half|credits?|note)\\b))",
  "i",
);
/** "1.1.0 credit from ...": a clause number that ran into the amount. */
const NUMBERED_AMOUNT_RE = /\b\d\.(?=\d+\.\d+ credits?\b)/g;

/** What separates the items of a list, apart from its slashes and inner brackets. */
const LIST_BREAK_RE = /\s*(?:,\s*(?:(?:and|or)\b)?|\band\b)\s*(?![^()]*\))/g;
/** "(e.g., ECO100Y1, ECO105Y1)": the courses are examples, so any of them will do. */
const EXAMPLES_RE =
  /(?<=\(\s*(?:e\.g\.|for example|such as),?\s*)((?:[A-Z]{3,4}\d{2,3}[HY]\d?|\([^()]*\)|\b(?:and|or)\b|[\s,/])+)(?=\))/gi;
/** "(MUS209H1, MUS211H1, or MUS215H1)". */
const OR_LIST_RE = new RegExp(
  `(?<=\\()((?:(?!\\band\\b)[^();+])*,\\s*or\\s+${COURSE_CODE_SOURCE}(?:(?!\\band\\b)[^();+])*)(?=\\))`,
  "g",
);
/** "HIS494H1 (Gandhi's Global Conversations, JHA394H1 (The Asia Pacific War)". */
const UNCLOSED_TITLE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE}\\s*\\((?:(?!${COURSE_CODE_SOURCE})[^()])+)(?=,\\s*${COURSE_CODE_SOURCE}\\s*\\()`,
  "g",
);

/**
 * Regroups wordings the grammar would misread. Only the parse uses the result:
 * the clause keeps the calendar's own text.
 */
function regroupOptions(text: string): string {
  return text
    .replace(PAIR_OR_YEAR_RE, "(($1, $3)/ $4)")
    .replace(ONE_OR_BOTH_RE, "$1/ $2")
    // "[or (SOCA03Y3) or (SOCA01H3) and (SOCA02H3)]"
    .replace(BRACKETED_PAIR_RE, "$1($2 and $3)")
    .replace(OR_COMBINATION_RE, " or ($1 and $2)")
    .replace(UNCLOSED_TITLE_RE, "$1)")
    .replace(EXAMPLES_RE, (list) => list.replace(LIST_BREAK_RE, "/ "))
    .replace(OR_LIST_RE, (list) => list.replace(LIST_BREAK_RE, "/ "))
    // "1.0 credit at the C-level in VPS courses"
    .replace(/\bat the ([A-D])-level in ([A-Z]{3}) courses\b/g, (_, letter: string, subject: string) =>
      `in ${subject} courses at the ${letter.charCodeAt(0) - 64}00-level`)
    .replace(NUMBERED_AMOUNT_RE, "")
    // "One full-course equivalent from the following list"
    .replace(WORDED_AMOUNT_RE, (_, count: string, unit: string) =>
      `${(NUMBER_WORDS.indexOf(count.toLowerCase()) + 1) * (/^(?:half|courses)/i.test(unit) ? 0.5 : 1)} credits `);
}

/** A Notes list can mix program requirements with advice and exceptions. */
function classifyNote(text: string, hasCourses: boolean): "advisory" | "manual" | "required" {
  // A qualification on a later, optional alternative does not make the
  // preceding requirement conditional ("..., however if desired ...").
  const rule = normalizeCreditUnits(text).split(/,\s*however\b/i, 1)[0]!;
  if (/\b(?:if|unless|for students who|recommended|encouraged)\b/i.test(rule)) return "advisory";
  if (hasCourses && /\b(?:is|are) required for the program\b/i.test(rule)) return "required";

  // Keep unconditional minimums for review. An unrestricted pool here
  // would take courses away from the requirements the minimum qualifies.
  if (!hasCourses && !ANY_CREDITS_RE.test(rule)) return "advisory";
  if (
    /^(?:you|(?:all )?students) (?:need|must|are required) (?:to )?(?:complete|take|earn|obtain|have|a minimum of|at least|\d)/i.test(rule) ||
    /^(?:a minimum of|at least) \d+(?:\.\d+)? credits?\b/i.test(rule) ||
    /^\d+(?:\.\d+)? credits? (?:must be|are required|is required)\b/i.test(rule)
  ) {
    return "manual";
  }
  return "advisory";
}

function isAdvisoryText(text: string, hasCourses: boolean): boolean {
  if (ADVISORY_RE.test(text)) return true;
  if (/^(?:suggested related courses|first year \(recommended\)|we suggest that students|there are no specific requirements for first year\b)/i.test(text)) return true;
  if (/^(?:up to .+? may (?:be substituted|be from other departments|count)|we will accept .+? in lieu of)\b/i.test(text)) return true;
  if (/^.{0,100}\bare not accepted toward any .+ program\.$/i.test(text)) return true;
  if (!hasCourses && /^(?:second|third|fourth)(?: and higher)? years?[^()]*\([^()]*\bcredits?\)\s*:?$/i.test(text)) return true;
  if (RESTATEMENT_RE.test(text)) return true;
  if (RECOMMENDED_RE.test(text)) return true;
  // Prose with neither a course nor a credit figure cannot be a requirement.
  if (!hasCourses && !ANY_CREDITS_RE.test(normalizeCreditUnits(text)) &&
      !SUBJECT_CREDITS_RE.test(text) && !ADDITIONAL_CREDITS_RE.test(text)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Requirement tokenizer
// ---------------------------------------------------------------------------

interface PoolSpec {
  credits: number | null;
  subject?: string;
  subjects?: string[];
  minLevel?: number;
  levels?: number[];
  excludes?: string[];
  /** "SOC317H1 – SOC354H1": first and last course of a numbered run. */
  between?: [string, string];
  description: string;
}

type Token =
  | { k: "course"; code: string }
  | { k: "pool"; pool: PoolSpec }
  | { k: "credits"; credits: number }
  | { k: "from" }
  | { k: "text"; text: string }
  /** `&` is the "including" / "of which" separator: an ANDed subset clause. */
  | { k: "op"; v: ";" | "," | "/" | "&" }
  | { k: "lparen" }
  | { k: "rparen" };

/** `300-level`, `300+ level`, `300-/ 400-level`, `300- or 400-level`. */
const LEVEL_PHRASE_RE =
  /^((?:[1-9]00[\s\-+/,]*(?:or\s+)?)+)-?\s*level(?:s)?\b/i;

interface LevelInfo {
  minLevel?: number;
  levels?: number[];
}

function parseLevelPhrase(prefix: string): LevelInfo {
  const levels: number[] = [];
  for (const match of prefix.matchAll(/[1-9]00/g)) {
    const value = Number.parseInt(match[0], 10);
    if (!levels.includes(value)) levels.push(value);
  }

  if (levels.length === 0) return {};
  // "300+ level" is open-ended; an explicit list is not.
  if (prefix.includes("+")) {
    return { minLevel: Math.min(...levels) };
  }
  return { levels };
}

const SUBJECT_TOKEN_RE = /^[A-Z]{3,4}$/;

/** Consumes a trailing `except A, B and C` exclusion list. */
function matchExclusions(rest: string): { len: number; codes: string[] } | null {
  const bracket = rest.match(/^\s*\(\s*((?:except|excluding)\b[^()]*)\)/i);
  if (bracket) {
    const inner = matchExclusions(bracket[1]!);
    if (inner && !bracket[1]!.slice(inner.len).trim()) {
      return { len: bracket[0].length, codes: inner.codes };
    }
    return null;
  }
  const head = rest.match(/^\s*(?:except|excluding|other\s+than|but\s+not)\b/i);
  if (!head) return null;

  let len = head[0].length;
  const codes: string[] = [];

  // Consume course codes plus the connective punctuation between them, and
  // stop at the first thing that is not part of the exclusion list.
  for (;;) {
    const tail = rest.slice(len);
    const step = tail.match(
      new RegExp(
        `^\\s*(?:(?:and|or|those\\s+listed\\s+in\\s+group\\s+[A-Z]|the\\s+following)\\s*[,/]?\\s*)*(${COURSE_CODE_SOURCE})\\s*[,/]?`,
        "i",
      ),
    );
    if (!step) break;
    const code = step[1];
    if (code !== undefined) codes.push(code.toUpperCase());
    len += step[0].length;
  }

  // Also swallow a trailing "and those listed in Group B" style phrase.
  const trailer = rest
    .slice(len)
    .match(/^\s*(?:and\s+)?those\s+listed\s+in\s+group\s+[A-Z]\b/i);
  if (trailer) len += trailer[0].length;

  return codes.length > 0 || trailer !== null ? { len, codes } : null;
}

/**
 * Matches a "pool" phrase: an open-ended set of courses described by subject
 * and/or level rather than enumerated, e.g. "any 300-/400-level CSC course
 * except CSC369H1" or "additional PHL courses".
 */
function matchPool(rest: string): { len: number; pool: PoolSpec } | null {
  const lead = rest.match(
    /^(?:(?:any|all|additional|other|further|more|remaining)\s+)*/i,
  );
  let len = lead ? lead[0].length : 0;

  let subject: string | undefined;
  let levelInfo: LevelInfo = {};
  let matched = false;

  /** Consumes `[at the] <level phrase>` at the current position, if present. */
  const takeLevel = (): boolean => {
    const atThe = rest.slice(len).match(/^\s*(?:at\s+(?:the\s+)?)?/i);
    const offset = atThe ? atThe[0].length : 0;
    const tail = rest.slice(len + offset);
    const level =
      tail.match(LEVEL_PHRASE_RE) ?? (subject ? tail.match(/^([1-9]00\+)(?!\w)/) : null);
    if (!level) return false;

    levelInfo = parseLevelPhrase(level[1] ?? "");
    len += offset + level[0].length;
    return true;
  };

  // Optional subject before the level, e.g. "CSC 300-level courses".
  const preSubject = rest
    .slice(len)
    .match(/^([A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*)\s*(?=[1-9]00)/);
  if (preSubject?.[1] !== undefined) {
    subject = preSubject[1];
    len += preSubject[0].length;
  }

  if (takeLevel()) {
    matched = true;

    // Optional subject after the level, e.g. "300+ level ECO courses".
    const postSubject = rest.slice(len).match(/^\s+([A-Z]{3,4})\b/);
    const postCode = postSubject?.[1];
    if (
      subject === undefined &&
      postCode !== undefined &&
      SUBJECT_TOKEN_RE.test(postCode)
    ) {
      subject = postCode;
      len += postSubject?.[0].length ?? 0;
    }
  } else if (subject === undefined) {
    // Subject-only pool: "PHL courses", "additional CSC courses".
    const subjectOnly = rest.slice(len).match(
      /^([A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*)(?:\s+courses?\b|(?=\s*\((?:excluding|except)\b))/,
    );
    const code = subjectOnly?.[1];
    if (code !== undefined) {
      subject = code;
      len += subjectOnly?.[0].length ?? 0;
      matched = true;
      // "CSC courses at the 200-/300-/400 level" — the level qualifies it.
      takeLevel();
    }
  }

  if (!matched) return null;

  const trailingCourses = rest.slice(len).match(/^\s+courses?\b/i);
  if (trailingCourses) len += trailingCourses[0].length;

  const excludes = matchExclusions(rest.slice(len));
  if (excludes) len += excludes.len;

  const description = rest.slice(0, len).replace(/\s+/g, " ").trim();

  return {
    len,
    pool: {
      credits: null,
      ...(subject?.includes("/")
        ? { subjects: subject.split(/\s*\/\s*/) }
        : subject !== undefined
          ? { subject }
          : {}),
      ...(levelInfo.minLevel !== undefined ? { minLevel: levelInfo.minLevel } : {}),
      ...(levelInfo.levels !== undefined ? { levels: levelInfo.levels } : {}),
      ...(excludes && excludes.codes.length > 0 ? { excludes: excludes.codes } : {}),
      description,
    },
  };
}

const COURSE_RANGE_RE = new RegExp(`^(${COURSE_CODE_SOURCE})\\s*[-–—]\\s*(${COURSE_CODE_SOURCE})`);

/** ASMAJ1013: `1.0 SOC credit from 300-level "Program-Only" courses (SOC317H1 – SOC354H1; ...)`. */
const PROGRAM_ONLY_RE = new RegExp(
  `^(\\d+(?:\\.\\d+)?) (?:[A-Z]{3} )?credits? from (?:[1-9]00-level )?[^()\\d]*\\bcourses ` +
    `\\( ?(${COURSE_RANGE_RE.source.slice(1)}) ?(?:; ?offerings will vary[^()]*)?\\)\\.?$`,
  "i",
);

/** A run of consecutive courses, "FREB01H3-FREB84H3, except FREB17H3". */
function matchCourseRange(rest: string): { len: number; pool: PoolSpec } | null {
  const match = rest.match(COURSE_RANGE_RE);
  if (!match) return null;
  const [run, first, last] = match as unknown as [string, string, string];
  const subject = courseSubject(first);
  const start = courseNumber(first);
  const end = courseNumber(last);
  if (
    subject === null || subject !== courseSubject(last) || first.slice(-1) !== last.slice(-1) ||
    start === null || end === null || start >= end
  ) return null;

  const comma = rest.slice(run.length).match(/^\s*,?/)![0].length;
  const excludes = matchExclusions(rest.slice(run.length + comma));
  const len = excludes ? run.length + comma + excludes.len : run.length;
  return {
    len,
    pool: {
      credits: null,
      subject,
      between: [first, last],
      ...(excludes?.codes.length ? { excludes: excludes.codes } : {}),
      description: rest.slice(0, len).replace(/\s+/g, " ").trim(),
    },
  };
}

/** Parse a complete subject/level qualifier. A prefix match could silently
 * discard conditions such as a required grade or department approval. */
export function parseCoursePool(qualifier: string): Extract<ProgramReq, { kind: "pool" }> | null {
  const match = matchCourseRange(qualifier) ?? matchPool(qualifier);
  if (!match || match.len !== qualifier.length) return null;
  return { kind: "pool", ...match.pool };
}

const CREDITS_RE =
  /^(?:(?:at\s+least|to\s+a\s+total\s+of|a\s+total\s+of|to|an?\s+additional|a\s+further|up\s+to|any)\s+)*(\d+(?:\.\d+)?)\s*credits?\b/i;

/**
 * "including" / "of which" introduce a constraint on a *subset* of what was
 * just required, rather than an additional requirement. They are ANDed on, but
 * their credits are not added to the clause total (see `creditsForClause`).
 */
const SUBSET_MARKER_RE = /^(?:including|of\s+which|which\s+must\s+include)\b/i;

/**
 * Filler that links a credit quantifier to its option list, e.g. "of courses in
 * total selected from among the following groups:". Matched case-sensitively so
 * capitalised content ("Group A:", "Any 300-level ...") is never swallowed.
 */
const FROM_FILLER_RE =
  /^(?:selected|chosen|taken|from|of|in|among|amongst|the|following|list|lists|groups?|courses?|total|these|below|credit|credits)\b/;

/**
 * "2.0 credits to be chosen among the FRE courses in Teaching and Learning:
 * FRE325H5, ..." (ERSPE1092). The label only names the list after its colon, so
 * it must not be read as a choice of any FRE course.
 */
const LIST_LABEL_RE = new RegExp(`^to be chosen [^:;()]*(?=:\\s*${COURSE_CODE_SOURCE})`);

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let buffer: string[] = [];
  let depth = 0;

  const flush = (): void => {
    const joined = buffer.join(" ").replace(/\s+/g, " ").trim();
    if (joined.length > 0 && /[a-z0-9]/i.test(joined)) {
      tokens.push({ k: "text", text: joined });
    }
    buffer = [];
  };

  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(" || ch === "[") {
      flush();
      tokens.push({ k: "lparen" });
      depth += 1;
      i += 1;
      continue;
    }

    if (ch === ")" || ch === "]") {
      if (depth === 0) {
        // "ENGC78H3)/FLMC78H3" is missing its opening bracket. The list goes on.
        if (/[A-Z]{3,4}\d{2,3}(?:[HY]\d)?\s*$/.test(text.slice(0, i))) {
          i += 1;
          continue;
        }
        if (!/\w/.test(text.slice(i))) break;
        // "I) HIS476Y1 and a seminar; or II) ..." labels parts of a sentence.
        const label = buffer.pop() ?? "";
        flush();
        tokens.push({ k: "text", text: label + text.slice(i) });
        break;
      }
      depth -= 1;
      flush();
      tokens.push({ k: "rparen" });
      i += 1;
      continue;
    }

    if (ch === "/" || ch === "," || ch === ";") {
      flush();
      tokens.push({ k: "op", v: ch });
      i += 1;
      continue;
    }

    if (ch === ":") {
      flush();
      i += 1;
      continue;
    }

    const rest = text.slice(i);

    const range = matchCourseRange(rest);
    if (range) {
      flush();
      tokens.push({ k: "pool", pool: range.pool });
      i += range.len;
      continue;
    }

    const course = rest.match(new RegExp(`^${COURSE_CODE_SOURCE}`));
    if (course) {
      flush();
      tokens.push({ k: "course", code: course[0] });
      i += course[0].length;
      continue;
    }

    const credits = rest.match(CREDITS_RE);
    if (credits?.[1] !== undefined) {
      flush();
      tokens.push({ k: "credits", credits: Number.parseFloat(credits[1]) });
      i += credits[0].length;
      continue;
    }

    // A credit quantifier is followed by connective filler before its options.
    const lastToken = tokens[tokens.length - 1];
    if (
      buffer.length === 0 &&
      (lastToken?.k === "credits" || lastToken?.k === "from")
    ) {
      const filler = rest.match(FROM_FILLER_RE);
      if (filler) {
        if (lastToken.k !== "from") tokens.push({ k: "from" });
        i += filler[0].length;
        continue;
      }
      const label = rest.match(LIST_LABEL_RE);
      if (label) {
        tokens.push({ k: "text", text: label[0] });
        i += label[0].length;
        continue;
      }
    }

    const subset = rest.match(SUBSET_MARKER_RE);
    if (subset) {
      flush();
      tokens.push({ k: "op", v: "&" });
      i += subset[0].length;
      continue;
    }

    const pool = matchPool(rest);
    if (pool) {
      flush();
      tokens.push({ k: "pool", pool: pool.pool });
      i += pool.len;
      continue;
    }

    // Bare connectives between requirement items.
    const connective = rest.match(/^(and\/or|and|or|plus)\b/i);
    if (connective) {
      const word = (connective[1] ?? "").toLowerCase();
      const previous = tokens[tokens.length - 1];
      const followsItem =
        buffer.length === 0 &&
        (previous?.k === "course" ||
          previous?.k === "pool" ||
          previous?.k === "rparen");

      if (followsItem) {
        tokens.push({ k: "op", v: word === "and" || word === "plus" ? "," : "/" });
        i += connective[0].length;
        continue;
      }
    }

    const word = rest.match(/^[^\s/,;:()[\]]+/);
    if (word) {
      buffer.push(word[0]);
      i += word[0].length;
    } else {
      i += 1;
    }
  }

  flush();
  return tokens;
}

// ---------------------------------------------------------------------------
// Requirement parser
// ---------------------------------------------------------------------------

/**
 * Words that are pure list scaffolding. A text leaf built only from these
 * carries no requirement information (e.g. "Group A", "must be", "and/or"), so
 * it is dropped rather than kept as an unparsed leaf.
 */
const SCAFFOLD_WORDS = new Set([
  "a", "above", "all", "among", "amongst", "an", "and", "any", "are", "as",
  "at", "be", "below", "both", "by", "can", "choose", "chosen", "complete",
  "completed", "completion", "course", "courses", "credit", "credits", "each",
  "eg", "either", "listed", "neither",
  "etc", "follow", "following", "follows", "for", "four", "from", "group",
  "groups", "ie", "in", "include", "included", "includes", "including", "is",
  "least", "level", "levels", "list", "lists", "may", "more", "must", "no",
  "not", "of", "one", "or", "other", "others", "out", "per", "plus", "select",
  "selected", "take", "taken", "than", "that", "the", "these", "this", "those",
  "three", "to", "total", "two", "up", "which", "will", "with", "year", "years",
]);

function isJunkText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 3) return true;

  const words = trimmed
    .toLowerCase()
    .replace(/[^a-z\s]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0);

  if (words.length === 0) return true;
  // Single letters are list labels ("Group B", "a)"), never course content.
  return words.every((word) => word.length === 1 || SCAFFOLD_WORDS.has(word));
}

class ReqParser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(
    tokens: Token[],
    /** Whether a second "N credits from" adds to the first or replaces it. */
    private readonly quantitiesAddUp = true,
  ) {
    this.tokens = tokens;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private atEnd(): boolean {
    const token = this.peek();
    return token === undefined || token.k === "rparen";
  }

  private atSegmentEnd(): boolean {
    const token = this.peek();
    if (token === undefined || token.k === "rparen") return true;
    return token.k === "op" && (token.v === ";" || token.v === "&");
  }

  /** Is there another credit quantifier ahead at this bracket depth? */
  private hasCreditsAhead(): boolean {
    let depth = 0;
    for (let i = this.pos; i < this.tokens.length; i += 1) {
      const token = this.tokens[i]!;
      if (token.k === "lparen") depth += 1;
      else if (token.k === "rparen") {
        if (depth === 0) return false;
        depth -= 1;
      } else if (depth === 0 && token.k === "credits") return true;
    }
    return false;
  }

  /** `;` / "including"-separated segments, ANDed together. */
  parseSequence(optionMode = false): ProgramReq {
    const parts: ProgramReq[] = [this.parseList(optionMode)];

    while (!this.atEnd()) {
      const token = this.peek();
      if (token?.k === "op" && (token.v === ";" || token.v === "&")) {
        this.next();
        const next = this.parseList(optionMode);
        const prior = parts.at(-1);
        // "including" checks credits within the preceding selection. Only
        // combine a plain level minimum with a known set of eligible courses.
        if (
          token.v === "&" &&
          prior &&
          next.kind === "pool" &&
          next.credits !== null &&
          !next.subject &&
          !next.subjects &&
          !next.excludes
        ) {
          const level =
            next.minLevel ?? (next.levels?.length === 1 ? next.levels[0] : undefined);
          const choice = asCreditChoice(prior);
          if (level && choice && next.credits <= choice.credits) {
            parts[parts.length - 1] = {
              ...choice,
              minimums: [
                ...(choice.minimums ?? []),
                { level, credits: next.credits, exact: next.minLevel === undefined },
              ],
            };
            continue;
          }
        }
        parts.push(next);
        continue;
      }
      break;
    }

    return combine("allOf", parts);
  }

  /**
   * A comma-separated list. Commas mean AND, except inside an option list
   * introduced by a credit quantifier ("1.0 credit from: A, B, C") where they
   * enumerate alternatives.
   */
  private parseList(optionMode: boolean): ProgramReq {
    return combine(optionMode ? "oneOf" : "allOf", this.parseListParts(optionMode));
  }

  private parseListParts(optionMode: boolean): ProgramReq[] {
    const parts: ProgramReq[] = [];

    while (!this.atSegmentEnd()) {
      // "0.5 credit from: A / B 0.5 credit from: C" is two requirements, not a
      // second one inside the options of the first.
      if (optionMode && this.startsNewRequirement(parts[parts.length - 1])) break;

      parts.push(this.parseOr(optionMode));

      const separator = this.peek();
      if (separator?.k === "op" && separator.v === ",") {
        this.next();
        continue;
      }
      if (separator?.k === "op") break;
      if (separator === undefined || separator.k === "rparen") break;
      // Adjacent items with no separator: keep consuming the same list.
    }

    return mergeDanglingCredits(parts);
  }

  private startsNewRequirement(previous: ProgramReq | undefined): boolean {
    return (
      this.quantitiesAddUp &&
      previous !== undefined &&
      previous.kind !== "text" &&
      previous.kind !== "pool" &&
      this.peek()?.k === "credits" &&
      this.tokens[this.pos + 1]?.k === "from"
    );
  }

  /** A `/`-joined OR chain. */
  private parseOr(optionMode: boolean): ProgramReq {
    const parts: ProgramReq[] = [this.parsePrimary(optionMode)];

    for (;;) {
      const token = this.peek();
      if (token?.k === "op" && token.v === "/") {
        this.next();
        parts.push(this.parsePrimary(optionMode));
        continue;
      }
      break;
    }

    // Outside an explicit credit basket, "A / B or any other ... course"
    // gives the singular pool the same weight as its named alternatives.
    if (
      !optionMode &&
      parts.some((item) => item.kind === "pool") &&
      parts.every((item) => item.kind === "course" || item.kind === "pool")
    ) {
      const named = parts.filter((item) => item.kind === "course");
      const weight = creditsForReq(combine("oneOf", named));
      for (const item of parts) {
        if (
          item.kind === "pool" &&
          item.credits === null &&
          /\bcourse$/i.test(item.description)
        ) {
          item.credits = weight;
        }
      }
    }
    return combine("oneOf", parts);
  }

  private parsePrimary(optionMode: boolean): ProgramReq {
    const token = this.next();

    if (token === undefined) return { kind: "text", text: "" };

    if (token.k === "lparen") {
      // Parentheses always reset to AND semantics for their contents.
      const inner = this.parseSequence(false);
      if (this.peek()?.k === "rparen") this.next();
      return inner;
    }

    if (token.k === "course") return { kind: "course", code: token.code };

    if (token.k === "pool") return { kind: "pool", ...token.pool };

    if (token.k === "credits") return this.parseQuantified(token.credits);

    if (token.k === "from") {
      // A stray marker with no quantifier: parse the rest as alternatives.
      return this.parseList(true);
    }

    if (token.k === "text") return { kind: "text", text: token.text };

    // Stray operator or close paren.
    return { kind: "text", text: "" };
  }

  /**
   * A credit quantifier and the thing it quantifies:
   * - followed by a pool  -> that pool, with the credit target attached
   * - followed by options -> `chooseCredits`
   */
  private parseQuantified(credits: number): ProgramReq {
    const hadFromMarker = this.peek()?.k === "from";
    if (hadFromMarker) this.next();

    // Skip a stray comma between the quantifier and its options.
    const afterMarker = this.peek();
    if (afterMarker?.k === "op" && afterMarker.v === ",") this.next();

    const token = this.peek();

    const next = this.tokens[this.pos + 1];
    if (token?.k === "pool" && !(next?.k === "op" && next.v === "/")) {
      this.next();
      return { kind: "pool", ...token.pool, credits };
    }

    if (token === undefined || token.k === "rparen" || token.k === "op") {
      return { kind: "chooseCredits", credits, from: [] };
    }

    const from: ProgramReq[] = [];

    for (;;) {
      const parts = this.parseListParts(true);
      // "1.0 credit from A/B, C/D" requires one choice per group when
      // the groups' unambiguous weights exhaust the stated quantity.
      if (
        !from.length &&
        this.atEnd() &&
        parts.length > 1 &&
        parts.every((part) => part.kind === "oneOf")
      ) {
        const groups = combine("allOf", parts);
        if (creditsForReq(groups) === credits) return groups;
      }
      from.push(...flattenOptions(combine("oneOf", parts)));

      // "N credits from the following groups: Group A: ...; Group B: ..." —
      // the option list continues past `;` until the next credit quantifier.
      const separator = this.peek();
      if (
        hadFromMarker &&
        separator?.k === "op" &&
        separator.v === ";" &&
        !this.hasCreditsAhead()
      ) {
        this.next();
        continue;
      }
      break;
    }

    if (from.length === 0) {
      return { kind: "chooseCredits", credits, from: [] };
    }

    // A lone unquantified pool is better expressed as a credit-targeted pool.
    const only = from[0];
    if (from.length === 1 && only?.kind === "pool" && only.credits === null) {
      return { ...only, credits };
    }

    return { kind: "chooseCredits", credits, from };
  }
}

function asCreditChoice(req: ProgramReq | null): Extract<ProgramReq, { kind: "chooseCredits" }> | null {
  if (!req) return null;
  if (req.kind === "pool" && req.credits !== null && isPoolConstrained(req)) {
    return { kind: "chooseCredits", credits: req.credits, from: [{ ...req, credits: null }] };
  }
  if (req.kind === "chooseCredits" && req.from.length > 0 &&
      req.from.every((item) => item.kind === "course" || item.kind === "pool")) {
    return req;
  }
  return null;
}

/**
 * Rewrites `<description text>, N credits` (a quantifier with no option list)
 * into a described pool, e.g. "Additional philosophy courses, to a total of 4.0
 * credits" becomes a 4.0-credit pool described by the preceding phrase.
 */
function mergeDanglingCredits(parts: ProgramReq[]): ProgramReq[] {
  const merged: ProgramReq[] = [];

  for (const part of parts) {
    const previous = merged[merged.length - 1];
    if (
      part.kind === "chooseCredits" &&
      part.from.length === 0 &&
      previous?.kind === "text" &&
      !isJunkText(previous.text)
    ) {
      merged[merged.length - 1] = {
        kind: "pool",
        credits: part.credits,
        description: previous.text,
      };
      continue;
    }
    merged.push(part);
  }

  return merged;
}

function combine(
  kind: "allOf" | "oneOf",
  parts: ProgramReq[],
): ProgramReq {
  const items = parts.filter(
    (part) => !(part.kind === "text" && isJunkText(part.text)),
  );

  if (items.length === 0) return { kind: "text", text: "" };
  if (items.length === 1) return items[0]!;

  // Flatten same-kind nesting so the tree stays shallow and comparable.
  const flat: ProgramReq[] = [];
  for (const item of items) {
    if (item.kind === kind) {
      flat.push(...item.items);
    } else {
      flat.push(item);
    }
  }

  return { kind, items: dedupe(flat) };
}

function dedupe(items: ProgramReq[]): ProgramReq[] {
  const seen = new Set<string>();
  const result: ProgramReq[] = [];

  for (const item of items) {
    if (item.kind === "course") {
      if (seen.has(item.code)) continue;
      seen.add(item.code);
    }
    result.push(item);
  }

  return result;
}

/** Flattens a parsed option list into the leaves of a `chooseCredits.from`. */
function flattenOptions(req: ProgramReq): ProgramReq[] {
  const out: ProgramReq[] = [];

  const walk = (node: ProgramReq): void => {
    if (node.kind === "oneOf") {
      for (const item of node.items) walk(item);
      return;
    }
    if (node.kind === "text") {
      if (!isJunkText(node.text)) out.push(node);
      return;
    }
    out.push(node);
  };

  walk(req);
  return out;
}

function containsTextLeaf(req: ProgramReq): boolean {
  switch (req.kind) {
    case "text":
      return true;
    case "allOf":
    case "oneOf":
      return req.items.some(containsTextLeaf);
    case "chooseCredits":
      return req.from.some(containsTextLeaf);
    default:
      return false;
  }
}

/**
 * Whether a requirement carries anything actionable. A credit quantifier whose
 * options are all unparsed prose ("2.0 credits arranged with the coordinator")
 * is not structured — we cannot say which courses would satisfy it.
 */
function hasStructure(req: ProgramReq): boolean {
  switch (req.kind) {
    case "course":
      return true;
    case "pool":
      // Either a matchable constraint or at least a credit target.
      return isPoolConstrained(req) || req.credits !== null;
    case "chooseCredits":
      return req.from.some(hasStructure);
    case "allOf":
    case "oneOf":
      return req.items.some(hasStructure);
    case "coverage":
      return true;
    case "text":
      return false;
  }
}

/** Credit weight a clause contributes, when it can be derived unambiguously. */
function creditsForReq(req: ProgramReq): number | null {
  switch (req.kind) {
    case "course":
      return courseCreditWeight(req.code);
    case "chooseCredits":
      return req.credits;
    case "pool":
      return req.credits;
    case "allOf": {
      let total = 0;
      for (const item of req.items) {
        const value = creditsForReq(item);
        if (value === null) return null;
        total += value;
      }
      return round2(total);
    }
    case "oneOf": {
      // Only unambiguous when every alternative is worth the same.
      let value: number | null = null;
      for (const item of req.items) {
        const current = creditsForReq(item);
        if (current === null) return null;
        if (value === null) value = current;
        else if (value !== current) return null;
      }
      return value;
    }
    case "coverage":
    case "text":
      return null;
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The most a program can be worth: an honours degree. */
const DEGREE_CREDITS = 20;

const BRACKETED_TOTAL_RE =
  /\((?:(?:a )?total of |no more than )?(\d+(?:\.\d+)?) credits?(?: in total)?\)/gi;

/**
 * The total a clause prints beside its courses, as a label ("Core courses (1.5
 * credits): A and B") or at the end ("A and B (total of 1.0 credit)"). It says
 * what the listed courses add up to, or how much of the list to take.
 */
function printedTotal(text: string, sum: number): number | null {
  const plain = normalizeCreditUnits(text);
  const [total, ...others] = plain.matchAll(BRACKETED_TOTAL_RE);
  if (!total || others.length) return null;
  const credits = Number(total[1]);
  const before = plain.slice(0, total.index);
  if (ANY_CREDITS_RE.test(before)) return null;
  if (!COURSE_CODE_IN_TEXT.test(before)) return /[a-z]/i.test(before) ? credits : null;
  // `sum` counts the printed amount too. If the courses are worth less than it,
  // it is the heading of the rows below: "TRN250Y1 Year 3 (2 FCEs)".
  const closes = /^\.?$/.test(plain.slice(total.index + total[0].length).trim());
  return closes && credits <= sum - credits ? credits : null;
}

/**
 * Credits a clause contributes. Normally `creditsForReq`, except when the
 * clause prints its own total, or uses "including" / "of which": those name a
 * *subset* of the credits already required, so the clause is worth the largest
 * component rather than the sum ("4.0 credits, including 1.0 credit at the 300+
 * level" is 4.0).
 */
function creditsForClause(req: ProgramReq, text: string): number | null {
  const additional = text.match(ADDITIONAL_CREDITS_RE) ?? text.match(SUBJECT_CREDITS_RE);
  if (additional && req.kind === "text" && !/\beach\b/i.test(text)) {
    return Number(additional[1]);
  }
  if (
    req.kind === "allOf" &&
    req.items[0]?.kind === "text" &&
    (req.items.length === 2 || ANY_CREDITS_RE.test(normalizeCreditUnits(text))) &&
    text.startsWith(req.items[0].text + ":")
  ) {
    req = combine("allOf", req.items.slice(1));
  }
  if (req.kind === "allOf" && SUBSET_TEXT_RE.test(text)) {
    let max: number | null = null;
    for (const item of req.items) {
      const value = creditsForReq(item);
      if (value === null) continue;
      if (max === null || value > max) max = value;
    }
    return max;
  }

  const sum = creditsForReq(req);
  if (sum === null || req.kind !== "allOf") return sum;
  return printedTotal(text, sum) ?? sum;
}

const SUBSET_TEXT_RE = /\b(?:including|of\s+which|which\s+must\s+include)\b/i;

// ---------------------------------------------------------------------------
// Completion-requirements parser
// ---------------------------------------------------------------------------

/**
 * Parses `field_completion_requirements.value` into sections of clauses.
 *
 * Conventions recognised (see the module docstring for caveats):
 * - A leading fully-parenthesised `(N.N credits ...)` paragraph is the total.
 * - `<em>First year</em> (2.5 credits):` style lines open a section.
 * - `1.` `2.` prefixes (in paragraphs, after `<br>`, or as plain `<ol>` items)
 *   delimit requirement clauses.
 * - `<ol style="list-style-type: lower-alpha">` items and "Note"-style prose
 *   are advisory.
 * - `<ul>` bullets attach to the preceding clause (they enumerate its groups
 *   or restate its constraints) rather than becoming clauses of their own.
 * - A table row is a clause, unless another clause picks "from Table N". Then
 *   its courses are that clause's options.
 * - Within a clause: `;` and `,` are AND, `/` is OR, `( ... )` groups an AND
 *   pair acting as one alternative.
 */
export function parseCompletionRequirements(
  rawHtml: string,
): ProgramCompletion {
  const sections: ProgramReqSection[] = [];
  let current: ProgramReqSection | null = null;
  let totalCredits: number | null = null;

  const ensureSection = (): ProgramReqSection => {
    if (current === null) {
      current = { label: null, credits: null, clauses: [] };
      sections.push(current);
    }
    return current;
  };

  // Below the rules that pick from a table, a note set apart is a row of its own.
  const html = /<table\b/i.test(rawHtml)
    ? rawHtml.replace(/(?:<br\s*\/?>\s*){2,}(?=(?:<[^>]+>\s*)*note\s*:)/gi, "</p><p>")
    : rawHtml;
  const blocks = extractBlocks(html);
  let blockIndex = 0;
  /** How many `<ul>` bullets have been merged into the current clause. */
  let bulletCount = 0;
  /** Whether those bullets are whole alternatives (decided by the lead-in). */
  let bulletsAreAlternatives = false;
  let noteList = false;
  let referenceSection = false;

  const tableRows = new Map<ProgramClause, number>();

  for (const [position, block] of blocks.entries()) {
    const lines = block.list === null && !block.table
      ? splitParagraphLines(block.html)
      : [block.html];

    for (const lineHtml of lines) {
      blockIndex += 1;
      let text = htmlToText(lineHtml);
      if (text.length === 0) continue;

      const courses = extractCourseCodes(lineHtml);
      // Only the list immediately following a Notes heading belongs to it.
      if (block.list === "decimal" && block.ordinal === 1) {
        noteList = /^(?:important )?notes?\s*:\s*$/i.test(current?.clauses.at(-1)?.text ?? "");
      } else if (block.list !== "decimal") {
        noteList = false;
      }
      if (/^(?:suggested related courses\s*:|substitutions:\s*$|although thematic streams are not an official program requirement)/i.test(text) ||
          /\bsubstitutions:\s*$/i.test(current?.clauses.at(-1)?.text ?? "")) {
        referenceSection = true;
      } else if (SECTION_HEADER_RE.test(text) || /^required courses\s*:/i.test(text)) {
        referenceSection = false;
      }

      // A calendar can introduce the program with a paragraph of prose
      // before stating its parenthesized total.
      let summary = false;
      const labelled = text.match(LABELLED_TOTAL_RE);
      if (labelled) {
        totalCredits = Number(labelled[1] ?? labelled[2]);
        summary = !courses.length;
      }
      // A subject can intervene between the quantity and "credits". A
      // following level minimum is not the program total.
      let levelMinimum = false;
      const subjectTotal = blockIndex === 1 && text.match(SUBJECT_CREDITS_RE);
      if (subjectTotal && /^(?:\(|.*\bincluding\b)/i.test(text)) {
        totalCredits = Number(subjectTotal[1]);
        summary = !courses.length && (text.startsWith("(") || /\bas follows\b/i.test(text) ||
          /\bcourses must fulfill? the following requirements/i.test(rawHtml));
        // Keep a minimum across the courses listed below in its original
        // slot for manual review, without awarding the subject total again.
        levelMinimum = summary && /\b[1-9]00(?:\+|[- ]*levels?\b)/i.test(text);
      }
      if (
        block.list === null &&
        totalCredits === null &&
        (blockIndex === 1 ||
          sections.every((section) => section.clauses.every((clause) => clause.advisory)))
      ) {
        const normalized = normalizeCreditUnits(text);
        const total = normalized.match(TOTAL_CREDITS_RE);
        if (total?.[1] !== undefined) {
          totalCredits = Number.parseFloat(total[1]);
          summary = /^\([^()]*(?:\([^()]*\)[^()]*)*\)[.:]?$/.test(text);
          // Only drop the exact first-line form we already skipped. Totals
          // with legacy units or punctuation keep their saved clause slots.
          if (summary && blockIndex === 1 && TOTAL_CREDITS_RE.test(text) && text.endsWith(")")) {
            continue;
          }
        }
        // Keep a standalone total as a note in its original slot. This keeps
        // persisted section.clause keys stable and avoids claiming courses
        // for program-wide level minimums a second time.
        const plain = normalized.match(/^(\d+(?:\.\d+)?)\s*credits?\b(?:\s*,?\s*including\b.*|\s*\(total\)|\s*specified as follows|\s*are required)?[.:]?$/i);
        if (plain && courses.length === 0 && (blocks.length > 1 || lines.length > 1)) {
          totalCredits = Number(plain[1]);
          summary = true;
        }
      }

      // Bullets belong to the clause they follow: they enumerate its groups or
      // its alternatives rather than forming clauses of their own.
      if (block.list === "bullet") {
        const target = current?.clauses[current.clauses.length - 1];
        if (target !== undefined) {
          // A lead-in like "Completion of either" makes each bullet a whole
          // alternative, so parenthesise them and join with OR. Otherwise the
          // bullets extend the clause's list (Group A / Group B / ...).
          // Decided from the original lead-in, before it grows with bullets.
          if (bulletCount === 0) {
            bulletsAreAlternatives = ALTERNATIVE_LEAD_RE.test(target.text);
          }
          const alternatives = bulletsAreAlternatives;
          const piece = alternatives ? `(${text.replace(/\s+or\s*$/i, "")})` : text;
          const separator = alternatives && bulletCount > 0 ? " / " : " ";

          target.text = `${target.text}${separator}${piece}`
            .replace(/\s+/g, " ")
            .trim();
          bulletCount += 1;

          target.courses = [...new Set([...target.courses, ...courses])];

          // The lead-in alone may have looked advisory ("Completion of either"
          // has no courses); re-judge now that the bullets are attached.
          target.advisory = referenceSection || isAdvisoryText(
            target.text,
            target.courses.length > 0,
          );
          target.req = target.advisory ? null : reparseClause(target.text);
          if (target.req) target.courses = withCompletedCodes(target.courses, target.text);
          target.credits =
            target.req === null
              ? null
              : creditsForClause(target.req, target.text);
          continue;
        }
      }

      // "Economics: 7.0 credits" loose above a numbered list names its section.
      const part = block.loose && blocks[position + 1]?.ordinal === 1 &&
        text.match(/^([^:()\d]{1,60}):\s*(\d+(?:\.\d+)?) credits?\b\.?(.*)$/i);
      if (part && !courses.length) {
        current = { label: part[1]!, credits: Number(part[2]), clauses: [] };
        sections.push(current);
        if (!part[3]) continue;
        // What the credits must include stays a row for the student to check.
        text = text.slice(part[1]!.length + 1).trim();
        levelMinimum = true;
      }

      // Section headers.
      if (block.list === null) {
        const header = text.match(SECTION_HEADER_RE);
        if (header) {
          const label = (header[1] ?? "").trim();
          const creditText = header[2] ?? header[3];
          current = {
            label: label.length > 0 ? label : null,
            credits:
              creditText !== undefined ? Number.parseFloat(creditText) : null,
            clauses: [],
          };
          sections.push(current);
          text = text.slice(header[0].length).trim();
          if (text.length === 0) continue;
        }
      }

      // Clause numbering.
      let index: string | null = null;
      const numbered = text.match(/^(\d{1,2}[a-z]?)(?:\.(?!\d)|\))\s*/);
      if (numbered?.[1] !== undefined) {
        index = numbered[1];
        text = text.slice(numbered[0].length).trim();
      } else if (block.list === "decimal" && block.ordinal !== null) {
        index = String(block.ordinal);
      }

      const note = noteList ? classifyNote(text, courses.length > 0) : null;
      const manual = levelMinimum || note === "manual";
      const advisory =
        referenceSection || block.list === "alpha" ||
        (!manual && (summary || note === "advisory" || isAdvisoryText(text, courses.length > 0)));

      const req: ProgramReq | null = advisory
        ? null
        : manual ? { kind: "text", text } : reparseClause(text);

      bulletCount = 0;
      const clause: ProgramClause = {
        index,
        text,
        req,
        credits: req && !manual ? creditsForClause(req, text) : null,
        courses: req && !manual ? withCompletedCodes(courses, text) : courses,
        advisory,
      };
      ensureSection().clauses.push(clause);
      if (block.table) tableRows.set(clause, block.table);
    }
  }

  const clauses = sections.flatMap((section) => section.clauses);
  const opening = normalizeCreditUnits(htmlToText(rawHtml));
  const variable = /^\(?\d+(?:\.\d+)?\s*(?:[-–—]|to|or)\s*\d+(?:\.\d+)? credits?\b/i.test(opening);
  // A year, elective group or parent degree can be the first credit figure.
  // Use only explicit program totals. Ranges depend on a student's choices.
  if (variable) {
    totalCredits = null;
  } else if (totalCredits === null) {
    const explicit = opening.match(
      /^(?:required courses\s*\(|specialist program:\s*\(|(?:students (?:must )?complete (?:a total of )?|a total of )|(?:requirements: )?the minor program requires |completion of the program requires |this focus requires (?:the )?completion of |completion of the focus in [^:]+? requires the following )(\d+(?:\.\d+)?) credits?\b/i,
    );
    const singleTarget = opening.match(/^(\d+(?:\.\d+)?) credits?(?: chosen from those listed below|,?\s+including\b)/i);
    const certificate = opening.match(/^A Certificate .*?Students must complete (\d+(?:\.\d+)?) credits?\b/i);
    const amount = explicit?.[1] ?? singleTarget?.[1] ?? certificate?.[1];
    if (amount) totalCredits = Number(amount);
  }

  // Biological Physics publishes the common core and stream separately.
  const core = opening.match(/^Core Biological Physics Courses \(([\d.]+) credits\)/i);
  const stream = opening.match(/Additional (?:Courses|Requirements) for the [^()]+ Stream \(([\d.]+) credits\)/i);
  if (core && stream) totalCredits = Number(core[1]) + Number(stream[1]);

  // Preserve the original clause keys for saved checks. A heading is not
  // another pool of credits on top of the courses listed underneath it.
  if (clauses.some((c) => !c.advisory && c.courses.length)) {
    for (const [i, clause] of clauses.entries()) {
      if (clause.courses.length || clause.advisory) continue;
      const text = normalizeCreditUnits(clause.text);
      if (
        /^(?:required courses|elective courses|core biological physics courses|additional (?:courses|requirements) for the [^()]+ stream|specialist program:)\s*\([\d.]+ credits?[^()]*\)[:.]?$/i.test(text) ||
        /^(?:this focus requires (?:the )?completion of|completion of the program requires|completion of the focus in [^:]+? requires the following) [\d.]+ credits?\b/i.test(text) ||
        (i === 0 && (variable || /^(?:students must complete )?a total of [\d.]+ credits?\b/i.test(text)))
      ) markAsReference(clause);
    }
  }
  for (const [i, clause] of clauses.entries()) {
    if (/^Most students will complete the [\d.]+ credits from Group A\./i.test(clause.text)) {
      markAsReference(clause);
    }
    // History publishes two mutually exclusive pathways. The order of the
    // thesis courses and eligibility of methodology courses need manual review.
    if (/^1\.0 credit from one of the following pathways below:/i.test(clause.text)) {
      const thesis = clauses[i + 1];
      const coursework = clauses[i + 2];
      if (thesis?.text.startsWith("a) Thesis Option:") && coursework?.text.startsWith("b) Coursework option:")) {
        markAsReference(thesis);
        markAsReference(coursework);
      }
    }
  }
  resolveTables(clauses, tableRows);
  resolveReferences(clauses);
  if (totalCredits === null && !variable) {
    const mandatory = clauses.filter((clause) => !clause.advisory);
    const only = mandatory.length === 1 ? mandatory[0]?.req : null;
    if (only?.kind === "chooseCredits") totalCredits = only.credits;
  }
  // What a list of electives adds up to is not what the student has to earn. A
  // clause is such a list if it is worth more than the program (or than a degree,
  // if the page has no total), or if it follows "The following clusters of
  // courses are neither mutually exclusive nor meant to limit choice"
  // (ASMAJ2745). Those clusters end at the next numbered rule or stated amount.
  for (const section of sections) {
    let suggestions = false;
    for (const clause of section.clauses) {
      if (clause.index !== null || ANY_CREDITS_RE.test(normalizeCreditUnits(clause.text))) suggestions = false;
      if (suggestions || (totalCredits ?? DEGREE_CREDITS) < (clause.credits ?? 0)) clause.credits = null;
      suggestions ||= /\bfollowing clusters of courses are [^.]*\bnor meant to limit choice\b/i.test(clause.text);
    }
  }
  const confidence = scoreConfidence(sections);
  return {
    rawHtml,
    totalCredits,
    sections,
    confidence: variable && confidence === "full" ? "partial" : confidence,
  };
}

function markAsReference(clause: ProgramClause): void {
  clause.advisory = true;
  clause.credits = null;
  clause.req = null;
}

/**
 * "At least 0.5 credit at the A- or B-level, from the list of electives in
 * Table 1 below" (SCCER1010 and SCCER1050, the only pages with such tables).
 */
const TABLE_CHOICE_RE =
  /^(?:at least )?(\d+(?:\.\d+)?) credits?(?: at the ([^.,;:]+)-level)?,? from [^.,;:]*\btable (\d+)(?: below)?\s*\.?$/i;

/**
 * A clause can pick from a table elsewhere on the page. Its rows are then the
 * options of that clause and not requirements of their own.
 */
function resolveTables(clauses: ProgramClause[], tableRows: Map<ProgramClause, number>): void {
  const referenced = new Set<number>();
  for (const clause of clauses) {
    if (clause.advisory || tableRows.has(clause)) continue;
    for (const match of clause.text.matchAll(/\btable (\d+)/gi)) referenced.add(Number(match[1]));

    const choice = clause.text.match(TABLE_CHOICE_RE);
    if (!choice) continue;
    const rows = [...tableRows].filter(([, table]) => table === Number(choice[3])).map(([row]) => row);
    // Every level the clause names needs its own row, "B-level: AFSB51H3, ...".
    const levels = choice[2]?.split(/-? or |, ?/i).map((level) => `${level}-level:`.toLowerCase());
    const picked = levels
      ? rows.filter((row) => levels.some((level) => row.text.toLowerCase().startsWith(level)))
      : rows;
    if (picked.length < (levels?.length ?? 1)) continue;

    clause.credits = Number(choice[1]);
    clause.courses = [...new Set(picked.flatMap((row) => row.courses))];
    clause.req = {
      kind: "chooseCredits",
      credits: clause.credits,
      from: dedupe(picked.flatMap((row) => {
        const options = normalizeCourseCodes(row.text.replace(/^[^:]*:\s*/, ""));
        return flattenOptions(new ReqParser(tokenize(options)).parseSequence(true));
      })),
    };
  }
  for (const [row, table] of tableRows) if (referenced.has(table)) markAsReference(row);
}

/**
 * Calendar appendices define eligible courses, sometimes in the paragraph
 * after the heading. Keep their slots and original course indexes, but do not
 * charge the student for every course in the appendix. Only expand references
 * whose entire selection rule we recognise.
 */
function resolveCourseLists(clauses: ProgramClause[]): void {
  const lists = new Map<string, Set<string>>();
  const named = new Map<ProgramClause, string>();
  for (const clause of clauses) {
    const title = clause.text.match(
      /^\d+(?:\.\d+)?\s+(?:[A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*\s+)?credits? from (.+?) courses from (?:the )?list below\.?$/i,
    );
    if (title) named.set(clause, title[1]!.toLowerCase());
    else {
      const reference = clause.text.match(
        /^\d+(?:\.\d+)? (?:additional )?credits? from ([A-Z][a-zA-Z ,&-]+?)(?: which has not previously been taken to fulfill program requirements)?\.?$/,
      );
      if (reference && !/^group\b/i.test(reference[1]!)) {
        named.set(clause, reference[1]!.toLowerCase());
      }
    }
  }
  const titles = new Set(named.values());
  const hasGroups = clauses.some((c) =>
    /\b(?:from|in|of|the|across)\b.*\b(?:groups?|lists?|clusters?)\b/i.test(c.text),
  );
  for (const [i, heading] of clauses.entries()) {
    if (/\b(?:all required|must complete|mandatory)\b/i.test(heading.text)) continue;
    const group = hasGroups && heading.text.match(/^(Group (?:[A-Z0-9]|\d[A-Z])|Cluster [A-Z]|List [A-Z]|Core Group)\b/);
    const title = heading.text.split(":", 1)[0]!.trim().toLowerCase();
    const key = group ? group[1]!.toLowerCase() : titles.has(title) ? title : null;
    const appendix = /^(?:\(sub-group: [^)]+\)|temporal requirement|(?:equivalent|methodology) courses)$/i.test(heading.text);
    // A separate list after an elective selection or an explicit
    // "include but are not limited to" is supporting material, even if
    // the lead-in itself states a credit requirement.
    const examples = /\b(?:courses include but are not limited to the following|remaining credits (?:selected )?from the .+ electives group\.?$)/i.test(heading.text);
    if (!examples && (heading.index !== null || (!key && !appendix) ||
        ANY_CREDITS_RE.test(heading.text))) continue;
    const list = heading.courses.length && !examples ? heading : clauses[i + 1];
    if (
      !list || list.index !== null || !list.courses.length ||
      (list !== heading && !/^\(?\s*[A-Z]{3,4}\d{2,3}[HY]\d/.test(list.text))
    ) continue;
    markAsReference(list);
    const fixedElective = heading.text.match(
      /^other electives \((\d+(?:\.\d+)?) credits?\): remaining credits (?:selected )?from the .+ electives group\.?$/i,
    );
    if (fixedElective && list.text.split(/[,;/]/).every((code) => COURSE_CODE_ANCHORED.test(code.trim()))) {
      heading.credits = Number(fixedElective[1]);
      heading.courses = list.courses;
      heading.req = {
        kind: "chooseCredits", credits: heading.credits,
        from: list.courses.map((code) => ({ kind: "course", code })),
      };
    }
    // Don't turn conditional substitutions into unrestricted options.
    if (examples || !key || /\b(?:permission|approval|excluding|except|only if)\b/i.test(list.text)) continue;
    const codes = lists.get(key) ?? new Set<string>();
    for (const course of list.courses) codes.add(course);
    lists.set(key, codes);
  }

  if (!lists.size) return;
  for (const clause of clauses) {
    if (clause.advisory) continue;
    const group = clause.text.match(
      /^(?:at least )?\d+(?:\.\d+)? (?:additional )?credits? from:? (?:the )?(group [a-z0-9]|core group)(?: or ([a-z]))?(?: below| \([a-z ,&-]+\))?\.?$/i,
    );
    const cluster = clause.text.match(
      /^\d+(?:\.\d+)? credits? in PSY at the (300\/400|400)-level from Group 1 (?:in Cluster ([A-Z])|\(any (?:of Clusters A, B, and C|Cluster(?:, excluding [^()]+)?)\))$/i,
    );
    const combined = /^\d+(?:\.\d+)? credits? from Group 1 \((?:any Cluster|Clusters A, B, and C)\) and\/or Group 2, at any level$/i.test(clause.text);
    const title = named.get(clause);
    const keys: string[] = [];
    if (title) keys.push(title);
    else if (cluster || combined) {
      const ids = cluster?.[2] ? [cluster[2]] : ["A", "B", "C"];
      for (const id of ids) keys.push("cluster " + id);
      if (combined) keys.push("group 2");
    } else if (group) {
      keys.push(group[1]!);
      if (group[2]) keys.push("group " + group[2]);
    }
    if (!keys.length || keys.some((key) => !lists.has(key.toLowerCase()))) continue;
    const levels = cluster?.[1]?.split("/").map(Number);
    const excluded = new Set(cluster ? clause.courses : []);
    const candidates = new Set(keys.flatMap((key) => [...lists.get(key.toLowerCase())!]));
    const codes = [...candidates].filter((code) =>
      !excluded.has(code) && (!levels || levels.includes(courseLevel(code) ?? 0)),
    );
    const amount = clause.text.match(/\d+(?:\.\d+)?/);
    if (!codes.length || !amount) continue;
    clause.courses = [...clause.courses, ...codes];
    clause.credits = Number(amount[0]);
    clause.req = {
      kind: "chooseCredits",
      credits: clause.credits,
      from: codes.map((code) => ({ kind: "course", code })),
    };
  }
}

/** Link references only when they resolve to one unambiguous clause. */
function resolveReferences(clauses: ProgramClause[]): void {
  resolveCourseLists(clauses);
  for (const source of clauses) {
    const list = source.text.match(
      /^Courses accepted towards? (?:this |the )?program['’]s (.+?) requirement:\s*(.+)$/i,
    );
    if (list) {
      const topic = list[1]!.toLowerCase();
      const targets = clauses.filter((clause) =>
        !clause.advisory && /\(list below\)/i.test(clause.text) &&
        clause.text.toLowerCase().includes(topic),
      );
      const target = targets[0];
      const amount = target && normalizeCreditUnits(target.text).match(ANY_CREDITS_RE);
      if (targets.length !== 1 || !target || !amount) continue;
      // Permission-only substitutions stay visible in the note and can
      // still be marked manually. Never match them as unrestricted options.
      const options = list[2]!.replace(/\/\s*another\b.*\bpermission\b.*$/i, "");
      const req = reparseClause(amount[0] + " from " + options);
      if (!req || containsTextLeaf(req)) continue;
      target.req = req;
      target.credits = Number(amount[1]);
      target.courses = source.courses;
      markAsReference(source);
    }

    if (!source.advisory) continue;
    // A note may cap a subset of a particular, quoted requirement.
    for (const match of normalizeCreditUnits(source.text).matchAll(
      /\bonly (\d+(?:\.\d+)?) credits? of ([^.:]+?) may count toward[s]? [^.:]*?requirement of ["“]([^"”]+)["”]/gi,
    )) {
      const name = match[3]!.trim().replace(/[.,]$/, "").toLowerCase() + ":";
      const targets = clauses.filter((clause) => clause.text.toLowerCase().startsWith(name));
      const req = targets[0]?.req;
      const choice = req?.kind === "allOf" ? req.items[1] : req;
      const courses = extractCourseCodes(match[2]!);
      if (targets.length === 1 && choice?.kind === "chooseCredits" &&
          asCreditChoice(choice) && courses.length) {
        choice.limit = { courses, credits: Number(match[1]) };
      }
    }
  }
}

/** "N [SUB/SUB] credits [at ...] including M credits at ...: options". */
function parseLevelChoice(text: string): ProgramReq | null {
  // Parenthesized minima qualify the options after the bracket. Parse
  // semicolon-separated subjects here only if every entry is understood.
  const basket = text.match(
    /^(\d+(?:\.\d+)?) credits?(?: at (?:the )?([1-9]00)(\+?)[- ]level,?(?: in [a-z ]+)?)?(?: \((?:at least )?(\d+(?:\.\d+)?) credits? (?:must be )?at the ([1-9]00)(\+?)[- ]level\))? from:?\s+(.+)$/i,
  );
  if (basket && (basket[2] || basket[4] || /\(excluding\b/i.test(text))) {
    const from: ProgramReq[] = [];
    const floor = Number(basket[2] ?? 0);
    const body = basket[7]!.replace(/\.$/, "");
    const entries = body.split(/[,;/](?![^()]*\))/);
    for (const entry of entries) {
      const part = entry.trim();
      if (COURSE_CODE_ANCHORED.test(part)) {
        const level = courseLevel(part);
        if (floor && !(basket[3] ? (level ?? 0) >= floor : level === floor)) return null;
        from.push({ kind: "course", code: part });
      } else {
        const pool = parseCoursePool(SUBJECT_TOKEN_RE.test(part) ? part + " courses" : part);
        if (!pool?.subject || pool.minLevel || pool.levels) return null;
        if (floor && basket[3]) pool.minLevel = floor;
        else if (floor) pool.levels = [floor];
        from.push(pool);
      }
    }
    return {
      kind: "chooseCredits", credits: Number(basket[1]), from: dedupe(from),
      ...(basket[4] ? { minimums: [
        { credits: Number(basket[4]), level: Number(basket[5]), exact: !basket[6] },
      ] } : {}),
    };
  }

  // A level followed by a closed list qualifies the options. It is not
  // an open pool in addition to every course in the list.
  const closed = text.match(
    /^(?:additional )?(\d+(?:\.\d+)?) credits? at (?:the )?([1-9]00)(\+?)[- ]*level,? (?:selected )?from(?: the following)?:\s*(.+)$/i,
  );
  if (closed) {
    const options = new ReqParser(tokenize(closed[4]!)).parseSequence(true);
    const from = flattenOptions(options);
    const floor = Number(closed[2]);
    if (from.length && from.every((item) => {
      if (item.kind !== "course") return false;
      const level = courseLevel(item.code);
      return closed[3] ? (level ?? 0) >= floor : level === floor;
    })) {
      return { kind: "chooseCredits", credits: Number(closed[1]), from };
    }
  }
  const head = text.match(
    /^(\d+(?:\.\d+)?)\s+(?:([A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*)\s+)?credits?\s+(?:at the ([1-9]00)\+[- ]level,?\s+)?(including [^:]+):\s*(.+)$/,
  );
  if (!head) return null;
  const minimums = [];
  let rest = head[4]!;
  while (rest) {
    const part = rest.match(/^including (?:at least )?(\d+(?:\.\d+)?) credits? at the ([1-9]00)(\+?)[- ]level,?\s*/i);
    if (!part) return null;
    minimums.push({ level: Number(part[2]), credits: Number(part[1]), exact: !part[3] });
    rest = rest.slice(part[0].length);
  }
  const options = new ReqParser(tokenize(head[5]!)).parseSequence(true);
  if (containsTextLeaf(options)) return null;
  const items = flattenOptions(options);
  if (!items.every((item) => item.kind === "course" || item.kind === "pool")) return null;
  const floor = Number(head[3] ?? 0);
  // A stated level floor applies even if the example list includes older,
  // lower-level options. Keep explicitly named exceptions to the subject.
  const from = items.filter((item) =>
    (item.kind === "course" && (courseLevel(item.code) ?? 0) >= floor) ||
    (item.kind === "pool" && !head[2]),
  );
  if (head[2] && floor) {
    from.push({
      kind: "pool", credits: null, subjects: head[2].split(/\s*\/\s*/),
      minLevel: floor, description: head[2] + " " + floor + "+ courses",
    });
  }
  if (!from.length) return null;
  return { kind: "chooseCredits", credits: Number(head[1]), from, minimums };
}

/** "2.5 credits in VPS courses. Students may use up to 0.5 VPHB-level credit", "1.0
 * credit in GAS courses (students should check the course description for prerequisites)". */
const STUDENT_REMARK_RE = /^(.+?)[\s.;*(]+(students (?:may use up to|should check) .+?)\)?$/i;

const COURSE_PAIR = `\\(? ?(${COURSE_CODE_SOURCE}) ?(?:\\+|and) ?(${COURSE_CODE_SOURCE}) ?\\)?`;

/** "SOC101Y1, or a combination of SOC102H1+ SOC103H1, ..., or SOC100H1+ SOC150H1" (2020-21 ASMAJ1013). */
const COMBINATIONS_RE = new RegExp(
  `^(${COURSE_CODE_SOURCE}), or a combination of (${COURSE_PAIR}(?:, (?:or )?${COURSE_PAIR})*)\\.?$`,
);

/** Makes each pair of half courses a whole alternative to the full course before it. */
function joinCombinations(text: string): string {
  return text.replace(COMBINATIONS_RE, (_, full: string, list: string) => {
    const pairs = [...list.matchAll(new RegExp(COURSE_PAIR, "g"))];
    return [full, ...pairs.map(([, first, second]) => `(${first}, ${second})`)].join(" / ");
  });
}

/** Rewrites the ways a clause can print its courses into plain full codes. */
function normalizeCourseCodes(text: string): string {
  return joinCombinations(joinFormerCodes(completeCampusDigits(spellOutCourses(text))))
    // "ISP100H5 (0.5 credit)" restates what the course is worth.
    .replace(
      new RegExp(`^(${COURSE_CODE_SOURCE}) \\((\\d\\.\\d) credits?\\)\\.?$`, "i"),
      (all, code: string, credits: string) =>
        courseCreditWeight(code) === Number(credits) ? code : all,
    )
    // The bracket says which courses the label before it stands for.
    .replace(PROGRAM_ONLY_RE, "$1 credits from $2");
}

/** Adds the codes that only become readable once `normalizeCourseCodes` has completed them. */
function withCompletedCodes(courses: string[], text: string): string[] {
  return [...new Set([...courses, ...(normalizeCourseCodes(text).match(COURSE_CODE_GLOBAL) ?? [])])];
}

function reparseClause(text: string): ProgramReq | null {
  const worded = normalizeCreditUnits(normalizeCourseCodes(text.trim()))
    // ERMAJ1056: "2.0 credits to be chosen among ...: A, B ; C ; 1.5 credits". One
    // list, whose semicolons only separate departments, runs to the next amount.
    .replace(
      /\bcredits? to be chosen [^:;]*:.*?(?=;\s*\d+(?:\.\d+)? credits?\b|$)/gi,
      (list) => list.replace(/;/g, ","),
    )
    .replace(/^(?:foundations course|capstone course|in (?:first|second) year (?:or|and) higher) \([\d.]+ credits?\):\s*/i, "")
    // A permission-only alternative does not create another credit target.
    .replace(/\s+or another (?:\d+(?:\.\d+)? credits?|[HY]) course approved by\b.*$/i, "")
    // An inter-campus equivalent can be a pair of half courses.
    .replace(/^([A-Z]{3,4}\d{2,3}[HY]\d)\s*\(\s*note: we will also accept ([A-Z]{3,4}\d{2,3}[HY]\d) from UTM, or both of ([A-Z]{3,4}\d{2,3}[HY]\d) and ([A-Z]{3,4}\d{2,3}[HY]\d) together from UTSC(?:, in place of \1 for this requirement)?\)$/i, "$1 / $2 / ($3, $4)")
    .replace(/\s*\(\s*note:\s*[^()]*\b(?:cannot be used|is not acceptable)\b[^()]*\)/gi, "")
    .replace(/\s+NOTE:\s+.*\bare prerequisites for\b.*$/i, "")
    .replace(/^(?:one|two) \w+ courses? \(([\d.]+) credits?\), and no more, taken from /i, "$1 credits from ")
    .replace(/\ball \([\d.]+ credits?\) of (?=[A-Z]{3,4}\d{2,3}[HY]\d)/i, "")
    .replace(/\b(of which [\d.]+ credits?) must be at the /i, "$1 at the ")
    .replace(/^(\d+(?:\.\d+)?) additional credits? from:?\s+(?=[A-Z]{3,4}\d{2,3}[HY]\d|[1-9]00\+?[- ]level [A-Z]{3,4} courses)/, "$1 credits from ")
    .replace(/^(\d+(?:\.\d+)?) additional credits? of ([A-Z]{3,4}) at the ([1-9]00\+) level or ([A-Z]{3,4}) at the ([1-9]00\+) level\.?$/, "$1 credits from $2 $3 level / $4 $5 level");
  if (worded.length === 0) return null;
  // Unresolved group references still carry a target. A level embedded
  // in their prose must not accidentally match unrelated departments.
  if (ADDITIONAL_CREDITS_RE.test(worded) && !extractCourseCodes(worded).length) {
    return { kind: "text", text: worded };
  }
  // A clause we can't read is shown as the calendar words it.
  const trimmed = regroupOptions(worded);

  try {
    // Preserve punctuation inside a title as a single label, so commas in
    // the title do not introduce additional mandatory prose requirements.
    const title = trimmed.match(/^([^:()\d]{1,80}):\s*(\d+(?:\.\d+)?\s+.+)$/);
    if (title) {
      const body = reparseClause(title[2]!);
      if (body) return combine("allOf", [{ kind: "text", text: title[1]! }, body]);
    }
    // A remark to the student after a complete rule asks for nothing more. Keep
    // it with the options: it may allow courses the rule itself doesn't.
    const [, rule, remark] = trimmed.match(STUDENT_REMARK_RE) ?? [];
    const choice = asCreditChoice(rule ? reparseClause(rule) : null);
    if (choice) return { ...choice, from: [...choice.from, { kind: "text", text: remark! }] };
    // A subject total followed by a restatement of its distribution
    // should not become several independent, unqualified level pools.
    if (SUBJECT_CREDITS_RE.test(trimmed) && /\bwhich includes\b/i.test(trimmed)) {
      return { kind: "text", text: worded };
    }
    // A parenthetical substitution is an alternative, never an extra
    // mandatory course. Keep notes about credit caps out of the options.
    const alternative = trimmed.match(
      /^([A-Z]{3,4}\d{2,3}[HY]\d)\s*\(or (?:one of )?(?:its exclusions?: )?([^();]+?)(?:; only 0\.5 credit [^()]+)?\)\.?(?: Please note only 0\.5 .+)?$/i,
    );
    if (alternative) {
      const options = alternative[2]!.split(/\s*[,/]\s*/).map((code) => code.trim());
      if (options.every((code) => COURSE_CODE_ANCHORED.test(code))) {
        const items = [alternative[1]!, ...options].map((code) => ({ kind: "course" as const, code }));
        return /only 0\.5/i.test(trimmed)
          ? { kind: "chooseCredits", credits: 0.5, from: items }
          : { kind: "oneOf", items };
      }
    }
    // "2.0 credits: A; B/C; D/E; F/G" gives a subtotal for all four
    // selections. Quantifying only A would charge the subtotal twice.
    const subtotal = trimmed.match(/^(\d+(?:\.\d+)?) credits?: (.+;.+)$/i);
    if (subtotal) {
      const groups = new ReqParser(tokenize(subtotal[2]!)).parseSequence();
      if (creditsForReq(groups) === Number(subtotal[1])) return groups;
    }
    const levelChoice = parseLevelChoice(trimmed);
    if (levelChoice) return levelChoice;
    const req = new ReqParser(
      tokenize(
        trimmed
          .replace(COURSE_NOTE_RE, "$1 ")
          .replace(/^(\d+(?:\.\d+)?)\s+([A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*)\s+credits?\s+at the (?=[1-9]00)/, "$1 credits from $2 ")
          .replace(COUNTED_CREDITS_RE, "$1 credits "),
      ),
      !ALTERNATIVE_QUANTITIES_RE.test(trimmed),
    ).parseSequence();
    if (req.kind === "text" && req.text.trim().length === 0) {
      return { kind: "text", text: worded };
    }
    return hasStructure(req) ? req : { kind: "text", text: worded };
  } catch {
    return { kind: "text", text: worded };
  }
}

/**
 * "full"    — every non-advisory clause produced a structured (non-text) req.
 * "partial" — some clauses produced structure, others fell back to text.
 * "none"    — nothing structured was extracted.
 *
 * Note that a "full" parse may still contain nested `text` leaves for prose
 * fragments inside an otherwise structured clause; use `completionIsFullyTyped`
 * when you need the stricter guarantee.
 */
function scoreConfidence(
  sections: ProgramReqSection[],
): ProgramParseConfidence {
  let total = 0;
  let parsed = 0;

  for (const section of sections) {
    for (const clause of section.clauses) {
      if (clause.advisory) continue;
      total += 1;
      const req = clause.req;
      if (req !== null && req.kind !== "text" && hasStructure(req)) parsed += 1;
    }
  }

  if (total === 0 || parsed === 0) return "none";
  return parsed === total ? "full" : "partial";
}

/**
 * Stricter than `confidence === "full"`: true when no clause contains any
 * unparsed prose fragment anywhere in its requirement tree.
 */
export function completionIsFullyTyped(completion: ProgramCompletion): boolean {
  return completion.sections.every((section) =>
    section.clauses.every(
      (clause) =>
        clause.advisory ||
        (clause.req !== null && !containsTextLeaf(clause.req)),
    ),
  );
}

// ---------------------------------------------------------------------------
// Progress evaluation
// ---------------------------------------------------------------------------

export type ClauseStatus = "met" | "partial" | "unmet" | "unknown";

export interface ClauseProgress {
  status: ClauseStatus;
  earnedCredits: number;
  requiredCredits: number | null;
  matchedCourses: string[];
  /** Persist this key for manual checks. The progress lookup key is positional. */
  overrideKey: string;
  /** True when the user manually marked this clause satisfied. */
  manual: boolean;
}

export interface ProgramProgress {
  /** Optional display detail, keyed by the original course and pool nodes. */
  assignments?: ReadonlyMap<ProgramReq, readonly string[]>;
  totalCredits: number | null;
  earnedCredits: number;
  /** Percentage of `totalCredits` earned, clamped 0-100; null when unknown. */
  percent: number | null;
  /** Keyed by `${sectionIndex}.${clauseIndexWithinSection}`. */
  clauses: Record<string, ClauseProgress>;
  metClauses: number;
  totalClauses: number;
}

/** Row position within the current rendering of a program. */
export function programClauseKey(
  sectionIndex: number,
  clauseIndex: number,
): string {
  return `${sectionIndex}.${clauseIndex}`;
}

// Older checks stored the entire serialized clause in the synced library.
// Include the occurrence number in the fingerprint so repeated rows stay distinct.
export function compactEngineeringCheck(key: string): string {
  if (!/^ae:\d+:\[/.test(key)) return key;
  const digest = sha256(new TextEncoder().encode(key));
  return `ae:${bytesToHex(digest.subarray(0, 16))}`;
}

function weightOf(
  code: string,
  completed: Readonly<Record<string, number | null>>,
): number {
  const override = completed[code];
  if (typeof override === "number" && Number.isFinite(override)) {
    return override;
  }
  return courseCreditWeight(code) ?? 0;
}

function poolAccepts(pool: PoolSpec, code: string): boolean {
  if (pool.subjects && !pool.subjects.includes(courseSubject(code) ?? "")) return false;
  if (pool.excludes?.includes(code)) return false;

  if (pool.subject !== undefined && courseSubject(code) !== pool.subject) {
    return false;
  }

  if (pool.between) {
    const [first, last] = pool.between;
    const number = courseNumber(code) ?? 0;
    if (code.slice(-1) !== first.slice(-1)) return false;
    if (number < courseNumber(first)! || number > courseNumber(last)!) return false;
  }

  const level = courseLevel(code);
  if (pool.levels !== undefined) {
    if (level === null || !pool.levels.includes(level)) return false;
  }
  if (pool.minLevel !== undefined) {
    if (level === null || level < pool.minLevel) return false;
  }

  // A pool with no subject and no level constraint matches nothing we can
  // justify — the evaluator reports "unknown" for these instead of guessing.
  if (
    pool.subject === undefined &&
    pool.subjects === undefined &&
    pool.levels === undefined &&
    pool.minLevel === undefined
  ) {
    return false;
  }

  return true;
}

function isPoolConstrained(pool: Extract<ProgramReq, { kind: "pool" }>): boolean {
  return (
    pool.subject !== undefined ||
    pool.subjects !== undefined ||
    pool.levels !== undefined ||
    pool.minLevel !== undefined
  );
}

/**
 * A level on its own ("4.5 credits at the 300-level") usually comes from a line
 * whose subject the parser lost. Counting a course from any department would be
 * a guess, so such a pool claims nothing and is left for the student to judge.
 */
function namesSubject(pool: PoolSpec): boolean {
  return pool.subject !== undefined || pool.subjects !== undefined;
}

/** Whether any course at all is known to give credit towards a requirement. */
function givesCredit(req: ProgramReq): boolean {
  switch (req.kind) {
    case "course":
      return courseCreditWeight(req.code) !== 0;
    case "pool":
      return namesSubject(req);
    case "allOf":
    case "oneOf":
      return req.items.some(givesCredit);
    case "chooseCredits":
      return req.from.some(givesCredit);
    case "coverage":
    case "text":
      return false;
  }
}

/** Whether only the student can say if a course of theirs counts here. */
function isOpenEnded(req: ProgramReq): boolean {
  switch (req.kind) {
    case "pool":
      return !namesSubject(req);
    case "allOf":
      return req.items.some(isOpenEnded) &&
        req.items.every((item) => item.kind === "text" || isOpenEnded(item));
    case "oneOf":
      return req.items.some(isOpenEnded);
    case "chooseCredits":
      return req.from.some(isOpenEnded) || !givesCredit(req);
    default:
      return false;
  }
}

function reqHasPool(req: ProgramReq): boolean {
  switch (req.kind) {
    case "pool":
      return true;
    case "allOf":
    case "oneOf":
      return req.items.some(reqHasPool);
    case "chooseCredits":
      return req.from.some(reqHasPool);
    default:
      return false;
  }
}

/** "readable": every part that can be checked is met, and the rest is prose. */
type ClaimStatus = ClauseStatus | "readable";

function clauseStatus(status: ClaimStatus): ClauseStatus {
  return status === "readable" ? "partial" : status;
}

/** Mutable bookkeeping for one clause's claim walk. */
interface ClaimState {
  assignments: Map<ProgramReq, string[]> | undefined;
  /** Courses still unclaimed by any clause; claiming removes from this set. */
  available: Set<string>;
  /** Courses this clause has claimed, in claim order. */
  claimed: string[];
  /** Credits this clause has claimed so far. */
  earned: number;
  /** How many of those come from half of an "A and B" option. */
  unfinished: number;
  /** The same for a half with prose in it: "X Title or Y" can reach us as a pair. */
  unclear: number;
}

interface Claim {
  claimed: string[];
  earned: number;
  status: ClaimStatus;
}

/**
 * Greedily claims completed courses for `req` out of `available`, removing what
 * it claims so a course is never counted by two clauses. `cap` bounds how many
 * credits this requirement may claim (null when the clause's worth is unknown).
 *
 * Assignment order, all deterministic:
 * - `oneOf` claims exactly one alternative. Every branch is first tried against
 *   a copy of the pool without consuming anything; the winner is a fully-met
 *   branch, else the branch earning the most credits, else the first in
 *   document order. Losing branches keep their courses available for later
 *   clauses.
 * - Under a cap, candidates are claimed best fit first: the largest candidate
 *   that still fits the remaining room, and only when nothing fits (and the cap
 *   is not yet reached) the smallest overshooting one. A 1.0-credit Y course
 *   may therefore still satisfy a remaining 0.5 need, but never in preference
 *   to an exact fit.
 * - A pool that cannot be scored — no subject, no credit target of its own and
 *   no clause cap to bound it — claims nothing. It could never report those
 *   credits, and consuming them would starve the clauses that can.
 */
function claimMatches(
  req: ProgramReq,
  available: Set<string>,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
  assignments?: Map<ProgramReq, string[]>,
): Claim {
  const state: ClaimState = {
    available, claimed: [], earned: 0, unfinished: 0, unclear: 0, assignments,
  };
  const status = claimReq(req, state, completed, cap);
  return { claimed: state.claimed, earned: state.earned, status };
}

/** Lets a requirement be tried without touching what `state` has claimed. */
function forkState(state: ClaimState): ClaimState {
  return {
    assignments: state.assignments && new Map(),
    available: new Set(state.available),
    claimed: [],
    earned: state.earned,
    unfinished: state.unfinished,
    unclear: state.unclear,
  };
}

function keepTrial(state: ClaimState, trial: ClaimState): void {
  for (const code of trial.claimed) state.available.delete(code);
  state.claimed.push(...trial.claimed);
  if (trial.assignments && state.assignments) {
    for (const [option, codes] of trial.assignments) state.assignments.set(option, codes);
  }
  state.earned = trial.earned;
  state.unfinished = trial.unfinished;
  state.unclear = trial.unclear;
}

function takeCourse(
  option: ProgramReq,
  code: string,
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
): void {
  if (!state.available.has(code)) return;
  const weight = weightOf(code, completed);
  // A full clause has no room left, except for a course that takes none.
  if (cap !== null && state.earned >= cap && weight > 0) return;
  state.available.delete(code);
  state.claimed.push(code);
  assignCourse(option, code, state);
  state.earned = round2(state.earned + weight);
}

function assignCourse(option: ProgramReq, code: string, state: ClaimState): void {
  if (!state.assignments) return;
  const codes = state.assignments.get(option) ?? [];
  codes.push(code);
  state.assignments.set(option, codes);
}

function creditsOf(
  codes: readonly string[],
  completed: Readonly<Record<string, number | null>>,
): number {
  return round2(codes.reduce((sum, code) => sum + weightOf(code, completed), 0));
}

/**
 * `inside` lists courses a sibling part has claimed that count here as well:
 * DTS300H1 in "1.0 DTS credit at the 300-level, including DTS300H1".
 */
function claimReq(
  node: ProgramReq,
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
  inside: readonly string[] = [],
): ClaimStatus {
  // Judge each part on what it actually claimed. Re-scanning the combined
  // matches lets a sibling's course also satisfy a nested subject pool.
  const start = state.earned;
  switch (node.kind) {
    case "course": {
      // A mandatory zero-credit course still needs to be completed.
      const before = state.claimed.length;
      takeCourse(node, node.code, state, completed, cap === 0 ? null : cap);
      return state.claimed.length > before ? "met" : "unmet";
    }

    case "allOf":
      return claimEvery(node.items, state, completed, cap);

    case "oneOf": {
      const status = claimBestBranch(node.items, state, completed, cap);
      return status === "unmet" && isOpenEnded(node) ? "unknown" : status;
    }

    case "chooseCredits": {
      if (node.credits <= 0) return "unknown";
      const need = round2(node.credits - creditsOf(inside, completed));
      const limit = Math.min(cap ?? Infinity, round2(start + need));
      const before = { unfinished: state.unfinished, unclear: state.unclear };
      if (node.minimums || node.limit) {
        claimConstrainedChoice(node, state, completed, limit, inside);
      } else {
        claimOptions(node, state, completed, limit);
      }
      state.earned = Math.min(state.earned, round2(start + Math.max(0, need)));
      const earned = round2(state.earned - start);
      const unfinished = Math.min(earned, round2(state.unfinished - before.unfinished));
      const unclear = Math.min(round2(earned - unfinished), round2(state.unclear - before.unclear));
      state.unfinished = round2(before.unfinished + unfinished);
      state.unclear = round2(before.unclear + unclear);
      if (round2(earned - unfinished - unclear) >= need) return "met";
      if (round2(earned - unfinished) >= need) return "unknown";
      if (state.earned > start || inside.length > 0) return "partial";
      return isOpenEnded(node) ? "unknown" : "unmet";
    }

    case "pool": {
      // Without an amount of its own, a pool has to fill the clause.
      const credits = node.credits ?? (cap === null ? 0 : round2(cap - start));
      if (!namesSubject(node) || credits <= 0) return "unknown";
      const need = round2(credits - creditsOf(inside, completed));
      const candidates = [...state.available]
        .filter((code) => poolAccepts(node, code))
        // Preserve higher-level courses for more restrictive requirements.
        .sort((a, b) => (courseLevel(a) ?? 0) - (courseLevel(b) ?? 0) || a.localeCompare(b));
      claimBestFit(
        candidates,
        (code) => weightOf(code, completed),
        (code, codeLimit) => takeCourse(node, code, state, completed, codeLimit),
        state,
        Math.min(cap ?? Infinity, round2(start + need)),
      );
      state.earned = Math.min(state.earned, round2(start + Math.max(0, need)));
      if (round2(state.earned - start) >= need) return "met";
      return state.earned > start || inside.length > 0 ? "partial" : "unmet";
    }

    // A coverage rule is judged after every clause has claimed its courses.
    case "coverage":
    case "text":
      return "unknown";
  }
}

/** "6.5 additional PRT", "Four", "1.0-1.5": an amount that is not a maximum, then its unit. */
const STATED_AMOUNT_RE = new RegExp(
  "(?<![\\d.]|\\b(?:up to|only|at most|maximum of|(?:more|fewer|less) than) (?:an? )?)" +
    `(\\d{1,2}(?:\\.\\d+)?|\\b(?:${NUMBER_WORDS.join("|")}))(?![\\d.]|(?:st|nd|rd|th)\\b)` +
    "(?:\\s*(?:to|or|[-–])\\s*\\d+(?:\\.\\d+)?)?[\\s-]*(?:(?:[^.\\d():;]|[1-9]00)*?[\\s-])??" +
    "(credits?|F\\.?C\\.?E\\.?(?:['’]?s)?|full|half|courses?)(?![a-z])",
  "i",
);

/** Credits the lead text of an `allOf` asks for, or null when it is only a label. */
function statedCredits(lead: ProgramReq | undefined): number | null {
  const amount = lead?.kind === "text" ? lead.text.match(STATED_AMOUNT_RE) : null;
  if (!amount) return null;
  // "One half-course from each of the following three groups" is no total.
  if (/\beach\b/i.test(amount.input!)) return Infinity;
  const count = NUMBER_WORDS.indexOf(amount[1]!.toLowerCase()) + 1 || Number(amount[1]);
  return round2(count * (/^(?:half|course)/i.test(amount[2]!) ? 0.5 : 1));
}

/** The items of an `allOf` that ask for something, without its lead text. */
function neededParts(items: readonly ProgramReq[]): ProgramReq[] {
  return items.filter((item, index) =>
    !(index === 0 && item.kind === "text") &&
    !(item.kind === "chooseCredits" && item.credits <= 0),
  );
}

/** Whether `course` directly follows `total`: "1.0 credit of ESS courses, including JGA305H1". */
function isNamedAfter(items: readonly ProgramReq[], total: ProgramReq, code: string): boolean {
  if (total.kind !== "pool") return false;
  for (const item of items.slice(items.indexOf(total) + 1)) {
    if (item.kind !== "course") return false;
    if (item.code === code) return true;
  }
  return false;
}

function claimEvery(
  items: readonly ProgramReq[],
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
): ClaimStatus {
  const first = state.claimed.length;
  const start = state.earned;
  const needed = neededParts(items);
  const parts = needed.filter((item) => item.kind !== "text");
  // "N credits, including X" is worth N, so X falls within the N credits.
  const total = parts.length > 1 && cap !== null && cap > 0
    ? parts.find((item) =>
        (item.kind === "pool" || item.kind === "chooseCredits") && item.credits === cap)
    : undefined;

  const statuses = needed
    .filter((item) => item !== total)
    // Reserve named alternatives before a flexible pool can consume them.
    .sort((a, b) => Number(reqHasPool(a)) - Number(reqHasPool(b)))
    .map((item): ClaimStatus =>
      // "0.5 of which must be at the 400-level" qualifies its neighbours. With
      // no amount to stop at, it would take the courses they need.
      item.kind === "pool" && item.credits === null && parts.length > 1
        ? "unknown"
        : claimReq(item, state, completed, cap),
    );

  if (total) {
    const inside = state.claimed.slice(first).filter((code) =>
      requirementAccepts(total, code) || isNamedAfter(items, total, code));
    for (const code of inside) assignCourse(matchingOption(total, code) ?? total, code, state);
    statuses.push(claimReq(total, state, completed, null, inside));
  }

  // "4.0 ENG credits, including 1.0 at the 300+ level" needs all 4.0. We can't
  // tell which courses the prose allows, so only the parts beside it count.
  const stated = statedCredits(items[0]);
  if (stated !== null) {
    statuses.push(round2(state.earned - start) >= stated ? "met" : "unknown");
  }

  if (statuses.every((s) => s === "unknown")) return "unknown";
  if (statuses.every((s) => s === "met")) return "met";
  if (statuses.every((s) => s !== "unmet" && s !== "partial")) return "readable";
  return state.claimed.length > first ? "partial" : "unmet";
}

/**
 * A group worth more than the whole choice can't be one option of it. It is a
 * list: "1.0 credit from Group 2 (FRE304H1, FRE310H1, FRE345H1)". Two courses
 * may still be a pair: "0.5 credit from MATA34H3 or [MATA30H3 and MATA36H3]".
 */
function isListOfOptions(
  option: ProgramReq,
  credits: number,
): option is Extract<ProgramReq, { kind: "allOf" }> {
  return option.kind === "allOf" && option.items.length > 2 &&
    option.items.every((item) => flattenOptions(item).every((part) => part.kind === "course")) &&
    (creditsForReq(option) ?? 0) > credits;
}

/**
 * Claims options of a credit choice up to `cap`. Half of an "A and B" option is
 * progress, not a finished option, so it only fills room the others leave, and
 * `state` keeps count of its credits.
 */
function claimOptions(
  node: Extract<ProgramReq, { kind: "chooseCredits" }>,
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number,
): void {
  const from = node.from.flatMap((option) =>
    isListOfOptions(option, node.credits) ? option.items : [option]);
  // As for open pools, break equal-weight ties in favour of the
  // lower level. A listed 400-level elective may be the only course
  // that can satisfy a separate 400-level requirement.
  const options = from.every((item) => item.kind === "course")
    ? from
        .filter((item) => state.available.has(item.code))
        .sort((a, b) => (courseLevel(a.code) ?? 0) - (courseLevel(b.code) ?? 0))
    : from;
  const halves: ProgramReq[] = [];
  claimBestFit(
    options,
    (option) => optionWeight(option, completed),
    (option, bound) => {
      const trial = forkState(state);
      if (option.kind === "allOf" || option.kind === "oneOf") {
        // Like a Y course, a finished option may overshoot the room left.
        const room = round2(state.earned + mostCredits(option, completed));
        if (claimReq(option, trial, completed, Math.max(bound, room)) !== "partial") {
          keepTrial(state, trial);
          return;
        }
      } else {
        claimReq(option, trial, completed, bound);
        if (trial.unfinished === state.unfinished && trial.unclear === state.unclear) {
          keepTrial(state, trial);
          return;
        }
      }
      halves.push(option);
    },
    state,
    cap,
  );

  for (const option of halves) {
    if (state.earned >= cap) break;
    const { earned, unfinished, unclear } = state;
    claimReq(option, state, completed, cap);
    // A nested choice has already counted its own halves.
    if (option.kind === "chooseCredits") continue;
    const credits = round2(state.earned - earned);
    const isUnclear = containsTextLeaf(option);
    state.unfinished = round2(unfinished + (isUnclear ? 0 : credits));
    state.unclear = round2(unclear + (isUnclear ? credits : 0));
  }
}

/**
 * Fills the most restrictive level first. Credits a minimum still lacks keep
 * their room, so courses at other levels can't make the choice look finished.
 * A shared maximum applies even to courses admitted through an open pool.
 */
function claimConstrainedChoice(
  node: Extract<ProgramReq, { kind: "chooseCredits" }>,
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number,
  inside: readonly string[],
): void {
  type AtLevel = { level: number; credits: number };
  const sum = (parts: readonly AtLevel[]): number =>
    parts.reduce((total, part) => round2(total + part.credits), 0);
  const candidates = [...state.available].filter((code) => requirementAccepts(node, code)).sort();
  const isLimited = (code: string): boolean => node.limit?.courses.includes(code) ?? false;
  let remaining = round2(
    (node.limit?.credits ?? Infinity) - creditsOf(inside.filter(isLimited), completed),
  );
  const counted: AtLevel[] = inside.map((code) => ({
    level: courseLevel(code) ?? 0,
    credits: weightOf(code, completed),
  }));
  const missing: AtLevel[] = [];

  const targets = [...(node.minimums ?? []), { level: 0, credits: node.credits, exact: false }]
    .sort((a, b) => b.level - a.level || Number(b.exact ?? false) - Number(a.exact ?? false));
  for (const { level, credits, exact } of targets) {
    const applies = (part: { level: number }): boolean =>
      exact ? part.level === level : part.level >= level;
    const end = round2(cap - sum(missing));
    const wanted = round2(
      credits - sum(counted.filter(applies)) - sum(missing.filter(applies)),
    );
    const target = Math.min(end, round2(state.earned + wanted));
    claimBestFit(
      candidates.filter((code) =>
        state.available.has(code) && applies({ level: courseLevel(code) ?? 0 })),
      (code) => weightOf(code, completed),
      (code, bound) => {
        const limited = isLimited(code);
        if (limited && remaining <= 0) return;
        const before = state.earned;
        // Constrained choices select codes directly, bypassing claimReq.
        // Attribute each one to only one option, preferring a named course.
        const option = state.assignments
          ? node.from.find((item) => item.kind === "course" && item.code === code)
            ?? matchingOption(node, code)
          : node;
        if (!option) return;
        takeCourse(option, code, state, completed, bound);
        if (limited) {
          state.earned = Math.min(state.earned, round2(before + remaining));
          remaining = round2(remaining - (state.earned - before));
        }
        counted.push({ level: courseLevel(code) ?? 0, credits: round2(state.earned - before) });
      },
      state,
      target,
    );
    missing.push({ level, credits: Math.max(0, round2(target - state.earned)) });
    state.earned = Math.min(state.earned, end);
  }
}

/** The most credits an option can be worth, whichever branch is taken. */
function mostCredits(
  req: ProgramReq,
  completed: Readonly<Record<string, number | null>>,
): number {
  switch (req.kind) {
    case "course":
      return weightOf(req.code, completed);
    case "allOf":
      return round2(req.items.reduce((sum, item) => sum + mostCredits(item, completed), 0));
    case "oneOf":
      return Math.max(0, ...req.items.map((item) => mostCredits(item, completed)));
    case "chooseCredits":
    case "pool":
      return req.credits ?? 0;
    case "coverage":
    case "text":
      return 0;
  }
}

/** Credits an option of a `chooseCredits` list is expected to be worth. */
function optionWeight(
  option: ProgramReq,
  completed: Readonly<Record<string, number | null>>,
): number | null {
  return option.kind === "course"
    ? weightOf(option.code, completed)
    : creditsForReq(option);
}

/**
 * Claims from `candidates` under `cap`, preferring exact fits: each round takes
 * the largest candidate that still fits the remaining room, falling back to the
 * smallest overshooting candidate when nothing fits. Candidates of unknown
 * weight (open pools, prose) come last, in their original order, and zero-credit
 * courses add nothing to a credit target. Ties keep the candidate order given,
 * so the result is deterministic.
 */
function claimBestFit<T>(
  candidates: readonly T[],
  weigh: (candidate: T) => number | null,
  claim: (candidate: T, cap: number) => void,
  state: ClaimState,
  cap: number,
): void {
  const pending = candidates.map((candidate, index) => ({
    candidate,
    index,
    weight: weigh(candidate),
  }));
  const used = new Set<number>();

  while (state.earned < cap) {
    const room = round2(cap - state.earned);
    let best: { candidate: T; index: number; weight: number } | undefined;

    for (const entry of pending) {
      const weight = entry.weight;
      if (used.has(entry.index) || weight === null || weight <= 0 || weight > room) continue;
      if (best === undefined || weight > best.weight) {
        best = { candidate: entry.candidate, index: entry.index, weight };
      }
    }

    if (best === undefined) {
      // Nothing fits the remaining room: the smallest overshoot still counts
      // (the student really did complete it), but only one of them — the loop
      // ends as soon as it lands.
      for (const entry of pending) {
        const weight = entry.weight;
        if (used.has(entry.index) || weight === null || weight <= 0) continue;
        if (best === undefined || weight < best.weight) {
          best = { candidate: entry.candidate, index: entry.index, weight };
        }
      }
    }

    if (best === undefined) break;
    used.add(best.index);
    claim(best.candidate, cap);
  }

  for (const entry of pending) {
    if (used.has(entry.index) || entry.weight !== null) continue;
    if (state.earned >= cap) break;
    claim(entry.candidate, cap);
  }
}

/**
 * Claims a single alternative of a `oneOf`. Branches are evaluated against a
 * copy of the pool so nothing is consumed by a branch that loses.
 */
function claimBestBranch(
  items: readonly ProgramReq[],
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
): ClaimStatus {
  let best: ClaimState | undefined;
  let status: ClaimStatus = "unknown";
  for (const item of items) {
    const trial = forkState(state);
    const result = claimReq(item, trial, completed, cap);
    // A generic elective alone is no evidence for choosing a pathway
    // that also requires named courses. Leave it for other requirements.
    if (item.kind === "allOf" && trial.claimed.length && reqHasPool(item)) {
      const named = item.items.filter(
        (part) => part.kind !== "text" && !reqHasPool(part),
      );
      if (
        named.length &&
        !named.some((part) => trial.claimed.some((code) => requirementAccepts(part, code)))
      )
        continue;
    }
    const lead = rankOf({ status: result }) - rankOf({ status });
    const better =
      !best ||
      lead > 0 ||
      (lead === 0 && trial.earned > best.earned) ||
      (status === "unknown" && result === "unmet" && trial.earned === best.earned);
    if (better) {
      best = trial;
      status = result;
    }
  }
  if (best) keepTrial(state, best);
  return status;
}

function matchingOption(req: ProgramReq, code: string): ProgramReq | undefined {
  switch (req.kind) {
    case "course":
      return req.code === code ? req : undefined;
    case "allOf":
    case "oneOf":
    case "chooseCredits":
      for (const item of req.kind === "chooseCredits" ? req.from : req.items) {
        const option = matchingOption(item, code);
        if (option) return option;
      }
      return undefined;
    case "pool":
      return namesSubject(req) && poolAccepts(req, code) ? req : undefined;
    case "coverage":
    case "text":
      return undefined;
  }
}

function hasCoverage(req: ProgramReq): boolean {
  switch (req.kind) {
    case "coverage":
      return true;
    case "allOf":
    case "oneOf":
      return req.items.some(hasCoverage);
    default:
      return false;
  }
}

/**
 * Judges a rule about the program as a whole. `counted` holds the courses its
 * clauses claimed. When some clause could not be checked (`settled` is false), a
 * course outside `counted` may still belong to the program, so a shortfall that
 * such courses would fill is unknown rather than unmet.
 */
function judgeCoverage(
  req: ProgramReq,
  counted: readonly string[],
  completed: Readonly<Record<string, number | null>>,
  settled: boolean,
): ClauseStatus {
  switch (req.kind) {
    case "coverage": {
      const { courses, ...pool } = req;
      const creditsIn = (codes: readonly string[]): number =>
        round2(
          codes
            .filter((code) => courses?.includes(code) || poolAccepts(pool, code))
            .reduce((sum, code) => sum + weightOf(code, completed), 0),
        );
      const credits = creditsIn(counted);
      if (credits >= req.credits) return "met";
      if (!settled && creditsIn(Object.keys(completed)) >= req.credits) return "unknown";
      return credits > 0 ? "partial" : "unmet";
    }
    case "allOf":
    case "oneOf": {
      const statuses = req.items.map((item) => judgeCoverage(item, counted, completed, settled));
      if (req.kind === "oneOf" && statuses.includes("met")) return "met";
      if (statuses.every((status) => status === "met")) return "met";
      if (statuses.includes("unknown")) return "unknown";
      return statuses.some((status) => status !== "unmet") ? "partial" : "unmet";
    }
    default:
      return "unknown";
  }
}

/**
 * Whether a course could ever count towards a requirement. A pool asked about on
 * its own is taken at its word, since a prerequisite such as "1.0 credit at the
 * 300-level" does accept any subject. Inside a program's requirement, a pool
 * that names no subject accepts nothing (see `namesSubject`).
 */
export function requirementAccepts(req: ProgramReq, code: string): boolean {
  return req.kind === "pool" ? poolAccepts(req, code) : matchingOption(req, code) !== undefined;
}

/**
 * Whether completed courses fulfil one requirement on its own, using the same
 * claiming rules as `evaluateProgram`. It ignores that a course may already
 * count towards a different clause.
 */
export function evaluateRequirement(
  req: ProgramReq,
  completedCodes: Iterable<string>,
  weights: Readonly<Record<string, number | null>> = {},
): ClauseStatus {
  return clauseStatus(claimMatches(req, new Set(completedCodes), weights, null).status);
}

/** One counted clause with a requirement that can claim courses. */
interface Entry {
  key: string;
  overrideKey: string;
  req: ProgramReq;
  cap: number | null;
  explicit: boolean;
  /** Whether courses alone can settle it. */
  checkable: boolean;
}

/** False when some part will always be left for the student to judge. */
function isCheckable(req: ProgramReq, cap: number | null): boolean {
  switch (req.kind) {
    case "course":
      return true;
    case "allOf": {
      const parts = neededParts(req.items);
      const most = parts.reduce((sum, item) => sum + mostCredits(item, {}), 0);
      return parts.length > 0 && most >= (statedCredits(req.items[0]) ?? 0) &&
        parts.every((item) => isCheckable(item, parts.length > 1 ? null : cap));
    }
    case "oneOf":
      return req.items.some((item) => isCheckable(item, cap));
    case "chooseCredits":
      return req.credits > 0 && req.from.some((item) => isCheckable(item, req.credits));
    case "pool":
      return namesSubject(req) && (req.credits ?? cap ?? 0) > 0;
    case "coverage":
    case "text":
      return false;
  }
}

/** Courses a requirement can't do without, whichever options are chosen. */
function mandatoryCourses(req: ProgramReq): string[] {
  switch (req.kind) {
    case "course":
      return [req.code];
    case "allOf":
      return req.items.flatMap(mandatoryCourses);
    default:
      return [];
  }
}

/**
 * Courses that two or more clauses require, with those clauses: a core list
 * repeated by a stream, for one. Completing the course once satisfies them all.
 */
function sharedCourses(entries: readonly Entry[]): Map<string, Entry[]> {
  const owners = new Map<string, Entry[]>();
  for (const entry of entries) {
    for (const code of new Set(mandatoryCourses(entry.req))) {
      owners.set(code, [...(owners.get(code) ?? []), entry]);
    }
  }
  return new Map([...owners].filter(([, group]) => group.length > 1));
}

/** Finished clauses rank above the rest. */
const rankOf = ({ status }: { status: ClaimStatus }): number =>
  status === "met" ? 2 : status === "readable" ? 1 : 0;

function isBetter(claim: Claim, than: Claim): boolean {
  const lead = rankOf(claim) - rankOf(than);
  return lead > 0 || (lead === 0 && claim.earned > than.earned);
}

/**
 * What a trade between clauses is for: finishing one while the others lose
 * nothing, finishing one with a course an unfinished clause holds, or getting
 * one further.
 */
type Trade = "finish" | "finishAtCost" | "advance";

/**
 * Whether a clause may trade `before` for `after`. When that finishes another
 * clause, one that stays finished may do so with fewer credits: a Y course where
 * an H course is enough.
 */
function canTrade(before: Claim, after: Claim, trade: Trade): boolean {
  if (trade !== "advance" && rankOf(before) > 0) return rankOf(after) >= rankOf(before);
  return trade === "finishAtCost" || !isBetter(before, after);
}

/** Credits that the open clauses, taken together, gain or lose by a trade. */
function openCreditsGained(changes: readonly (readonly [before: Claim, after: Claim])[]): number {
  return round2(changes.reduce((sum, [before, after]) =>
    rankOf(before) > 0 && rankOf(after) >= rankOf(before) && after.earned < before.earned
      ? sum
      : sum + after.earned - before.earned, 0));
}

/**
 * Decides which clause each completed course counts towards. Clauses are served
 * in the order given and each gets as much as it can. When a course it needs is
 * already taken, the clause holding it hands it over if another course would do
 * as well there, which may in turn free that one from a third clause. A clause
 * that stays open gives a course up without a replacement when that finishes the
 * other one and no credits are lost.
 *
 * A finished clause never becomes less complete for another one. One more course
 * can still change which clauses are finished, when that earns more credits.
 */
function allocateCourses(
  entries: readonly Entry[],
  completed: Readonly<Record<string, number | null>>,
): Map<Entry, Claim> {
  const codes = Object.keys(completed).sort();
  const shared = sharedCourses(entries);
  const wanted = new Map(
    entries.map((entry) => [
      entry,
      codes.filter((code) => matchingOption(entry.req, code) !== undefined),
    ]),
  );
  let claims = new Map<Entry, Claim>();
  /** Which clauses use each course: one, unless they all require it. */
  let holders = new Map<string, readonly Entry[]>();

  const isOpenTo = (entry: Entry, code: string): boolean => {
    const owners = shared.get(code);
    return (holders.get(code) ?? []).every((holder) =>
      holder === entry || (owners?.includes(holder) && owners.includes(entry)));
  };
  const claimFrom = (entry: Entry, available: readonly string[]): Claim =>
    claimMatches(entry.req, new Set(available), completed, entry.cap);
  /** What a clause could claim from the courses left over and those it keeps. */
  const claimFree = (entry: Entry, kept: readonly string[] = [], without?: string): Claim =>
    claimFrom(entry, [
      ...kept,
      ...wanted.get(entry)!.filter((code) => code !== without && isOpenTo(entry, code)),
    ]);
  const hold = (entry: Entry, claim: Claim): void => {
    for (const code of claims.get(entry)?.claimed ?? []) {
      holders.set(code, holders.get(code)!.filter((holder) => holder !== entry));
    }
    for (const code of claim.claimed) {
      holders.set(code, [...(holders.get(code) ?? []), entry]);
    }
    claims.set(entry, claim);
  };

  /** Finds the shortest chain of handovers that finishes `entry` or gets it further. */
  const improve = (entry: Entry, trade: Trade): boolean => {
    const current = claims.get(entry)!;
    const isGain = (claim: Claim): boolean =>
      trade === "advance" ? isBetter(claim, current) : rankOf(claim) > rankOf(current);
    const wantedBy = new Map<string, string | null>();
    const queue: string[] = [];
    for (const code of wanted.get(entry)!) {
      if (isOpenTo(entry, code)) continue;
      if (isGain(claimFree(entry, [...current.claimed, code]))) {
        wantedBy.set(code, null);
        queue.push(code);
      }
    }
    for (const code of queue) {
      const [holder, ...others] = holders.get(code)!;
      if (!holder || others.length > 0) continue;
      const claim = claims.get(holder)!;
      const kept = claim.claimed.filter((other) => other !== code);
      if (canTrade(claim, claimFree(holder, kept, code), trade)) {
        if (handOver(entry, code, wantedBy, trade)) return true;
        continue;
      }
      for (const next of wanted.get(holder)!) {
        if (wantedBy.has(next) || isOpenTo(holder, next)) continue;
        if (holders.get(next)!.includes(entry)) continue;
        if (canTrade(claim, claimFree(holder, [...kept, next], code), trade)) {
          wantedBy.set(next, code);
          queue.push(next);
        }
      }
    }
    return false;
  };

  const handOver = (
    entry: Entry,
    last: string,
    wantedBy: ReadonlyMap<string, string | null>,
    trade: Trade,
  ): boolean => {
    const before = { claims: new Map(claims), holders: new Map(holders) };
    const undo = (): false => {
      ({ claims, holders } = before);
      return false;
    };
    const changes: [Claim, Claim][] = [];
    for (let code: string | null = last; code !== null; code = wantedBy.get(code) ?? null) {
      const holder = holders.get(code)![0]!;
      const claim = claims.get(holder)!;
      const next = claimFree(holder, claim.claimed.filter((other) => other !== code), code);
      if (!canTrade(claim, next, trade)) return undo();
      changes.push([claim, next]);
      hold(holder, next);
    }
    const current = claims.get(entry)!;
    const next = claimFree(entry, current.claimed);
    if (trade === "advance" ? !isBetter(next, current) : rankOf(next) <= rankOf(current)) return undo();
    if (trade === "finishAtCost" && openCreditsGained([...changes, [current, next]]) < 0) return undo();
    hold(entry, next);
    return true;
  };

  const most = new Map(entries.map((entry) => [entry, claimFrom(entry, wanted.get(entry)!)]));
  const serve = (order: readonly Entry[]): Map<Entry, Claim> => {
    claims = new Map();
    holders = new Map();
    for (const entry of order) {
      hold(entry, claimFree(entry));
      while (
        isBetter(most.get(entry)!, claims.get(entry)!) &&
        (improve(entry, "finish") || improve(entry, "finishAtCost") || improve(entry, "advance"))
      );
    }
    return claims;
  };

  let best = serve(entries);
  // One course at a time can't trade a Y course for two H courses, so give a
  // clause that is still open the first pick when no other clause suffers.
  for (const entry of entries) {
    const rank = rankOf(best.get(entry)!);
    if (rankOf(most.get(entry)!) <= rank) continue;
    const retry = serve([entry, ...entries.filter((other) => other !== entry)]);
    const changes = entries.map((other) => [best.get(other)!, retry.get(other)!] as const);
    if (
      rankOf(retry.get(entry)!) > rank &&
      changes.every(([before, after]) => canTrade(before, after, "finishAtCost")) &&
      openCreditsGained(changes) >= 0
    ) {
      best = retry;
    }
  }
  return best;
}

/**
 * Evaluates a student's completed courses against a program's requirements.
 *
 * `completed` maps course code to an explicit credit weight (or null to use the
 * weight implied by the code). `manualOverrides` holds clause keys the student
 * has marked satisfied by hand — those report `status: "met", manual: true`.
 *
 * Each completed course earns credits in at most one clause, and
 * `allocateCourses` decides which. Clauses that courses alone can settle are
 * served first, then those partly left to the student. Within each group, lists
 * of named courses come before open-ended pools, and the rest follows document
 * order, which makes the result deterministic. Within a clause the order is the
 * one `claimMatches` documents: one branch per `oneOf`, best fit under a cap, and
 * no claiming at all by a pool that cannot be scored.
 *
 * A clause never reports more than it is worth: `earnedCredits` is clamped to
 * the clause's credits, and a manually overridden clause reports at least them
 * (it is "met", so showing it as 0.0 of 2.0 would contradict its own status).
 */
export function evaluateProgram(
  program: DegreeProgram,
  completed: Readonly<Record<string, number | null>>,
  manualOverrides: ReadonlySet<string>,
  options?: { includeAssignments?: boolean },
): ProgramProgress {
  const assignments = options?.includeAssignments ? new Map<ProgramReq, string[]>() : undefined;
  const completion = program.completion;
  const clauses: Record<string, ClauseProgress> = {};

  if (completion === null) {
    return {
      totalCredits: null,
      earnedCredits: 0,
      percent: null,
      clauses,
      metClauses: 0,
      totalClauses: 0,
    };
  }

  // Engineering refreshes in place. Bind checks to the exact requirement and
  // term, with separate slots for repeated rows such as two free electives.
  // A changed clause or a legacy positional check requires reconfirmation.
  const slots = isEngineeringProgram(program.id) ? new Map<string, number>() : null;
  const entries: Entry[] = [];
  const coverage: Entry[] = [];
  let totalClauses = 0;
  /** Credits contributed by overridden clauses that claim nothing at all. */
  let overrideCredits = 0;

  completion.sections.forEach((section, sectionIndex) => {
    section.clauses.forEach((clause, clauseIndex) => {
      if (clause.advisory) return;
      const key = programClauseKey(sectionIndex, clauseIndex);
      let overrideKey = key;
      if (slots) {
        const identity = JSON.stringify([section.label, clause]);
        const slot = slots.get(identity) ?? 0;
        slots.set(identity, slot + 1);
        overrideKey = compactEngineeringCheck(`ae:${slot}:${identity}`);
      }
      totalClauses += 1;

      if (clause.req === null) {
        // Nothing to match against, so an override is all this clause can be.
        const manual = manualOverrides.has(overrideKey);
        const earned = manual ? (clause.credits ?? 0) : 0;
        overrideCredits = round2(overrideCredits + earned);
        clauses[key] = {
          overrideKey,
          status: manual ? "met" : "unknown",
          earnedCredits: earned,
          requiredCredits: clause.credits,
          matchedCourses: [],
          manual,
        };
        return;
      }

      (hasCoverage(clause.req) ? coverage : entries).push({
        key,
        overrideKey,
        req: clause.req,
        cap: clause.credits,
        explicit: !reqHasPool(clause.req),
        checkable: isCheckable(clause.req, clause.credits),
      });
    });
  });

  let earnedCredits = overrideCredits;

  const claims = allocateCourses(
    // A clause that courses can't settle waits for the ones they can.
    [...entries].sort((a, b) =>
      Number(b.checkable) - Number(a.checkable) || Number(b.explicit) - Number(a.explicit)),
    completed,
  );
  /** Courses two clauses require are credited to the first one. */
  const credited = new Set<string>();

  for (const entry of entries) {
    const { claimed, earned, status } = claimMatches(
      entry.req, new Set(claims.get(entry)!.claimed), completed, entry.cap, assignments,
    );
    const repeated = claimed.filter((code) => credited.has(code));
    const matchedCourses = claimed.filter((code) => !credited.has(code));
    for (const code of claimed) credited.add(code);

    // A single Y course may overshoot a 0.5-credit clause; the clause is
    // still only worth what it is worth.
    let clauseEarned = Math.max(
      0,
      round2(Math.min(earned, entry.cap ?? Infinity) - creditsOf(repeated, completed)),
    );

    const manual = manualOverrides.has(entry.overrideKey);
    // A hand-ticked clause counts for its full worth. Taking the max (rather
    // than adding) keeps the courses it already claimed from counting twice.
    if (manual && entry.cap !== null) {
      clauseEarned = Math.max(clauseEarned, entry.cap);
    }

    earnedCredits = round2(earnedCredits + clauseEarned);

    clauses[entry.key] = {
      overrideKey: entry.overrideKey,
      status: manual ? "met" : clauseStatus(status),
      earnedCredits: clauseEarned,
      requiredCredits: entry.cap,
      matchedCourses,
      manual,
    };
  }

  if (coverage.length > 0) {
    const claims = Object.values(clauses);
    const counted = claims.flatMap((clause) => clause.matchedCourses);
    const settled = claims.every((clause) => clause.status !== "unknown" && !clause.manual);
    for (const { key, overrideKey, req } of coverage) {
      const manual = manualOverrides.has(overrideKey);
      clauses[key] = {
        overrideKey,
        status: manual ? "met" : judgeCoverage(req, counted, completed, settled),
        earnedCredits: 0,
        requiredCredits: null,
        matchedCourses: [],
        manual,
      };
    }
  }

  const totalCredits = completion.totalCredits;
  const metClauses = Object.values(clauses).filter(
    (clause) => clause.status === "met",
  ).length;

  // Clause credits are read off the calendar text one clause at a time, so
  // they can add up to more than the program's stated total (an "including"
  // subset counted twice, a hand-ticked clause the courses also cover). Clause
  // figures stay as they are; the program total is clamped so progress never
  // exceeds the requirement.
  if (totalCredits !== null && earnedCredits > totalCredits) {
    earnedCredits = totalCredits;
  }

  // A clause of unknown worth can supply the whole total on its own. The
  // program is only finished once every clause is.
  const mostPercent = metClauses === totalClauses ? 100 : 99;

  return {
    ...(assignments && { assignments }),
    totalCredits,
    earnedCredits,
    percent:
      totalCredits === null || totalCredits <= 0
        ? null
        : Math.min(mostPercent, Math.max(0, round2((earnedCredits / totalCredits) * 100))),
    clauses,
    metClauses,
    totalClauses,
  };
}
