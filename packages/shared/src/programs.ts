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
import { alternativeTotal, resolveMajorAlternatives } from "./major-alternatives";
import { resolveLanguageComponents, resolveSpecialistAlternatives } from "./specialist-alternatives";
import { applyEngineeringElectives, type EngineeringCategory, type EngineeringElectives } from "./engineering-progress";
import {
  applyCreditRoute,
  conditionalAlternative,
  refineChoices,
  streamMinimums,
  trailingAlternative,
  withoutEnrolmentNotes,
} from "./program-choices";
import { createSpecialistRules, meetsSubjectBalance, type SubjectBalance } from "./specialist-requirements";
import { listedCredits, resolveCombinedRules } from "./program-combined";

export type { EngineeringCategory, EngineeringElectives } from "./engineering-progress";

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
      /** A year course is still one course when a count accompanies the amount. */
      minCourses?: number;
      /** Nested minimums are part of the target, not extra credits. */
      minimums?: { level: number; credits: number; exact?: boolean; utscLevel?: true }[];
      /** Shared maximum for listed course codes or subject prefixes. */
      limit?: { courses: string[]; credits: number };
    }
  /** "any 300+ level CSC course", "additional PHL courses to a total of 4.0". */
  | ({ kind: "pool"; maxCredits?: number; minCourses?: number } & PoolSpec)
  /**
   * "(8.0 credits, including at least 0.5 credit at the 400-level)": a minimum or maximum
   * over everything the program already counts. It claims no courses and adds no
   * credits, so it belongs in a clause of its own.
   */
  | ({ kind: "coverage" } & Omit<PoolSpec, "credits"> & { credits: number; courses?: string[]; maximum?: true })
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
  /** Saves a manual check when `programCheckKeys` would name another key. See `keepCheckKeys`. */
  checkKey?: string;
  /** A minimum tied to the sole course chosen in a preceding labelled list. */
  sameGroup?: { credits: number; byCourse: Record<string, string[]> };
  /** Choosing a year course moves credit between two linked selections. */
  creditRoute?: { courses: string[]; credits: number };
  /** A coverage rule can name particular rows instead of the whole program. */
  coverageOf?: string[];
  /** A transcript condition that neither reserves courses nor adds credits. */
  checkOnly?: true | SubjectBalance;
  /** A completed course excludes a required course and permits a replacement. */
  substitution?: { whenCompleted: string; insteadOf: string; replacement: ProgramReq };
  /** Legacy check for another printed version of this same requirement. */
  alternativeCheckKey?: string;
  /** Two linked slots split a year course or waive a missing half credit. */
  sharedCourse?: { code: string; without?: string };
  /** The program total changes with the length of this combination. */
  variableTotal?: true;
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
  engineeringElectives?: EngineeringElectives;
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
  // Both the UTM course description and ERCER2020 say no credit is awarded,
  // despite the H suffix and the calendar's 0.50 field.
  if (code === "MGT010H5") return 0;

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
 * St. George codes carry the level in the first of three digits, or of four in
 * a graduate course ("CDP1000H" -> 1000); UTSC/UTM codes are four letters + two
 * digits, with the fourth letter as the level (A=100 ... D=400). A greedy
 * `[A-Z]{3,4}` must not eat the fourth letter and then read a course-number
 * digit as the level.
 */
export function courseLevel(code: string): number | null {
  const numbered = code.match(/^[A-Z]{3}([1-9])(\d{2,3})(?!\d)/);
  if (numbered) return Number(numbered[1]) * 10 ** numbered[2]!.length;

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

/** Deleted wording still belongs to the printed row, but never to its rule. */
function liveHtml(html: string): string {
  const opening = /<(strike|s|del|[a-z][\w-]*(?=[^>]*\bstyle\s*=\s*["'][^"']*\btext-decoration(?:-line)?\s*:[^;"']*\bline-through\b))\b[^>]*>/gi;
  let match;
  while ((match = opening.exec(html))) {
    const end = findBlockEnd(html, match[1]!, opening.lastIndex);
    if (end === html.length) continue;
    html = html.slice(0, match.index) + " " + html.slice(html.indexOf(">", end) + 1);
    opening.lastIndex = match.index + 1;
  }
  return html;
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

/** A recommendation on one course in a list: "CHM135H1 (recommended)",
 * "(CHM151Y1 strongly recommended)/". */
const COURSE_NOTE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE})\\s*\\((?:strongly\\s+|highly\\s+)?recommended\\)|` +
    `\\(\\s*(${COURSE_CODE_SOURCE})\\s+(?:strongly\\s+|highly\\s+)?recommended\\s*\\)(?=\\s*/)`,
  "gi",
);

/** "1.0 credit from A, OR 0.5 credit from B"; "two of the following selections". */
const ALTERNATIVE_QUANTITIES_RE =
  /\bor\s+(?:(?:an?|any|another|additional|at\s+least|complete|equivalent|further)\s+)*\d(?!00)|\bfollowing\s+selections\b/i;

/** "Any 2 courses (1.0 credit) from A, B": the quantity sits in brackets. */
const COUNTED_CREDITS_RE =
  /\b(?:any\s+)?(?:(?:\d|one|two|three|four)\s+)?courses?\s*\((\d+(?:\.\d+)?)\s*credits?\)\s*(?=from\b(?!\s+Group\b))/gi;

const TOTAL_CREDITS_RE = /^\((\d+(?:\.\d+)?)\s*credits?\b/i;
const LABELLED_TOTAL_RE =
  /^(?:\(?total\s*[:=]|program course requirements:)\s*(\d+(?:\.\d+)?)\s*credits?\b|^total credits:\s*(\d+(?:\.\d+)?)\b/i;
/** An opening line that sums up the rules below it: "At least 9.0 FAH credits,
 * and 2.0 credits in one or more languages", "8.0 credits are required, ...". */
const OVERVIEW_LEAD_RE =
  /^(?:at least \d+(?:\.\d+)? [A-Z]{3} credits, and|\d+(?:\.\d+)? (?:total )?credits?(?: (?:in|of) [A-Z]{3})? are required)\b/i;
/** A program printed as one clause opens with its total: "4.0 credits are
 * required. 1.0 credit: LIN101H5 and LIN102H5 ...". */
const TOTAL_LEAD_RE =
  /^((\d+(?:\.\d+)?) (?:[A-Z]{3} )?credits (?:are required\b(?:[^.:]|\.\d)*[.:]|, including (?:[^.:]|\.\d)*\.))\s+(\S.+)$/i;
/**
 * Openings that state what the whole clause is worth, whatever follows them:
 * "4.0 credits are required.", "Total requirements: 14.5 credits", "5.0 credits
 * BIOA01H3 ...", "6.0 credits at the B-level or above, of which ... D-level.
 * Students must ensure that ...".
 */
const STATED_CREDITS_RE = new RegExp(
  "^(?:(\\d+(?:\\.\\d+)?) (?:[A-Z]{3} )?credits are required[.,:]|" +
    "(?:program requirements )?total requirements: (\\d+(?:\\.\\d+)?) credits?\\b|" +
    `(\\d+(?:\\.\\d+)?) credits? \\[?\\s*(?=${COURSE_CODE_SOURCE})|` +
    "[^.;:\\d]*(\\d+(?:\\.\\d+)?) credits?\\b(?:[^.;:]|\\.\\d)*\\b(?:of which|including)\\b(?:[^.;:]|\\.\\d)*level\\.\\s+[A-Z(*])",
  "i",
);
const SUBJECT_CREDITS_RE =
  /^\(?(\d+(?:\.\d+)?)\s+[A-Z]{3,4}(?:\s*\/\s*[A-Z]{3,4})*\s+credits?\b/;
/** An amount with words before its unit: "3.5 additional ANT credits", "5.0
 * additional 300+ level ECO credits", "3.0 to 3.5 additional credits". */
const WORDED_CREDITS_RE =
  /^(?:at\s+least\s+|an?\s+(?:additional|further)\s+)?(\d+(?:\.\d+)?)(?:\s*(?:to|[-–])\s*\d+(?:\.\d+)?)?\s+(?:(?!credits?\b)[^\s.,;:()]+\s+){1,8}credits?\b/i;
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

/** Two half courses and the year course that covers both, in one subject:
 * "(MAT148H1, MAT149H1/ MAT137Y1)". The slash would only offer the year course
 * in place of the second half. */
const PAIR_OR_YEAR_RE =
  /\(\s*(([A-Z]{3,4})\d{2,3}H\d)\s*,\s*(\2\d{2,3}H\d?)\s*\/\s*(\2\d{2,3}Y\d)\s*(?:\)|(?=;))/g;
/** The same without brackets, which only first-year courses use:
 * "Computer Programming: CSC108H1, CSC148H1/ CSC110Y1". */
const FIRST_YEAR_PAIR_RE =
  /(?<=^|[:;]|\bfrom)\s*(([A-Z]{3})1\d\dH\d)\s*,\s*(\2(1\d\d)H\d)\s*\/\s*(\2(?!\4)1\d\dY\d)\s*(?=;|$)/g;
/** "ECO101H1 and ECO102H1 or ECO105Y1", "SLA107Y1/ SLA117H1 and SLA118H1",
 * "ECO101H1 & ECO102H1 (with an average of 67%) or ECO105Y1". */
const HALVES_OR_YEAR_RE =
  /\b(([A-Z]{3})1\d{2}H\d)\s+(?:and|&)\s+(\2\d{3}H\d(?:\s*\([^()A-Z]*\))?)\s*(\/|\bor\b)\s*(?=\2\d{3}Y\d)/g;
const YEAR_OR_HALVES_RE =
  /\b(([A-Z]{3})\d{3}Y\d\s*(?:\/|\bor\b)(?:\s*\2\d{3}[HY]\d\s*(?:\/|\bor\b))*)\s*(\2\d{3}H\d)\s+(?:and|&)\s+(\2\d{3}H\d)/g;

/** "ECO101H1+ ECO102H1/ ECO105Y1" is a pair, but "PCJ360H1+ PCJ362H1/ PCJ363H1"
 * can offer the last one in place of the second. */
const PLUS_PAIR_RE = new RegExp(
  `(?<!\\()(${COURSE_CODE_SOURCE})\\s*\\+\\s*(${COURSE_CODE_SOURCE})(?!\\s*/\\s*(?:\\d|[A-Z]{3}\\d{3}H))`,
  "g",
);

/**
 * Regroups wordings the grammar would misread. Only the parse uses the result:
 * the clause keeps the calendar's own text.
 */
function regroupOptions(text: string): string {
  // "Any combination" permits a math half-course and a physics half-course.
  // Parentheses only organize the choices here. Keep explicit "and" pairs.
  text = text.replace(/\bcredits? from any combination of \([^;]+/i, (options) =>
    options.replace(/any combination of /i, "")
      .replace(new RegExp(`\\(\\s*((?:${COURSE_CODE_SOURCE}\\s*[,/]\\s*)+${COURSE_CODE_SOURCE})\\s*\\)`, "g"), "$1"));
  // A minimum immediately following the final code of a list qualifies it.
  text = text.replace(/([HY]\d) (\d+(?:\.\d+)? credits? must be at the \d00-level)\.?$/i, "$1, including $2");
  return text
    .replace(PAIR_OR_YEAR_RE, "(($1, $3)/ $4)")
    .replace(ONE_OR_BOTH_RE, "$1/ $2")
    // "[or (SOCA03Y3) or (SOCA01H3) and (SOCA02H3)]"
    .replace(BRACKETED_PAIR_RE, "$1($2 and $3)")
    .replace(OR_COMBINATION_RE, " or ($1 and $2)")
    .replace(UNCLOSED_TITLE_RE, "$1)")
    .replace(EXAMPLES_RE, (list) => list.replace(LIST_BREAK_RE, "/ "))
    .replace(OR_LIST_RE, (list) => list.replace(LIST_BREAK_RE, "/ "))
    .replace(NUMBERED_AMOUNT_RE, "")
    // "One full-course equivalent from the following list"
    .replace(WORDED_AMOUNT_RE, (_, count: string, unit: string) =>
      `${(NUMBER_WORDS.indexOf(count.toLowerCase()) + 1) * (/^(?:half|courses)/i.test(unit) ? 0.5 : 1)} credits `)
    .replace(FIRST_YEAR_PAIR_RE, " ($1, $3)/ $5")
    .replace(HALVES_OR_YEAR_RE, "($1 and $3) $4 ")
    .replace(YEAR_OR_HALVES_RE, "$1 ($3 and $4)")
    .replace(PLUS_PAIR_RE, "($1 and $2)");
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
  if (RECOMMENDED_RE.test(text) || /^first year [A-Z]{3,4}\d{2,3}[HY]\d is recommended but not required\.?$/i.test(text)) return true;
  if (/^\(?\s*(?:the courses |the sequence )?[\s[(]*[A-Z]{3,4}\d{2,3}[HY]\d(?:[\s,/]*(?:and )?[A-Z]{3,4}\d{2,3}[HY]\d)*[\s)\]]+(?:(?:is|are) )?recommended[.)\s]*(?:upper years:)?$/i.test(text)) return true;
  if (!/\b(?:must|required|permission|grade|approval|credits?|FCEs?)\b/i.test(text) &&
      /^(?:other relevant [a-z ]+ courses, depending on the student's interests|in the [a-z ]+, you should prefer courses)\b/i.test(text)) return true;
  if (!/\b(?:must|required|permission|grade|approval)\b/i.test(text) &&
      /^(?:it is (?:strongly )?recommended that students|the following courses are highly recommended|students [^.]*are (?:strongly )?encouraged to take|if you are interested in taking [^.]+ it is recommended that you take)\b/i.test(text)) return true;
  if (/^\(?\s*[A-Z]{3,4}\d{2,3}[HY]\d(?:\s*\/\s*[A-Z]{3,4}\d{2,3}[HY]\d)* recommended in (?:first|1st) year\)?\.?$/i.test(text) ||
      /^\(\s*[A-Z]{3,4}\d{2,3}[HY]\d is encouraged, but not required\)$/i.test(text)) return true;
  // Prose with neither a course nor a credit figure cannot be a requirement.
  const normalized = normalizeCreditUnits(text);
  const isRule = WORDED_CREDITS_RE.test(normalized) &&
    !/^(?:[^.*]|\.\d)*\b(?:recommended|encouraged|fulfill?ing the following)\b/i.test(normalized);
  if (!hasCourses && !isRule && !ANY_CREDITS_RE.test(normalized) && !SUBJECT_CREDITS_RE.test(text)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Requirement tokenizer
// ---------------------------------------------------------------------------

interface PoolSpec extends LevelInfo {
  credits: number | null;
  /** Last digit of the course code for a campus-specific pool. */
  campus?: "1" | "3" | "5";
  /** A mixed list can name a department offered on a different campus. */
  otherCampuses?: Record<string, ("1" | "3" | "5")[]>;
  /** A bracket headed "one of the following" permits one course of either weight. */
  singleCourse?: true;
  halfCoursesOnly?: true;
  subject?: string;
  subjects?: string[];
  excludes?: string[];
  /** "SOC317H1 – SOC354H1": first and last course of a numbered run. */
  between?: [string, string];
  description: string;
}

type TokenBody =
  | { k: "course"; code: string; grade?: string }
  | { k: "pool"; pool: PoolSpec }
  | { k: "credits"; credits: number; raw: string }
  /** A level with no subject beside it. It narrows the amount or options next to it. */
  | { k: "level"; level: LevelInfo; excludes: string[] }
  | { k: "minimum"; minimum: Minimum }
  /** ", excluding A, B" after a list of options. */
  | { k: "excludes"; codes: string[] }
  /** A bracket between an amount and its options that states a rule in prose. */
  | { k: "condition"; text: string }
  /** `list` when a colon announces the options one by one. */
  | { k: "from"; list?: boolean }
  | { k: "text"; text: string }
  /** "any two of", "at least one of": a number of options, not an amount. */
  | { k: "count"; count: number; credits: number | null; list: boolean; condition?: string }
  /**
   * `&` is the "including" / "of which" separator: an ANDed subset clause. `|`
   * is an "or" between whole groups, as in "A and B, or C"; `strong` when it is
   * printed as "OR" or "(or)". `and` marks a comma or word that means "and", and
   * `or` a semicolon with "or" after it.
   */
  | { k: "op"; v: ";" | "," | "/" | "&" | "|"; and?: boolean; or?: boolean; strong?: boolean }
  | { k: "lparen" }
  | { k: "rparen" };

/** `start` is the token's offset in the text, so a leaf can quote the source. */
type Token = TokenBody & { start: number };

interface LevelInfo {
  /** A UTSC letter level requires a UTSC course, even at the same numeric level. */
  utscLevel?: true;
  minLevel?: number;
  levels?: number[];
}

/** "300", "300+", or the letter UTSC prints for the same four years. */
const LEVEL_SOURCE = "(?:[1-9]00(?:\\s?\\+)?(?![\\dHY])|[A-D](?![A-Za-z0-9]))";
const LEVEL_WORD_SOURCE = "\\s*-?\\s*(?:[Ll]evels?|LEVELS?|[Ss]eries)\\b\\+?";
const LEVEL_JOIN_SOURCE = "(?:\\s*[-–]?\\s*(?:[/,&–-]|\\b(?:and/or|or|and|to|OR|AND)\\b)\\s*)+";
const LEVEL_LIST_RE = new RegExp(
  `^${LEVEL_SOURCE}(?:(?:${LEVEL_WORD_SOURCE})?${LEVEL_JOIN_SOURCE}${LEVEL_SOURCE})*`,
);
const LEVEL_WORD_RE = new RegExp(`^${LEVEL_WORD_SOURCE}(?:\\s+(?:level|series)\\b)?`);
const LEVEL_RANGE_RE = /([1-9]00|\b[A-D])\s*(?:[-–]|-?\s*to)\s*(?=([1-9]00|[A-D]\b))/g;
const OPEN_ENDED_RE = /^,?\s*(?:or|and)\s+(?:above|higher|up|beyond)\b/i;

function levelValue(level: string): number {
  return /\d/.test(level) ? Number.parseInt(level, 10) : (level.charCodeAt(0) - 64) * 100;
}

/**
 * Reads the level at the start of `text`: "300-level", "300+ level",
 * "300-/ 400-level", "200-level or above", "400-series" and, at UTSC, "C- and/or
 * D-level". `named` is false when only a "+" shows that the number is a level
 * ("CHM 200+ courses"), which needs a subject beside it.
 */
function matchLevels(text: string): { len: number; info: LevelInfo; named: boolean } | null {
  const list = text.match(LEVEL_LIST_RE);
  if (!list) return null;
  let len = list[0].length;
  const take = (pattern: RegExp): boolean => {
    const match = text.slice(len).match(pattern);
    len += match?.[0].length ?? 0;
    return match !== null;
  };
  const openBefore = take(OPEN_ENDED_RE);
  const named = take(LEVEL_WORD_RE);
  const openAfter = take(OPEN_ENDED_RE);
  const open = openBefore || openAfter || text.slice(0, len).includes("+");
  if (!named && !open) return null;

  const levels = new Set(
    [...list[0].matchAll(/[1-9]00|\b[A-D]\b/g)].map((match) => levelValue(match[0])),
  );
  for (const range of list[0].matchAll(LEVEL_RANGE_RE)) {
    for (let level = levelValue(range[1]!); level < levelValue(range[2]!); level += 100) {
      levels.add(level);
    }
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const info: LevelInfo = open ? { minLevel: sorted[0]! } : { levels: sorted };
  // "C-level or 300-level" explicitly allows either campus format.
  if (!/\d/.test(list[0])) info.utscLevel = true;
  return { len, named, info };
}

/** Three capitals that the calendars print where a subject code could stand. */
const NOT_SUBJECTS = new Set([
  "ALL", "AND", "ANY", "ARE", "BBA", "BCS", "CFE", "CIE", "CMS", "CPA", "DVS",
  "EXT", "FCE", "FYF", "GIS", "GPA", "HBA", "HIV", "HRM", "ICM", "III", "IRP",
  "LSM", "MAJ", "MIB", "NCR", "NON", "NOT", "ONE", "PGO", "RPS", "SCI", "SDF",
  "SOA", "SPE", "THE", "TWO", "UTM", "VEE", "VII", "WHO",
]);
/** A code can touch its level: "STA300+", "PSL400-series", "MDSB-level". */
const SUBJECT_SOURCE =
  "([A-Z]{3})(?:(?![A-Za-z0-9]|-[a-z])|(?=[1-9]00(?:\\s?\\+|[\\s-]*(?:level|series)))|(?=[A-D]\\s?-\\s?level))";
const SUBJECT_RE = new RegExp(`^${SUBJECT_SOURCE}`);
const NEXT_SUBJECT_RE = new RegExp(
  `^(?:\\s*[/,]\\s*(?:(?:and/or|and|or)\\s+)?|\\s+(?:and/or|and|or)\\s+)${SUBJECT_SOURCE}`,
);

interface SubjectList {
  subjects: string[];
  /** Where each subject ends, so a caller can give the last ones back. */
  ends: number[];
}

/** Reads "CSC", "CIN/VCC" or "INS, JFP, JIG or JPI" at the start of `text`. */
function matchSubjects(text: string): SubjectList | null {
  const list: SubjectList = { subjects: [], ends: [] };
  for (;;) {
    const end = list.ends.at(-1) ?? 0;
    const next = text.slice(end).match(end ? NEXT_SUBJECT_RE : SUBJECT_RE);
    if (!next || NOT_SUBJECTS.has(next[1]!)) break;
    list.subjects.push(next[1]!);
    list.ends.push(end + next[0].length);
  }
  return list.subjects.length > 0 ? list : null;
}

/** Consumes a trailing `except A, B and C` exclusion list. */
function matchExclusions(rest: string): { len: number; codes: string[] } | null {
  const bracket = rest.match(/^\s*\(\s*((?:except|excluding)\b[^()]*)\)/i);
  if (bracket) {
    const inner = matchExclusions(bracket[1]!);
    // "(excluding STA310H5, STA399H1; STA399H1 may be considered ...)".
    if (inner && /^\s*(?:$|;)/.test(bracket[1]!.slice(inner.len))) {
      return { len: bracket[0].length, codes: inner.codes };
    }
    return null;
  }
  const head = rest.match(/^\s*[,.]?\s*(?:except(?:ing|\s+for)?|exclud(?:ing|es)|other\s+than|but\s+(?:not|cannot\s+be)|with\s+the\s+exception\s+of)\b\s*:?/i);
  if (!head) return null;

  let len = head[0].length;
  const codes: string[] = [];

  // Consume course codes plus the connective punctuation between them, and
  // stop at the first thing that is not part of the exclusion list.
  for (;;) {
    const tail = rest.slice(len);
    const step = tail.match(
      new RegExp(
        `^\\s*(?:(?:and|or|those\\s+listed\\s+in\\s+group\\s+[A-Z]|the\\s+following(?:\\s+(?:language\\s+)?courses)?)\\s*[,/:]?\\s*)*(${COURSE_CODE_SOURCE})\\s*[,/]?`,
        "i",
      ),
    );
    // "any MAT course except MAT390H1, MAT391H1 STA414H1": the list has moved on.
    const isJoined = codes.length === 0 || /[,/]\s*$/.test(rest.slice(0, len)) || !tail.trimStart().startsWith(step?.[1] ?? "");
    if (!step || !isJoined) break;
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

const COURSES_RE = /^\s+(?:half[- ])?(?:courses?|offerings)\b(?:\(s\))?/i;
const CAMPUS_PREFIX_RE = /^(UTM|UTSC|UTSG) (?=[A-Z]{3}\b)/;
const CAMPUS_SUFFIX_RE =
  /^\s+(?:chosen from courses )?(?:taken|offered) at (?:the )?(?:U of T )?(Mississauga|St\. George|Scarborough|UTM|UTSC|UTSG) campus\b/;

function campusDigit(name: string): "1" | "3" | "5" {
  if (name === "UTM" || name === "Mississauga") return "5";
  if (name === "UTSC" || name === "Scarborough") return "3";
  return "1";
}

/** What can follow a list of bare codes ("2.0 credits in FSL or FRE, ..."). Any
 * other word may be a condition, such as "in FRE taught in French". */
const SUBJECTS_END_RE =
  /^\s*(?:$|[.,;:)\]/(]|\d|(?:and|or|and\/or|including|of\s+which|with\s+at\s+least|excluding|except|other\s+than)\b)/i;

/**
 * Matches a "pool" phrase: an open-ended set of courses described by subject
 * and/or level rather than enumerated, e.g. "any 300-/400-level CSC course
 * except CSC369H1", "FAH or VCC at the 300 level" or "additional PHL courses".
 * In a list of `options`, the subject codes can stand on their own.
 */
function matchPool(rest: string, options = false): { len: number; pool: PoolSpec } | null {
  let len = rest.match(/^(?:(?:any|all|either|additional|other|further|more|remaining)\s+)*/i)![0].length;
  const take = (pattern: RegExp): boolean => {
    const match = rest.slice(len).match(pattern);
    len += match?.[0].length ?? 0;
    return match !== null;
  };

  let subjects: string[] | undefined;
  let level: LevelInfo = {};

  const takeSubjects = (list: SubjectList | null, count = list?.subjects.length ?? 0): void => {
    if (!list || count === 0) return;
    subjects = [...new Set(list.subjects.slice(0, count))];
    len += list.ends[count - 1]!;
  };
  /** Consumes `[at the] <level phrase>` at the current position, if present. */
  const takeLevel = (): boolean => {
    const lead = rest.slice(len).match(/^(?:\s*,?\s*(?:at|on)\s+(or\s+above\s+)?(?:the\s+)?|\s*-?\s*)/i)!;
    const after = rest.slice(len + lead[0].length);
    const match = matchLevels(after);
    // "200-300 pages": a bare number needs a subject on either side.
    if (!match || (!match.named && !subjects && !matchSubjects(after.slice(match.len).trimStart()))) return false;
    level = match.info;
    if (lead[1] && level.levels) {
      level.minLevel = level.levels[0]!;
      delete level.levels;
    }
    len += lead[0].length + match.len;
    return true;
  };

  const prefix = rest.slice(len).match(CAMPUS_PREFIX_RE);
  if (prefix) len += prefix[0].length;
  takeSubjects(matchSubjects(rest.slice(len)));
  let matched = false;
  if (subjects) {
    // "CSC 300-level courses", "CSC courses at the 200-/300-/400 level".
    matched = take(COURSES_RE);
    matched = takeLevel() || take(/^\s+at\s+any\s+level\b/i) || matched;
    matched ||= /^\s*\((?:excluding|except)\b/.test(rest.slice(len)) ||
      (options && SUBJECTS_END_RE.test(rest.slice(len)));
  } else if (takeLevel()) {
    // "300+ level ECO courses", "300+ level courses in ECO".
    matched = true;
    const gap = rest.slice(len)
      .match(/^\s+(?:courses?\s+(?:in|from)\s+|in\s+(?=[A-Z]{3}\b)|from\s+(?=[A-Z]{3}\s+courses?\b))?/i)?.[0] ?? "";
    const found = gap ? matchSubjects(rest.slice(len + gap.length)) : null;
    // "at the 200 level in FRE taught in French" is more than a subject.
    const after = rest.slice(len + gap.length + (found?.ends.at(-1) ?? 0));
    const list = /^\s+in\s/i.test(gap) && !COURSES_RE.test(after) && !SUBJECTS_END_RE.test(after) ? null : found;
    // In "300-level PHY/CHM 400-level" the second level has its own subject.
    const own = list && /^\s*(?:at\s+the\s+)?[1-9]00/.test(rest.slice(len + gap.length + list.ends.at(-1)!));
    const count = list ? list.subjects.length - (own ? 1 : 0) : 0;
    if (count > 0) len += gap.length;
    takeSubjects(list, count);
  }
  if (!matched) return null;
  take(COURSES_RE);
  // "300-level CAS courses (including JHA, JPA, and SAS)".
  const joint = subjects && rest.slice(len).match(/^\s*\(including\s+([^()]+?)(?:\s+courses)?\)/i);
  const joined = joint && matchSubjects(joint[1]!);
  if (joined && joined.ends.at(-1) === joint[1]!.length) {
    subjects = [...new Set([...subjects!, ...joined.subjects])];
    len += joint[0].length;
  }

  const suffix = prefix ? null : rest.slice(len).match(CAMPUS_SUFFIX_RE);
  if (suffix) len += suffix[0].length;
  const campus = prefix?.[1] ?? suffix?.[1];
  const excludes = matchExclusions(rest.slice(len));
  if (excludes) len += excludes.len;

  return {
    len,
    pool: {
      credits: null,
      ...subjectFields(subjects),
      ...(campus ? { campus: campusDigit(campus) } : {}),
      ...level,
      ...(excludes && excludes.codes.length > 0 ? { excludes: excludes.codes } : {}),
      description: rest.slice(0, len).replace(/\s+/g, " ").trim(),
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

function levelOf({ minLevel, levels, utscLevel }: PoolSpec): LevelInfo {
  const info: LevelInfo = minLevel !== undefined ? { minLevel } : levels ? { levels } : {};
  if (utscLevel) info.utscLevel = true;
  return info;
}

function subjectFields(subjects: string[] | undefined): Pick<PoolSpec, "subject" | "subjects"> {
  if (!subjects) return {};
  return subjects.length === 1 ? { subject: subjects[0]! } : { subjects };
}

const LEVEL_FIRST_RE =
  /^(?:at\s+(?:the\s+)?)?([^,;()]*?\b[Ll]evels?(?:\s+(?:or|and)\s+(?:above|higher))?)\s+(?:in|from|of)\s+(?=[A-Z]{3})/;

/** Parse a complete subject/level qualifier. A prefix match could silently
 * discard conditions such as a required grade or department approval. */
export function parseCoursePool(qualifier: string): Extract<ProgramReq, { kind: "pool" }> | null {
  // "at the B-level in EES courses" means "B-level EES courses".
  const text = qualifier.replace(LEVEL_FIRST_RE, "$1 ");
  const match = matchCourseRange(text) ?? matchPool(text);
  if (!match || match.len !== text.length) return null;
  return { kind: "pool", ...match.pool, description: qualifier };
}

const AMOUNT_LEAD_SOURCE =
  "(?:(?:at\\s+least|to\\s+a\\s+total\\s+of|a\\s+total\\s+of|to|(?:an?\\s+)?(?:additional|further)|up\\s+to|any|an?(?=\\s+[\\d.]))\\s+)*";
const MORE_SOURCE = "(?:additional|further|more|other|remaining)";
const CREDITS_RE = new RegExp(
  `^${AMOUNT_LEAD_SOURCE}(\\d+(?:\\.\\d+)?)\\s*(?:${MORE_SOURCE}\\s+)?credits?\\b`,
  "i",
);
const AMOUNT_RE = new RegExp(
  `^${AMOUNT_LEAD_SOURCE}(\\d{1,2}(?:\\.\\d+)?)\\s+(?:${MORE_SOURCE}\\s+)?`,
  "i",
);

/**
 * Reads an amount whose level or subject comes before the word "credits": "2.0
 * PHL credits at the 300+ level", "5.0 additional 300+ level ECO credits".
 */
function matchQualifiedCredits(
  rest: string,
): { len: number; amountLen: number; credits: number; pool: PoolSpec } | null {
  const amount = rest.match(AMOUNT_RE);
  // "to a total of 7.0 CHM credits" also counts the courses above it.
  if (!amount || /^to\b/i.test(amount[0])) return null;
  const amountLen = amount[0].length;
  const qualifier = rest.slice(amountLen);
  const level = matchLevels(qualifier);
  const gap = level ? (qualifier.slice(level.len).match(/^\s+/)?.[0].length ?? 0) : 0;
  const start = level ? level.len + gap : qualifier.match(CAMPUS_PREFIX_RE)?.[0].length ?? 0;
  const subjects = matchSubjects(qualifier.slice(start));
  if (!level && !subjects) return null;
  const end = start + (subjects?.ends.at(-1) ?? -gap);
  const unit = qualifier.slice(end).match(/^\s+credits?\b/i);
  if (!unit) return null;

  // "PHL credits at the 300+ level" means "PHL courses at the 300+ level".
  const lead = qualifier.slice(0, end) + " courses";
  const match = matchPool(lead + qualifier.slice(end + unit[0].length));
  if (!match) return null;
  const len = amountLen + match.len - lead.length + end + unit[0].length;
  const description = rest.slice(amountLen, len).replace(/\s+/g, " ").trim();
  return {
    len, amountLen, credits: Number.parseFloat(amount[1]!),
    pool: { ...match.pool, description },
  };
}

/** A subset of an amount that is already required, stated by level. */
interface Minimum {
  credits: number;
  pool: PoolSpec;
  /** Whether it qualifies the amount just before it, not everything so far. */
  direct: boolean;
  raw: string;
}

/** "including at least", "of which one", "(a minimum of", "Of these, ". */
const MINIMUM_LEAD_RE = new RegExp(
  "^((?:including|include|to\\s+include|(?:which\\s+)?must\\s+include|(?:out\\s+)?of\\s+which|of\\s+these(?:\\s+[\\d.]+)?(?:\\s+(?:courses|credits?))?|with)\\b\\s*,?\\s*)?" +
    "((?:at\\s+least|a\\s+minimum\\s+of|minimum(?:\\s+of)?|no\\s+(?:less|fewer)\\s+than)\\s+)?" +
    "(?:(?:one|an?(?:\\s+(?:further|additional))?)\\s+(?=[\\d.]))?",
  "i",
);
/** "0.5 credit at", "1.0 of which must be taken at", "one half-course at". */
const MINIMUM_AMOUNT_RE = new RegExp(
  "^(\\d*\\.\\d+|\\d|one|an?)(?![\\d.])(\\s*(?:additional\\s+)?credits?\\b|\\s+(?:half[- ]?)?course\\b)?" +
    "(\\s+of\\s+which\\b)?" +
    "(\\s+(?:must|should|has\\s+to|have\\s+to|needs?\\s+to|to)\\s+be\\b(?:\\s+(?:taken|completed|chosen|selected|earned|an?(?=\\s+[1-9]00)))?)?" +
    "(?:\\s+(?:from|in|of)\\b)?\\s*",
  "i",
);

function matchMinimum(
  text: string,
  mustIntroduce: boolean,
): { len: number; minimum: Minimum; introduced: boolean } | null {
  const lead = text.match(MINIMUM_LEAD_RE)!;
  const [, intro, quantity] = lead;
  const rest = text.slice(lead[0].length);
  let introduced = Boolean(intro);
  let direct = /^(?:incl|to|which|must|out|of\s+which|with)/i.test(intro ?? "");
  let match = matchQualifiedCredits(rest);
  if (!match) {
    const amount = rest.match(MINIMUM_AMOUNT_RE);
    if (!amount) return null;
    const [all, credits, unit, ofWhich, must] = amount;
    const isNumber = /\d/.test(credits!);
    if (!unit && (!isNumber || !(intro || quantity || ofWhich || must))) return null;
    // One course is at least 0.5 credit. More courses can be any mix of weights.
    if (isNumber && /course/i.test(unit ?? "")) return null;
    introduced ||= Boolean(ofWhich || must);
    direct ||= Boolean(ofWhich);
    const found = matchPool(rest.slice(all.length), true);
    if (!found) return null;
    match = {
      len: all.length + found.len, amountLen: 0, pool: found.pool,
      credits: isNumber ? Number.parseFloat(credits!) : /course/i.test(unit!) ? 0.5 : 1,
    };
  }
  const { pool, credits } = match;
  const len = lead[0].length + match.len;
  // "3.0 credits with at least 1.5 credits from PCL courses: PCL298H1/ ...".
  const beforeList = (introduced || Boolean(quantity)) && /^\s*:/.test(text.slice(len));
  if (mustIntroduce && !introduced && !(beforeList && poolSubjects(pool).length > 0)) return null;
  if ((pool.minLevel === undefined && !pool.levels && !beforeList) || pool.excludes) return null;
  const raw = text.slice(0, len).replace(/\s+/g, " ").trim();
  return { len, introduced, minimum: { credits, pool, direct, raw } };
}

/**
 * Reads level minimums over credits that are already required: "of which at
 * least 1.0 credit must be at the C- or D-level", "including 0.5 credit at the
 * 400-level and 1.0 credit at the 300-level". On its own such a phrase does
 * not say which department the courses come from.
 */
function matchMinimums(
  rest: string,
  { bracketed = false, open = false, openToList = false } = {},
): { len: number; minimums: Minimum[] } | null {
  const minimums: Minimum[] = [];
  let len = 0;
  for (;;) {
    const gap = minimums.length ? rest.slice(len).match(/^\s*,?\s*(?:and\s+)?/i)![0].length : 0;
    const match = matchMinimum(rest.slice(len + gap), !bracketed && !minimums.length);
    // A further amount with a subject of its own is another requirement.
    const isOther = match !== null && !match.introduced && minimums.length > 0 &&
      poolSubjects(match.minimum.pool).some((subject) => !poolSubjects(minimums[0]!.pool).includes(subject));
    if (!match || isOther) break;
    len += gap + match.len;
    minimums.push({ ...match.minimum, direct: match.minimum.direct || bracketed || Boolean(minimums[0]?.direct) });
  }
  if (!minimums.length) return null;
  // "including 0.5 credit at the 400-level from A or B" names its own options,
  // unless the options of the whole amount are still to come.
  const next = rest.slice(len);
  if (/^\s*(?:in|of|on|for|that|which|where|with|taught|offered)\b(?!\s+(?:which|at\s+least)\b)/i.test(next)) return null;
  if (!open && /^\s*(?:chosen\s+|selected\s+|taken\s+)?from\b/i.test(next)) return null;
  if (!openToList && /^\s*:/.test(next)) return null;
  return { len, minimums };
}

/**
 * "including" / "of which" introduce a constraint on a *subset* of what was
 * just required, rather than an additional requirement. They are ANDed on, but
 * their credits are not added to the clause total (see `creditsForClause`).
 */
const SUBSET_MARKER_RE = /^(?:including|of\s+which|(?:which\s+)?must\s+include|to\s+include(?=\s+(?:at\s+least\s+)?\d))\b/i;

/**
 * Filler that links a credit quantifier to its option list, e.g. "of courses in
 * total selected from among the following groups:". Matched case-sensitively so
 * capitalised content ("Group A:", "Any 300-level ...") is never swallowed.
 */
const FROM_FILLER_RE =
  /^(?:selected|chosen|taken|from|of|in|among|amongst|the|following|list|lists|groups?|combinations|courses?|total|these|below|credit|credits)\b/;

/** The start of a list of courses. */
const LIST_RE = new RegExp(`^\\s*[([]?\\s*${COURSE_CODE_SOURCE}`);

/** ", or an equivalent 0.5 credit ...", ", or 0.5 credit from ...". */
const OR_AMOUNT_RE = /^or\s+(?:(?:an?|another|any\s+other)\s+)?(?:equivalent\s+)?(?=\d+(?:\.\d+)?\s*credits?\b)/i;

/**
 * A number of courses to pick from the list after it: "any two of", "One course
 * from:", "At least two of the following four options:", "Six of the following
 * half courses:", "Any 4 half courses (2.0 credits) from", "Two courses from the
 * BCH 400-series lecture courses:".
 */
const COUNT_RE = new RegExp(
  "^(?:(?:choose|select|take|complete|any|at\\s+least|a\\s+minimum\\s+of)\\s+)*" +
    `(${NUMBER_WORDS.join("|")}|\\d{1,2}(?![\\d.]))\\s+` +
    "(?:(?:additional|further|more|other|[1-4]00(?:\\+|-level))\\s+)*(?:half[- ])?(?:courses?\\s+)?" +
    "(?:or\\s+the\\s+equivalent\\s+)?(?:\\(\\s*([\\d.]+)\\s*credits?\\s*\\)\\s*)?" +
    "(?:at\\s+the\\s+[1-4]00\\+?[- ]level,?\\s+)?(?:(?:chosen|selected|drawn|taken)\\s+)?(?:of|from|among)\\b\\s*(?:either\\b\\s*)?" +
    "(?:(?:the|these)\\s+following(?:\\s+(?!if\\b|not\\b|unless\\b|except|excluding)[a-z][a-z-]*){0,5}|these|(?<=courses?\\s+from\\s+)the\\s+[^:;,()]{3,60}(?=:))?\\s*" +
    `(?:\\(\\s*([\\d.]+)\\s*credits?\\s*\\)\\s*|,?\\s*(one\\s+of\\s+which\\s+[^:;,()]{3,40})(?=:))?(:?)\\s*(?=[([]*\\s*${COURSE_CODE_SOURCE})`,
  "i",
);
/** "no more than one of", "only one from": a limit asks for nothing. */
const CAP_END_RE = /\b(?:than|maximum(?: of)?|only|to(?: a total of)?)$/i;

/** The "or" in "Either GGR491Y1 or one of GGR416H1, GGR492H1 and 0.5 credit ...". */
function endsEither(tokens: readonly Token[], rest: string): boolean {
  const [first] = tokens;
  return first?.k === "text" && /^either$/i.test(first.text) && COUNT_RE.test(rest.replace(/^or\s+/i, ""));
}

/** "or" before a course or a list, so not before a condition in prose. */
function matchOrGroup(rest: string): string | null {
  const lead = rest.match(/^or\s+(?:(?:either|both|a\s+combination\s+of)\s+)?/i)?.[0];
  if (!lead) return null;
  const after = rest.slice(lead.length);
  return LIST_RE.test(after) || COUNT_RE.test(after) ? lead : null;
}

/**
 * A closing remark about courses the clause already has: "* Students may use up
 * to 0.5 VPHB-level credit", "Only 1.0 credit from 100-level ENG courses may be
 * counted. We do not accept ENG100H1", "Of the total 12.0 credits in the
 * program, 4.0 credits must be at the 300/400 level".
 */
const ASIDE_RE = new RegExp(
  "^(?:\\*\\s*students?\\s+(?:may|can)|students?\\s+(?:may|can)\\s+(?:substitute|use)(?!.*\\.\\s+at\\s+least)|in\\s+consultation\\s+with\\b[^.]*\\bmay\\s+(?:count|qualify)|" +
    `(?:${COURSE_CODE_SOURCE}\\s*,?\\s+(?:or\\s+)?)+(?:may\\s+also\\s+be\\s+used|can\\s+be\\s+used\\s+as)|` +
    "only\\s+[\\d.]+\\s+credits?\\s+from\\b.*?\\bmay\\s+be\\s+counted|" +
    "of\\s+the\\s+total\\s+[\\d.]+(?:\\s*-\\s*[\\d.]+)?\\s+credits?|of\\s+the\\s+[\\d.]+\\s+credits?\\s+required)\\b.*$",
  "i",
);

/** "(at least 1.0 credit must be from Group 1) from: ...". Other notes in
 * brackets only give advice: "(please note prerequisites) from: ...". */
const CONDITION_RE =
  /^\(\s*((?:at\s+least|a\s+minimum\s+of|including|of\s+which|with|\d|must)\b[^()]*\bcredits?\b[^()]*)\)(?=\s*(?::|from\b))/i;

/** Whether an option list is still open, as after "2.0 credits from BIO, ". */
function inOptionList(tokens: readonly Token[]): boolean {
  let depth = 0;
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]!;
    if (token.k === "rparen") depth += 1;
    else if (token.k === "lparen") depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (token.k === "credits" || token.k === "from") return true;
    else if (token.k === "text" && !isJunkText(token.text)) return false;
    else if (token.k === "op" && token.v === "&") return false;
  }
  return false;
}

/**
 * Whether the last amount still waits for its options. A colon can also bring
 * the list after a subject: "2.0 MAT credits at the 300+ level: MAT301H1/ ...".
 */
function awaitsOptions(tokens: readonly Token[], afterSubject = false): boolean {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]!;
    if (token.k === "credits") return true;
    if (token.k === "pool" && afterSubject) {
      while (tokens[i - 1]?.k === "from") i -= 1;
      return tokens[i - 1]?.k === "credits";
    }
    if (token.k === "op" ? token.v !== "," : token.k === "course" || token.k === "pool") return false;
    if (token.k === "lparen" || token.k === "rparen") return false;
  }
  return false;
}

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
  let bufferStart = 0;
  let i = 0;

  const push = (token: TokenBody, start = i): void => {
    tokens.push({ ...token, start });
  };
  const flush = (): void => {
    const joined = buffer.join(" ").replace(/\s+/g, " ").trim();
    if (joined.length > 0 && /[a-z0-9]/i.test(joined)) {
      push({ k: "text", text: joined }, bufferStart);
    }
    buffer = [];
  };
  const addWord = (word: string): void => {
    if (buffer.length === 0) bufferStart = i;
    buffer.push(word);
  };
  const pushMinimums = (minimums: Minimum[]): void => {
    for (const minimum of minimums) push({ k: "minimum", minimum });
  };
  const pushPool = (pool: PoolSpec, start = i): void => {
    if (poolSubjects(pool).length > 0) push({ k: "pool", pool }, start);
    else push({ k: "level", level: levelOf(pool), excludes: pool.excludes ?? [] }, start);
  };

  while (i < text.length) {
    const ch = text[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    const excludes = matchExclusions(text.slice(i));
    if (excludes) {
      flush();
      push({ k: "excludes", codes: excludes.codes });
      i += excludes.len;
      continue;
    }

    if (ch === "(" || ch === "[") {
      flush();
      // "HIS271Y1 (or) ENG250H1 AND ENG270H1 (or) GGR240H1".
      const or = text.slice(i).match(/^\(\s*or\s*\)/i);
      if (or) {
        push({ k: "op", v: "|", strong: true });
        i += or[0].length;
        continue;
      }
      const remark = text.slice(i).match(/^\(\s*(please note\b[^()]*)\)/i);
      if (remark) {
        push({ k: "text", text: remark[1]!.trim() });
        i += remark[0].length;
        continue;
      }
      // "1.5 credits (1.0 credit must be at the 300+ level) from: ..."
      const bracket = matchMinimums(text.slice(i + 1), { bracketed: true });
      const close = bracket && text.slice(i + 1 + bracket.len).match(/^\s*[)\]]/);
      if (bracket && close) {
        pushMinimums(bracket.minimums);
        i += 1 + bracket.len + close[0].length;
        continue;
      }
      // "2.0 credits (at least 1.0 credit must be from Group 1) from: ..."
      const condition = text.slice(i).match(CONDITION_RE);
      if (condition && awaitsOptions(tokens) && !extractCourseCodes(condition[1]!).length) {
        push({ k: "condition", text: condition[1]!.trim() });
        i += condition[0].length;
        continue;
      }
      push({ k: "lparen" });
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
        push({ k: "text", text: label + text.slice(i) });
        break;
      }
      depth -= 1;
      flush();
      push({ k: "rparen" });
      i += 1;
      continue;
    }

    if (ch === "/" || ch === "," || ch === ";") {
      flush();
      push({ k: "op", v: ch });
      i += 1;
      continue;
    }

    const lastToken = tokens[tokens.length - 1];
    const openAmount = buffer.length === 0 && lastToken !== undefined &&
      ["credits", "level", "minimum", "condition", "from"].includes(lastToken.k);
    // "400-level FRE literature courses:" says more than the pool can, but the
    // list after it names the courses.
    const openSubject = lastToken?.k === "pool" && tokens.at(-2)?.k !== "op" &&
      awaitsOptions(tokens, true) && (buffer.length === 0 || (ch === ":" && /\bcourses?(?: from)?$/i.test(buffer.join(" "))));

    if (ch === ":") {
      flush();
      if (openAmount ? awaitsOptions(tokens, true) : openSubject && LIST_RE.test(text.slice(i + 1))) {
        push({ k: "from", list: true });
      }
      i += 1;
      continue;
    }

    const rest = text.slice(i);

    const range = matchCourseRange(rest);
    if (range) {
      flush();
      push({ k: "pool", pool: range.pool });
      i += range.len;
      continue;
    }

    // A new sentence may offer extra courses only with approval. Keep them
    // together as one manual option, without tokenizing the subjects inside.
    const conditional = text[i - 2] === "." &&
      /^[^.]+ may be accepted,? subject to [^.]+approval\b/i.test(rest);
    if (conditional || ASIDE_RE.test(rest)) {
      flush();
      push({ k: "text", text: rest });
      break;
    }

    const course = rest.match(new RegExp(`^${COURSE_CODE_SOURCE}`));
    if (course) {
      flush();
      // A printed grade belongs only to this option, not the next one after "/".
      const grade = rest.slice(course[0].length).match(/^\s*\(\s*(\d{2,3}%\+?)\s*\)/);
      push({ k: "course", code: course[0], ...(grade ? { grade: grade[1]! } : {}) });
      i += course[0].length + (grade?.[0].length ?? 0);
      continue;
    }

    // A cap ("no more than 1.0 POL credit at the 100 level") asks for nothing.
    const isCap = CAP_END_RE.test(buffer.join(" "));
    const count = isCap ? null : rest.match(COUNT_RE);
    if (count) {
      flush();
      const [all, number, before, after, condition, colon] = count;
      const amount = before ?? after;
      push({
        k: "count",
        count: NUMBER_WORDS.indexOf(number!.toLowerCase()) + 1 || Number(number),
        credits: amount ? Number(amount) : null,
        list: colon === ":",
        ...(condition ? { condition } : {}),
      });
      i += all.length;
      continue;
    }

    const minimums = isCap ? null : matchMinimums(rest, {
        open: awaitsOptions(tokens), openToList: awaitsOptions(tokens, true),
      });
    if (minimums) {
      flush();
      pushMinimums(minimums.minimums);
      i += minimums.len;
      continue;
    }

    // "1.0 credits of which should be from the following" has the same
    // subset marker as "of which 1.0 credits ...". Level minimums were read
    // above. Keep a judgement about the subset out of the course options.
    const credits = rest.match(CREDITS_RE);
    const ofWhich = credits && rest.slice(credits[0].length).match(/^ of which (?:must|should) be /i);
    if (credits && ofWhich && !isCap && tokens.some((token) => token.k === "credits")) {
      flush();
      push({ k: "op", v: "&" });
      push({ k: "credits", credits: Number(credits[1]), raw: credits[0] });
      const len = credits[0].length + ofWhich[0].length;
      const condition = rest.slice(len);
      if (/^(?:in the same |from (?:the [^(.]+ )?course group\b)/i.test(condition)) {
        push({ k: "text", text: condition }, i + len);
        break;
      }
      i += len;
      continue;
    }
    // "can be counted towards the 2.5 credits": the amount stated before.
    const isRepeat = buffer.at(-1)?.toLowerCase() === "the" && tokens.some((token) =>
      token.k === "credits" && token.credits === Number(credits?.[1]));
    if (credits?.[1] !== undefined && !isRepeat) {
      flush();
      push({
        k: "credits", credits: Number.parseFloat(credits[1]), raw: credits[0],
      });
      i += credits[0].length;
      continue;
    }

    const qualified = isCap ? null : matchQualifiedCredits(rest);
    if (qualified) {
      flush();
      const { credits, pool, amountLen, len } = qualified;
      push({ k: "credits", credits, raw: rest.slice(0, amountLen).trim() });
      pushPool(pool, i + amountLen);
      i += len;
      continue;
    }

    // "1.5 credits at the 300+ level, from: EEB313H1, ..."
    const lateFrom = buffer.length === 0 && lastToken?.k === "op" && lastToken.v === "," &&
      awaitsOptions(tokens) && rest.match(/^(?:(?:chosen|selected|taken)\s+)?from\b/);
    if (lateFrom) {
      push({ k: "from" });
      i += lateFrom[0].length;
      continue;
    }

    // "1.0 ENG credits from ENG215H5 or ...": the list says which courses count.
    const listFrom = openSubject && buffer.length === 0 ? rest.match(/^from\b(?: the following)?\s*:?/i) : null;
    if (listFrom) {
      const after = rest.slice(listFrom[0].length);
      const list = LIST_RE.test(after);
      // "1.0 SOC credit from 300-level courses"
      if (list || matchLevels(after.trimStart())) {
        push(list ? { k: "from", list } : { k: "from" });
        i += listFrom[0].length;
        continue;
      }
    }

    // A credit quantifier is followed by connective filler before its options.
    if (openAmount) {
      const filler = rest.match(FROM_FILLER_RE);
      if (filler) {
        if (lastToken.k !== "from" || lastToken.list) push({ k: "from" });
        i += filler[0].length;
        continue;
      }
      const label = rest.match(LIST_LABEL_RE);
      if (label) {
        push({ k: "text", text: label[0] });
        i += label[0].length;
        continue;
      }
    }

    const subset = rest.match(SUBSET_MARKER_RE);
    if (subset) {
      flush();
      push({ k: "op", v: "&" });
      i += subset[0].length;
      continue;
    }

    const pool = matchPool(rest, buffer.length === 0 && inOptionList(tokens));
    if (pool) {
      // Approval and content qualify the entire option. A bare subject
      // beside a text option would award credit without the required check.
      if (/^ (?:approved by|with (?:permission|[a-z -]+ content))\b/i.test(rest.slice(pool.len))) {
        addWord(pool.pool.description);
      } else if (openAmount || poolSubjects(pool.pool).length > 0) {
        flush();
        pushPool(pool.pool);
      } else {
        // With no amount to narrow, a level is part of the prose around it.
        addWord(pool.pool.description);
      }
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
          previous?.k === "minimum" ||
          previous?.k === "rparen");

      // "A and B, or C" and "A and B OR C" offer C in place of both.
      const group = buffer.length === 0 && !inOptionList(tokens) ? matchOrGroup(rest) : null;
      if (group && (followsItem ? connective[1] === "OR" || endsEither(tokens, rest) : previous?.k === "op" && previous.v === ",")) {
        if (!followsItem) tokens.pop();
        push({ k: "op", v: "|", ...(connective[1] === "OR" ? { strong: true } : {}) });
        i += group.length;
        continue;
      }
      if (followsItem) {
        push(word === "and" || word === "plus" ? { k: "op", v: ",", and: true } : { k: "op", v: "/" });
        i += connective[0].length;
        continue;
      }
      // "A / B, or 0.5 credit from C": the comma belongs to the "or".
      const alternative = rest.match(OR_AMOUNT_RE);
      if (alternative && buffer.length === 0 && previous?.k === "op" && previous.v === ",") {
        previous.v = "/";
        i += alternative[0].length;
        continue;
      }
      // "A or B; or 0.5 credit from C, D": one of two ways to meet the rule.
      const isLater = previous?.k === "op" && previous.v === ";" && !inOptionList(tokens);
      const later = isLater && buffer.length === 0 ? rest.match(OR_AMOUNT_RE)?.[0] ?? group : null;
      if (later && previous?.k === "op") {
        previous.or = true;
        i += later.length;
        continue;
      }
      // The comma in "A, and B" already separates the items.
      if (word === "and" && buffer.length === 0 && previous?.k === "op") {
        previous.and = true;
        i += connective[0].length;
        continue;
      }
    }

    const word = rest.match(/^[^\s/,;:()[\]]+/);
    if (word) {
      addWord(word[0]);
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
  if (/\d%/.test(trimmed)) return false;
  if (/^[.(\s]*(?:see notes?(?: \d+)?(?: below)?|note \d+|(?:\*\s*)+note|formerly|(?:strongly |highly )?recommended)[.)\s]*$/i.test(trimmed)) return true;
  if (/^(?:normally taken|should be taken|(?:highly )?recommended(?: to be taken)?) in (?:the )?(?:first|1st|second|third|fourth) year(?: of study)?[.;]?$/i.test(trimmed)) return true;
  // "at least 1.0 credit at the 300+ level" is a rule in itself, but "B-level
  // courses" and "200-level:" are only headings.
  if (/^(?:[A-D]-level courses|[1-9]00-level)$/.test(trimmed)) return true;
  if (/\b[1-9]00\b|\b[A-D]-/.test(trimmed)) return false;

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
  /** Limits read inside the option list that is being parsed. */
  private caps: string[] = [];

  constructor(
    private readonly text: string,
    /** Whether a second "N credits from" adds to the first or replaces it. */
    private readonly quantitiesAddUp = true,
  ) {
    this.tokens = tokenize(text);
  }

  /** The source wording from one token up to another. */
  private quote(from: number, to: number): string {
    const start = this.tokens[from]?.start ?? this.text.length;
    return this.text.slice(start, this.tokens[to]?.start).trim().replace(/[\s.,;:]+$/, "");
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
    if (token === undefined || ["rparen", "minimum", "excludes"].includes(token.k)) return true;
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
    const first = this.peek();
    // "At least 1.0 credit must be at the 400 level" with nothing before it is
    // about the courses in other clauses.
    if (first?.k === "minimum") this.next();
    const parts: ProgramReq[] = [
      first?.k === "minimum" ? { kind: "text", text: first.minimum.raw } : this.parseList(optionMode),
    ];

    while (!this.atEnd()) {
      const token = this.peek();
      if (token?.k === "minimum") {
        this.next();
        parts.splice(0, parts.length, addMinimum(combine("allOf", parts), token.minimum));
        continue;
      }
      // What it leaves out was not on offer here, so there is nothing to remove.
      if (token?.k === "excludes") {
        this.next();
        continue;
      }
      let isSubset = false;
      let isAlternative = false;
      while (this.peek()?.k === "op") {
        const op = this.next();
        if (op?.k !== "op") continue;
        if (op.v === "&") isSubset = true;
        // "A or B; or 0.5 credit from C, D". After several parts, nothing says
        // how many of them the "or" replaces.
        if (op.or && parts.length === 1) isAlternative = true;
      }
      if (this.atEnd() || this.peek()?.k === "minimum") continue;
      const before = parts[0];
      const isWithin = before !== undefined && parts.length === 1 && isAtLeast(this.peek()) &&
        this.tokens[this.pos - 2]?.k === "minimum" && asCreditChoice(before) !== null;
      isSubset ||= isWithin;
      const start = this.pos;
      const part = this.parseList(optionMode);
      if (this.pos === start) this.next();
      // "The program must include: A and 3.0 credits of B" has no amount before it.
      if (isSubset && parts.some((item) => item.kind !== "text")) markAsSubset(part);
      if (isAlternative && hasStructure(part)) parts.push(combine("oneOf", [parts.pop()!, part]));
      else parts.push(part);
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
    // Where the items joined by commas or "and" began. A heading or a bullet
    // before them has no separator.
    let run = 0;
    let hasAnd = false;

    while (!this.atSegmentEnd()) {
      // "0.5 credit from: A / B 0.5 credit from: C" is two requirements, not a
      // second one inside the options of the first.
      if (optionMode && this.startsNewRequirement(parts.length > 0)) break;
      if (optionMode && this.takeCap()) continue;
      // Codes offered only in certain years or with approval are not
      // unrestricted alternatives. Keep the wording for a manual check.
      if (optionMode && this.isRemark(this.pos) && /\b(?:approval|permission)\b/i.test(this.quote(this.pos, this.closeOf(this.pos)))) {
        parts.push({ kind: "text", text: this.takeRemark()! });
        continue;
      }
      const option = this.peek();
      if (optionMode && option?.k === "text" && /^some offerings of$/i.test(option.text) &&
          /\bmay also count\b/i.test(this.text.slice(option.start))) {
        const start = this.pos;
        while (!this.atSegmentEnd() && this.peek()?.k !== "credits") this.next();
        parts.push({ kind: "text", text: this.quote(start, this.pos) });
        continue;
      }

      // "2.5 credits in RSM courses, and at least 0.5 credit in ..."
      const within = !optionMode && isAtLeast(this.peek()) && parts.some((part) =>
        part.kind === "chooseCredits" || part.kind === "pool");
      const isGrandTotal = this.isGrandTotal() && parts.length > 0 && creditsForReq(parts.at(-1)!) !== null &&
        !parts.some((part) => part.kind === "pool" && part.credits === null);
      const part = this.parseOr(optionMode);
      if (!optionMode && part.kind === "course") this.takeJoinedTitle();
      if (within) markAsSubset(part);
      if (!isGrandTotal || hasStructure(part)) parts.push(part);

      const separator = this.peek();
      // "Any other X course including the 4th year X research project
      // courses" describes that option. The list resumes after the remark.
      if (optionMode && part.kind === "pool" && separator?.k === "op" && separator.v === "&") {
        const next = this.tokens[this.pos + 1];
        const subject = next?.k === "text" && next.text.match(/^the \d(?:st|nd|rd|th) year ([A-Z]{3}) research project courses$/)?.[1];
        if (subject && poolSubjects(part).includes(subject)) {
          this.next();
          continue;
        }
      }
      if (separator?.k === "op" && separator.v === "|") {
        this.next();
        if (!optionMode) parts.push(this.parseAlternative(parts.splice(run), hasAnd || separator.strong === true));
        if (this.takeComma()) continue;
        if (this.peek()?.k === "op") break;
        continue;
      }
      if (separator?.k === "op" && separator.v === ",") {
        hasAnd ||= separator.and === true;
        this.next();
        continue;
      }
      if (separator?.k === "op") break;
      if (separator === undefined || separator.k === "rparen") break;
      // Adjacent items with no separator: keep consuming the same list.
      if (part.kind === "text" && isJunkText(part.text)) continue;
      run = parts.length;
      hasAnd = false;
    }

    return mergeDanglingCredits(parts);
  }

  /** "(limited to 1.0 credit from ERS and CSC courses)" and "(only one ECO course
   * from the list may be taken)" limit the options beside them. */
  private takeCap(): boolean {
    if (this.peek()?.k !== "lparen") return false;
    const close = this.closeOf(this.pos);
    const text = this.quote(this.pos + 1, close);
    if (!CAP_LEAD_RE.test(text) || COURSE_CODE_IN_TEXT.test(text)) return false;
    this.caps.push(text);
    this.pos = close + 1;
    return true;
  }

  private takeComma(): boolean {
    const token = this.peek();
    if (token?.k !== "op" || token.v !== ",") return false;
    this.next();
    return true;
  }

  /**
   * What an "or" after a comma offers in place of the items before it: "A and B,
   * or C" has two ways through, while "A, B, C, or D" lists four options.
   */
  private parseAlternative(items: ProgramReq[], isGroup: boolean): ProgramReq {
    const before = items.filter((part) => part.kind !== "text" || !isJunkText(part.text));
    // Prose beside the courses can be a heading, so the "or" may not cover it.
    if (before.some((part) => part.kind === "text")) {
      return combine("allOf", [...before, this.parseOr(false)]);
    }
    if (isGroup || before.length === 1) {
      return combine("oneOf", [combine("allOf", before), this.parseList(false)]);
    }
    return combine("oneOf", [...before, this.parseOr(false)]);
  }

  /**
   * "2.0 credits of PHL at the 300+ level, to a total of 12.0 credits". After
   * "additional PHL courses" the total is the only amount there is.
   */
  private isGrandTotal(): boolean {
    const token = this.peek();
    return token?.k === "credits" && isRunningTotal(token);
  }

  private startsNewRequirement(hasOptions: boolean): boolean {
    const token = this.peek();
    if (!this.quantitiesAddUp) return false;
    // A final "and C" can be part of a list. "and: C" opens a new rule,
    // even when the preceding course title absorbed the conjunction.
    if (hasOptions && token?.k === "course" && this.afterConjunction(token.start)) return true;
    if (token?.k !== "credits") return false;
    if (isAtLeast(token)) return true;
    if (hasOptions && /\bthe remaining $/i.test(this.text.slice(0, token.start)) &&
        /^ (?:should|must) be taken from the following:/i.test(this.text.slice(token.start + token.raw.length))) return true;
    return (
      hasOptions &&
      !/^up\s+to\b/i.test(token.raw) &&
      !this.followsUnfinishedText() &&
      ["from", "pool", "level"].includes(this.tokens[this.pos + 1]?.k ?? "") &&
      !this.isPermission()
    );
  }

  private afterConjunction(start: number): boolean {
    return /\b(?:and|plus)\s*:\s*$/i.test(this.text.slice(0, start));
  }

  /** "CITB04H3 City Politics and 0.5 credit from ...": the title goes
   * with the fixed course. Leave conditions and other prose for review. */
  private takeJoinedTitle(): void {
    const code = this.tokens[this.pos - 1];
    const title = this.peek();
    if (code?.k !== "course" || title?.k !== "text") return;
    const next = this.tokens[this.pos + 1];
    const joined = next?.k === "credits" && / (?:and|plus)$/.test(title.text);
    const fixed = this.afterConjunction(code.start);
    if (!joined && !fixed) return;
    if (/\b(?:approval|permission|required|must|unless|except)\b/i.test(title.text)) return;
    if (!/^[A-Z][A-Za-z-]*(?: (?:[A-Z][A-Za-z-]*|&|and|for|in|of|the|to|plus))*$/.test(title.text)) return;
    if (joined || !next) {
      this.next();
      return;
    }
    // A recommendation to choose one of the preceding options adds no course.
    if (fixed && / Notes?$/.test(title.text) &&
        /^\*?\d+\. [^.]+ are strongly encouraged to choose the [A-Z]{4}\d{2}[HY]3 course option\.?$/.test(this.text.slice(next.start))) {
      this.pos = this.tokens.length;
    }
  }

  private followsUnfinishedText(): boolean {
    const before = this.tokens[this.pos - 1];
    return before?.k === "text" && UNFINISHED_RE.test(before.text);
  }

  /** "0.5 credit from GGR493Y1 can be used to meet this requirement". */
  private isPermission(): boolean {
    for (let i = this.pos + 1; i < this.tokens.length; i += 1) {
      const token = this.tokens[i]!;
      if (token.k === "credits") return false;
      if (token.k === "text" &&
          /^(?:can|may)\s+(?:also\s+)?(?:count|be\s+(?:applied|counted|substituted|taken|used))\b/i.test(token.text)) {
        return true;
      }
    }
    return false;
  }

  /** A `/`-joined OR chain. */
  private parseOr(optionMode: boolean): ProgramReq {
    const parts: ProgramReq[] = [this.parsePrimary(optionMode)];

    for (;;) {
      if (!optionMode) parts.push(this.takeOptionRemark(parts.pop()!));
      const token = this.peek();
      if (token?.k === "op" && token.v === "/") {
        this.next();
        parts.push(this.parsePrimary(optionMode));
        continue;
      }
      break;
    }

    // In "A or B or another course (this course must be approved)", the
    // approval applies only to the substitution. Keep it as a manual option.
    const last = parts.at(-1);
    if (!optionMode && parts.length > 1 && last?.kind === "text" && /^another course\b/i.test(last.text) &&
        this.peek()?.k === "lparen" && parts.slice(0, -1).every((item) => item.kind === "course")) {
      const close = this.closeOf(this.pos);
      const remark = this.quote(this.pos + 1, close);
      const credits = creditsForReq(combine("oneOf", parts.slice(0, -1)));
      if (credits && close > this.pos && /^this course must be approved\b/i.test(remark) && !extractCourseCodes(remark).length) {
        this.pos = close + 1;
        return { kind: "chooseCredits", credits, from: [...parts.slice(0, -1), { kind: "text", text: `${last.text} (${remark})` }] };
      }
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

  /** "CIN230H1 (a Breadth Category 3 course) or 0.5 credit from ...": the remark
   * is about the first option, and does not end the choice. */
  private takeOptionRemark(option: ProgramReq): ProgramReq {
    if (option.kind !== "course" || this.peek()?.k !== "lparen") return option;
    const close = this.closeOf(this.pos);
    const after = this.tokens[close + 1];
    const inside = this.tokens.slice(this.pos + 1, close);
    if (after?.k !== "op" || after.v !== "/" || !inside.every((token) => token.k === "text")) return option;
    const text = this.quote(this.pos + 1, close);
    this.pos = close + 1;
    return /^an? .*\bcourse$/.test(text) ? option : combine("allOf", [option, { kind: "text", text }]);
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

    if (token.k === "course") {
      const course: ProgramReq = { kind: "course", code: token.code };
      return token.grade ? { kind: "allOf", items: [course, { kind: "text", text: token.grade }] } : course;
    }

    if (token.k === "pool") return { kind: "pool", ...token.pool };

    if (token.k === "credits") return this.parseQuantified(token);

    if (token.k === "count") return this.parseCounted(token);

    if (token.k === "level") return { kind: "text", text: this.quote(this.pos - 1, this.pos) };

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
   * - followed by a level -> the level narrows the pool or options after it. On
   *   its own it stays text, because the clause does not name a department.
   */
  private parseQuantified(amount: Extract<Token, { k: "credits" }>): ProgramReq {
    const { credits } = amount;
    const start = this.pos;
    const minimums: Minimum[] = [];
    const conditions: string[] = [];
    const excluded: string[] = [];
    let level: Extract<Token, { k: "level" }> | undefined;
    let hadFromMarker = false;
    let listed = false;
    let afterLevel = this.pos;
    for (;;) {
      const token = this.peek();
      if (token?.k === "from") {
        if (token.list) listed = true;
        else hadFromMarker = true;
      } else if (token?.k === "level" && !level) {
        level = token;
        afterLevel = this.pos + 1;
      } else if (token?.k === "minimum") minimums.push(token.minimum);
      else if (token?.k === "condition") conditions.push(token.text);
      // Skip a stray comma between the quantifier and its options.
      else if (!(token?.k === "op" && token.v === ",")) break;
      this.next();
    }

    const token = this.peek();
    const isNextSentence = token?.k === "text" && this.pos === start && /^\.\s/.test(token.text);
    if (token === undefined || token.k === "rparen" || token.k === "op" || isAtLeast(token) || isNextSentence) {
      if (token === undefined && minimums.length > 0 && !isRunningTotal(amount)) {
        return this.described(amount, start);
      }
      // Nothing to choose from, so what follows belongs to an earlier part.
      this.pos = afterLevel;
      return level ? this.described(amount, start) : this.emptyAmount(amount, start);
    }

    const finish = (req: ProgramReq): ProgramReq => {
      const texts = conditions.map((text): ProgramReq => ({ kind: "text", text }));
      texts.forEach((text) => markAsSubset(text));
      return combine("allOf", [minimums.reduce(addMinimum, req), ...texts]);
    };
    const next = this.tokens[this.pos + 1];
    // "PHY 300-level courses, PHY 400-level courses": the second has no amount.
    // "2.5 LAS credits, or pre-approved courses from ..." has two options.
    const second = this.tokens[this.pos + 2];
    // "from any CIN courses, VCC205H5, VCC334H5", "from the following: Any CSC
    // course BCB410H1, BCB420H1" are lists too.
    const third = this.tokens[this.pos + 3];
    // "0.5 credit laboratory course from: A, B; C" and
    // "0.5 credits in organismal biology from: A; B; C".
    const namedList = token.k === "text" && /\bfrom$/i.test(token.text) && next?.k === "course" &&
      /:\s*$/.test(this.text.slice(token.start, next.start));
    const isCourseList = token.k === "pool" && second?.k === "course" && third?.k === "op" && third.v === ",";
    const isListed = (listed && next?.k === "course") ||
      (next?.k === "op" && second?.k !== "credits" && (next.v === "/" || (listed && next.v !== "&") ||
        (next.v === "," && (second?.k === "pool" || isCourseList || (second?.k === "text" && /^or\b/i.test(second.text))))));
    let subjectPool: ProgramReq | undefined;
    if (token.k === "pool" && !isListed) {
      this.next();
      // "1.0 SOC credit from 300-level courses"
      const after = this.tokens.slice(this.pos, this.pos + 2);
      const later = after[0]?.k === "from" ? after[1] : after[0];
      if (later?.k === "level" && !level) {
        level = later;
        this.pos = this.tokens.indexOf(later) + 1;
      }
      const pool = { kind: "pool" as const, ...token.pool, credits };
      const explicit = next?.k === "text" && second?.k === "course" &&
        /^not used toward other program requirements in the following list$/i.test(next.text);
      const label = explicit || (this.peek()?.k === "text" && this.isListAt(this.pos + 1));
      if (label) this.next();
      if (!explicit && !this.takeOptionList(minimums)) return finish(level ? atLevel(pool, level) : pool);
      // "400-level ECO course from: ..." and "from the following 100-level
      // RLG courses: ..." describe a closed list. A bare colon can also add
      // options to an open pool ("2.0 APM/MAT credits at the 300+ level: ...").
      const own = levelOf(token.pool);
      if (!label && (own.minLevel !== undefined || own.levels)) {
        level = { k: "level", level: own, excludes: token.pool.excludes ?? [], start: token.start };
        if (!/\bfrom$|\bthe following\b/i.test(this.quote(start, this.pos))) {
          subjectPool = { ...pool, credits: null };
        }
      }
      hadFromMarker = true;
    }

    const groups = level || subjectPool || minimums.length ? null : this.courseGroups(credits);
    if (groups) return finish(groups);

    let from: ProgramReq[] = [];

    for (;;) {
      const parts = this.parseListParts(true);
      from.push(...flattenOptions(combine("oneOf", parts)));

      if (this.takeOptionList(minimums)) {
        // "2.0 credits from the core group, of which 0.5 credit must be at the
        // 400-level: A, B": the list spells out what the label stands for.
        if (from.every((item) => item.kind === "text")) from = [];
        hadFromMarker = true;
        continue;
      }
      if (this.takeInnerMinimums(minimums, from.every((item) => item.kind === "text"))) continue;
      const exclusions = this.peek();
      if (exclusions?.k === "excludes") {
        this.next();
        excluded.push(...exclusions.codes);
        continue;
      }

      // "N credits from the following groups: Group A: ...; Group B: ..." —
      // the option list continues past `;` until the next credit quantifier.
      const separator = this.peek();
      if (
        separator?.k === "op" &&
        separator.v === ";" &&
        ((hadFromMarker && !this.hasCreditsAhead()) || (namedList && this.tokens[this.pos + 1]?.k === "course"))
      ) {
        this.next();
        continue;
      }
      break;
    }

    if (this.peek()?.k === "credits") {
      const parts = this.partsOfTotal(credits, start);
      if (parts) return finish(combine("allOf", parts));
    }

    // "at the 300+ level in animal biology from: A, B"
    if (level && from.length > 1 && from[0]?.kind === "text" && /\bfrom$/.test(from[0].text)) {
      from.shift();
    }
    if (subjectPool) from.push(subjectPool);
    // "at least 1.5 credits must be chosen from at least three different areas
    // below: ..." asks for more than the amount, which only a person can check.
    if (from.some(hasStructure)) {
      const spread = (item: ProgramReq): boolean => item.kind === "text" && SPREAD_RE.test(item.text);
      conditions.push(...from.flatMap((item) => (item.kind === "text" && spread(item) ? [item.text] : [])));
      from = from.filter((item) => !spread(item));
    }
    const narrowed = level && !isCourseList ? narrowOptions(from, level)
      : from.map((item) => (level && item.kind === "pool" ? atLevel(item, level) : item));
    const options = withoutCourses(narrowed, excluded);
    if (options.length === 0) {
      const { found, pos } = this.minimumsAhead();
      if (found.length > 0 && this.tokens[pos] === undefined) this.pos = pos;
      else if (/\bas follows\b/i.test(this.quote(start, this.pos))) {
        return { kind: "text", text: this.quote(start - 1, this.pos) };
      } else if (!level) return this.emptyAmount(amount, start);
      return this.described(amount, start);
    }
    if (options.every((item) => item.kind === "text")) {
      const { found, pos } = this.minimumsAhead();
      const isLast = found.length > 0 && this.tokens[pos] === undefined &&
        found.every(({ pool, ...minimum }) => minimum.credits <= credits && !poolSubjects(pool).length);
      if (isLast) this.pos = pos;
      if (level || isLast) return this.described(amount, start);
    }

    // A lone unquantified pool is better expressed as a credit-targeted pool.
    const only = options[0];
    if (options.length === 1 && only?.kind === "pool" &&
        (only.credits === null || only.credits === credits)) {
      return finish({ ...only, credits });
    }

    // "1.0 credit from (A, B) or (C, D)": every option is worth the whole amount,
    // so half of one pair does not go with half of another.
    const isWhole = (item: ProgramReq): boolean => (item.kind === "text" ? /^or\b/i.test(item.text)
      : hasWorth(item) && leastCredits(item) === credits);
    const sets = options.filter((item) => item.kind === "allOf");
    if (sets.length > 1 && options.every(isWhole)) return finish(combine("oneOf", options));
    if (sets.length > 1 && !minimums.length && !this.caps.length) {
      const mixed = wholeSetsOrCourses(options, credits);
      if (mixed) return finish(mixed);
    }

    const pick: Extract<ProgramReq, { kind: "chooseCredits" }> = { kind: "chooseCredits", credits, from: options };
    for (const cap of this.caps.splice(0)) {
      const [, most, subjects = ""] = cap.match(CAPPED_SUBJECTS_RE) ?? [];
      if (most && !pick.limit) {
        const courses = options.flatMap(reqCodes).filter((code) => subjects.includes(courseSubject(code) ?? "?"));
        pick.limit = { courses, credits: Number(most) };
      } else conditions.push(cap);
    }
    return finish(pick);
  }

  /**
   * "1.0 credit from A/B, C" leaves nothing to skip: with the lightest choice in
   * each group, the list is worth just the stated amount. Only a comma or
   * semicolon separates groups, as a missing one can hide a longer list.
   */
  private courseGroups(credits: number): ProgramReq | null {
    const start = this.pos;
    const groups: ProgramReq[] = [];
    let isOrList = false;
    while (!this.atEnd() && this.peek()?.k !== "credits") {
      const from = this.pos;
      groups.push(this.parseOr(false));
      // "1.0 credit from A, B or C" lists three options.
      isOrList ||= /\bor\b/i.test(this.quote(from, this.pos).replace(/[([].*[)\]]/g, ""));
      const separator = this.peek();
      const isSeparated = separator?.k === "op" && (separator.v === "," || separator.v === ";") && !separator.or;
      if (!isSeparated) break;
      // Leave the separator to the requirement that follows this one.
      const next = this.tokens[this.pos + 1];
      if (next?.k === "credits" || (next?.k === "course" && this.afterConjunction(next.start))) break;
      this.next();
    }
    // "1.0 credits: A; B 0.5 credits in ...": a new amount closes the subtotal.
    if (this.peek()?.k === "credits" && groups.length > 1 && groups.every((group) => group.kind === "course") &&
        leastCredits({ kind: "allOf", items: groups }) === credits) return combine("allOf", groups);
    const isComplete = this.atEnd() || this.tokens[this.pos + 1]?.k === "credits";
    if (isComplete && !isOrList && groups.every(hasWorth) && groups.length > 1 && groups.some((group) => group.kind === "oneOf")) {
      const least = leastCredits({ kind: "allOf", items: groups });
      if (least === credits) return combine("allOf", groups);
      // "1.0 credit from A, B, C/D": students may skip a group, but C and D
      // together still fill just one place. A slash-only list has no such groups.
      if (this.atEnd() && least > credits && credits > 0.5 && groups.every((group) =>
        group.kind === "course" || (group.kind === "oneOf" && group.items.every((item) => item.kind === "course")))) {
        return { kind: "chooseCredits", credits, from: groups };
      }
    }
    this.pos = start;
    return null;
  }

  /** "any two of A, B/C, D": each item of the list is one option. */
  private parseCounted(token: Extract<Token, { k: "count" }>): ProgramReq {
    const start = this.pos;
    const before = this.tokens[start - 2];
    // "at least one of [A, B] and at least one of [C, D]".
    const isBracketed = this.peek()?.k === "lparen" && !this.isItemEnd(this.closeOf(this.pos) + 1);
    if (isBracketed) this.next();
    // In "A; any two of: B, C, D; E", the same separator closes the list.
    const embedded = before?.k === "op" && before.v === ";";
    const isOpen = !embedded && (token.list || isBracketed || before === undefined || before.k === "text");
    const options = this.parseCountedOptions(token.count, isOpen);
    if (isBracketed && this.peek()?.k === "rparen") this.next();
    // "One of the following three options: A 1.0 credit from B, C" has options
    // that hold lists of their own, with nothing to show where they end.
    const isCut = token.list && this.peek()?.k === "credits" && this.tokens[this.pos - 1]?.k === "course";
    const req = isCut ? null : pickCount(token.count, options, token.credits);
    if (!req) {
      while (isCut ? !this.atEnd() : !this.atSegmentEnd()) this.next();
      return { kind: "text", text: this.quote(start - 1, this.pos) };
    }
    const notes = [token.condition, this.takeRemark()].flatMap((text): ProgramReq[] =>
      text ? [{ kind: "text", text }] : []);
    notes.forEach((note) => markAsSubset(note));
    return combine("allOf", [req, ...notes]);
  }

  /** "( SDS365H1 and CRI387H1 cannot be used together ...)" after a list names
   * courses, but asks for none of them. */
  private takeRemark(): string | null {
    if (!this.isRemark(this.pos)) return null;
    const start = this.pos + 1;
    const end = this.closeOf(this.pos);
    this.pos = Math.min(end + 1, this.tokens.length);
    return this.quote(start, end);
  }

  private isRemark(pos: number): boolean {
    if (this.tokens[pos]?.k !== "lparen") return false;
    const inside = this.tokens.slice(pos + 1, this.closeOf(pos));
    return inside.some((token) => token.k === "text") && inside.some((token) => token.k === "course");
  }

  /** The position of the bracket that closes the one at `pos`. */
  private closeOf(pos: number): number {
    let depth = 0;
    let end = pos;
    for (; end < this.tokens.length; end += 1) {
      const token = this.tokens[end]!;
      if (token.k === "lparen") depth += 1;
      else if (token.k === "rparen") depth -= 1;
      if (depth <= 0) break;
    }
    return end;
  }

  /** Whether an option of a list starts at `pos`, not a remark in brackets. */
  private isListItem(pos: number): boolean {
    const token = this.tokens[pos];
    if (token?.k === "lparen") {
      if (this.isRemark(pos)) return false;
      const inner = this.tokens[pos + 1];
      // "HIS389H1 (Hungarian History), HIS453H1": the remark is inside the list.
      // "SDS381H1/ SDS477H1 (or another approved course)" has one more option.
      return this.isListItem(pos + 1) ||
        (inner?.k === "text" && (/^or\b/i.test(inner.text) || this.isItemEnd(this.closeOf(pos) + 1)));
    }
    // A code the calendar misprints ("CHM138H") still holds its place.
    return token?.k === "course" || token?.k === "pool" ||
      (token?.k === "text" && /^[A-Z]{3,4}\d{2,3}[HY]?\b/.test(token.text));
  }

  /** Whether the list goes on after an item that ends before `pos`. */
  private isItemEnd(pos: number): boolean {
    const token = this.tokens[pos];
    if (token?.k !== "op") return this.isListItem(pos);
    return token.v === "/" || (token.v === "," && !token.and && this.isListItem(pos + 1));
  }

  /**
   * A list that opens the clause can use semicolons between options.
   * Inside another rule, "one of A or B, C" ends at the comma.
   */
  private parseCountedOptions(count: number, isOpen: boolean): ProgramReq[] {
    const options: ProgramReq[] = [];
    let slot: ProgramReq[] = [this.parsePrimary(false)];
    const close = (): void => {
      options.push(combine("oneOf", slot));
    };
    // "MGMC01H3 Market Research MGMC02H3 Consumer Behaviour": titles are not options.
    const isTitled = isOpen && this.titleEnd() > this.pos && this.tokens[this.titleEnd()]?.k === "course";
    for (;;) {
      if (isTitled) this.pos = this.titleEnd();
      const token = this.peek();
      const op = token?.k === "op" ? token.v : null;
      const word = token ? this.text.slice(token.start).match(/^(?:and|or)\b/i)?.[0].toLowerCase() : undefined;
      // The section in "MGR100H1F; MGR101H1S".
      if (token?.k === "text" && /^[FSY]$/.test(token.text)) {
        this.next();
        continue;
      }
      if (op === "/") {
        // "two of A, B, C or D": the "or" stands before the last option.
        const isLast = word === "or" && options.length > 0 && !this.isItemEnd(this.itemEnd(this.pos + 1));
        this.next();
        if (isLast) {
          close();
          return [...options, this.parsePrimary(false)];
        }
        slot.push(this.parsePrimary(false));
        continue;
      }
      if (op === "|") {
        this.next();
        close();
        return [...options, this.parseOr(false)];
      }
      const separator = op === "," || (op === ";" && isOpen && token?.k === "op" && !token.or);
      const start = separator ? this.pos + 1 : this.pos;
      // "one of A or B, C" is a choice of two next to another course.
      const isShort = count === 1 && !isOpen && options.length === 0 && slot.length > 1;
      if (isShort || (word === "and" && options.length === 0 && count === 1 && !isOpen) || !this.isListItem(start)) break;
      if (separator) this.next();
      // "EST100Y1; EST100H1 and EST101H1; FIN100Y1" lists a pair among others.
      if (word === "and" && this.isItemEnd(this.itemEnd(this.pos))) {
        slot.push(combine("allOf", [slot.pop()!, this.parsePrimary(false)]));
        continue;
      }
      close();
      slot = [this.parsePrimary(false)];
    }
    // "two of A/B/C/D" has nothing but the options themselves.
    if (options.length === 0 && count > 1) return slot;
    close();
    return options;
  }

  /** Where the title after a course code ends. */
  private titleEnd(): number {
    let end = this.pos;
    while (this.tokens[end]?.k === "text") end += 1;
    return end;
  }

  /** Where the option at `pos` ends. */
  private itemEnd(pos: number): number {
    return (this.tokens[pos]?.k === "lparen" ? this.closeOf(pos) : pos) + 1;
  }

  /** "1.0 credit at the 400-level" names no department, so there is no pool the
   * student's courses can be matched against. Keep its amount and its wording. */
  private described(amount: Extract<Token, { k: "credits" }>, start: number): ProgramReq {
    return { kind: "pool", credits: amount.credits, description: this.quote(start, this.pos) };
  }

  /** An amount with nothing after it to choose from. */
  private emptyAmount(amount: Extract<Token, { k: "credits" }>, start: number): ProgramReq {
    const before = this.text.slice(0, this.tokens[start - 1]!.start);
    // "of which no more than 1.0 credit may be taken from Group B" is a limit.
    const isBracket = this.tokens[start]?.k === "rparen" && CAPPED_LIST_RE.test(before);
    if (CAP_RE.test(before + amount.raw) && !isBracket) return { kind: "text", text: this.quote(start - 1, this.pos) };
    const isTotal = isBracket || (RESTATING_RE.test(before) && !COUNTED_COURSES_RE.test(before));
    const role = isRunningTotal(amount) ? "running" : isTotal
      ? "restated" : "open";
    const req: ProgramReq = { kind: "chooseCredits", credits: amount.credits, from: [] };
    // "Any 7 courses (3.5 credits) from Group E; ..." says more around the bracket.
    const counted = before.match(COUNTED_COURSES_RE);
    const wording = counted
      ? this.text.slice(counted.index).match(new RegExp(`^(?:(?!${COURSE_CODE_SOURCE}|, including|[;.](?:\\s|$)).)+`))![0]
      : this.quote(start, this.pos) || amount.raw;
    emptyAmounts.set(req, { role, wording: wording.trim() });
    return req;
  }

  /**
   * An amount can be the total of the parts after it: "2.0 credits: GGR111H5 and
   * GGR112H5 1.0 credit from BIO152H5 or ...". The parts then have to come to
   * exactly that total, or the next amount is a requirement of its own.
   */
  private partsOfTotal(total: number, start: number): ProgramReq[] | null {
    const end = this.pos;
    this.pos = start;
    while (this.peek()?.k === "from") this.next();
    const parts: ProgramReq[] = [];
    let credits = 0;
    let isSum = false;
    while (credits < total && !this.atSegmentEnd()) {
      const token = this.peek()!;
      const label = token.k === "text" && this.isLabel();
      if (token.k === "text" && (label ? /^or\b/i : NAMES_OPTIONS_RE).test(token.text)) break;
      if (token.k === "credits") {
        if (isAtLeast(token) || this.followsUnfinishedText()) break;
        // "1.0 credit from A or B 0.5 credit from C" asks for 1.5 credits,
        // unless the second amount is "additional" credit within the first.
        const picks = this.text.slice(this.tokens[start - 1]!.start, this.tokens[start + 1]?.start);
        if (parts.some((part) => part.kind === "oneOf") && /\bfrom\b/i.test(picks) && !/additional/i.test(token.raw)) break;
        isSum = true;
      }
      const part = this.parseOr(false);
      if (part.kind === "course") this.takeJoinedTitle();
      if (part.kind !== "text") credits = round2(credits + (creditsForReq(part) ?? Infinity));
      if (!label && (part.kind !== "text" || parts.length > 0)) parts.push(part);
      const separator = this.peek();
      if (separator?.k === "op" && separator.v === ",") this.next();
    }
    if (credits === total && isSum) return parts;
    this.pos = end;
    return null;
  }

  /** Text that only names what follows it: "Quantitative, Digital Core: ...". */
  private isLabel(): boolean {
    let end = this.pos + 1;
    while (this.tokens[end]?.k === "text" || this.tokens[end + 1]?.k === "text") end += 1;
    return /(?::|\bfrom:?)$/.test(this.text.slice(0, this.tokens[end]?.start).trimEnd());
  }

  /** Moves past level minimums to the option list they introduce, if any. */
  private takeOptionList(minimums: Minimum[]): boolean {
    const { found, pos: end } = this.minimumsAhead();
    const comma = this.tokens[end];
    // "..., at least 1.0 of which must be at the 300+ level, from: A, B"
    let pos = found.length > 0 && comma?.k === "op" && comma.v === "," ? end + 1 : end;
    if (this.tokens[pos]?.k !== "from") return false;
    while (this.tokens[pos + 1]?.k === "from") pos += 1;
    if (!this.isOption(pos + 1)) return false;
    minimums.push(...found);
    this.pos = pos + 1;
    return true;
  }

  /** Steps over level minimums in the middle of an option list. */
  private takeInnerMinimums(minimums: Minimum[], beforeList: boolean): boolean {
    const { found, pos } = this.minimumsAhead();
    const next = this.tokens[pos];
    const separated = next?.k === "op" && (next.v === "," || next.v === "/");
    // "0.5 credit from each cluster, with at least 0.5 at the 400-level.
    // Politics & Policy JSU237H1, ...": the headings open the list.
    const heading = beforeList && next?.k === "text" && HEADING_RE.test(next.text);
    if (!found.length || !(separated || heading) || !this.isOption(pos + 1)) return false;
    minimums.push(...found);
    this.pos = separated ? pos + 1 : pos;
    return true;
  }

  private minimumsAhead(): { found: Minimum[]; pos: number } {
    const found: Minimum[] = [];
    let { pos } = this;
    for (;; pos += 1) {
      const token = this.tokens[pos];
      if (token?.k === "minimum") found.push(token.minimum);
      else if (!(token?.k === "op" && token.v === "," && this.tokens[pos + 1]?.k === "minimum")) {
        return { found, pos };
      }
    }
  }

  private isListAt(pos: number): boolean {
    const token = this.tokens[pos];
    return token?.k === "from" && token.list === true && this.isOption(pos + 1);
  }

  private isOption(pos: number): boolean {
    return ["course", "pool", "lparen"].includes(this.tokens[pos]?.k ?? "");
  }
}

/** Ways of picking that are still readable when each is spelled out. */
const MAX_PICKS = 10;

/**
 * "Any two of" half courses asks for 1.0 credit from the list. When year courses
 * are mixed in, the amount depends on what is picked, so each way of picking is
 * an alternative. Null when there are too many ways to spell out.
 */
function pickCount(count: number, options: ProgramReq[], stated: number | null = null): ProgramReq | null {
  if (count === 1) return combine("oneOf", options);
  const named: ProgramReq[] = options.filter((option) => option.kind !== "text");
  const choose = (credits: number, from: ProgramReq[]): ProgramReq =>
    ({ kind: "chooseCredits", credits: round2(credits), from });
  if (stated !== null) return choose(stated, options);
  if (named.length <= count) return named.length === count && named.length === options.length ? combine("allOf", named) : null;
  const weights = named.map((option) => creditsForReq(option) ?? 0);
  const [light, heavy, ...others] = [...new Set(weights)].sort((a, b) => a - b);
  // Half of one "1.0 credit from ..." and half of another do not make one.
  const isWhole = !named.some((option) => option.kind === "chooseCredits" || option.kind === "pool");
  if (isWhole && light && heavy === undefined) return choose(count * light, options);
  if (isWhole && light && others.length === 0) {
    const years = named.filter((_, index) => weights[index] === heavy);
    const halves = options.filter((option) => !years.includes(option));
    const least = Math.max(0, count - (named.length - years.length));
    const ways = Array.from({ length: Math.min(count, years.length) - least + 1 }, (_, index) => {
      const taken = least + index;
      return combine("allOf", [
        ...(taken > 0 ? [choose(taken * heavy!, years)] : []),
        ...(count > taken ? [choose((count - taken) * light, halves)] : []),
      ]);
    });
    return ways.length <= 3 ? combine("oneOf", ways) : null;
  }
  return pickWholeOptions(named, count);
}

/** "1 credit from (A, B) / (C, D) / E / F". Only protect explicit pairs,
 * as a subject heading can group loose options in parentheses. */
function wholeSetsOrCourses(options: ProgramReq[], credits: number): ProgramReq | null {
  const sets: ProgramReq[] = [];
  const singles: ProgramReq[] = [];
  for (const item of options) {
    if (item.kind === "course") singles.push(item);
    else if (item.kind === "allOf" && hasWorth(item) && leastCredits(item) === credits) sets.push(item);
    else if (item.kind === "text" && /possibilities include but are not limited to$/i.test(item.text)) sets.push(item);
    else if (item.kind !== "text" || !/^see note \d+$/i.test(item.text)) return null;
  }
  if (!sets.length) return null;
  if (singles.length) sets.push({ kind: "chooseCredits", credits, from: singles });
  return combine("oneOf", sets);
}

function pickWholeOptions(named: ProgramReq[], count: number): ProgramReq | null {
  const picks = named.length <= MAX_PICKS ? combinations(named, count) : [];
  return picks.length > 0 && picks.length <= MAX_PICKS ? combine("oneOf", picks.map((pick) => combine("allOf", pick))) : null;
}

function combinations<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) return [[]];
  return items.flatMap((item, index) =>
    combinations(items.slice(index + 1), count - 1).map((rest) => [item, ...rest]));
}

/** The bracket of "Core courses (1.5 credits): ...", "(total of 1.0 credit)" or
 * "(6.0 credits, including ...)". */
const RESTATING_RE = /[([]\s*(?:(?:a\s+)?total(?:ing)?(?:\s+of)?:?\s*)?$/i;
/** "B. biological diversity (no more than 0.5 credit): EEB263H1, ...". */
const CAPPED_LIST_RE = /\(\s*(?:no more than|(?:a )?maximum(?: of)?|up to|at most)\s*$/i;
/** "Any 7 courses (3.5 credits) from Group E" does ask for the amount. */
const COUNTED_COURSES_RE = /\b(?:any|\d{1,2}|one|two|three|four|five|six)(?:\s+courses?)?\s*\(\s*$/i;
const CAP_RE = /\b(?:no more than|maximum(?: of)?|up to|at most)(?:\s+an?)?\s+[\d.]+\s*credits?\s*$/i;
const CAP_LEAD_RE = /^(?:limited to|(?:a )?maximum(?: of)?|no more than|at most|only one)\b/i;
const CAPPED_SUBJECTS_RE =
  /^(?:limited to|(?:a )?maximum(?: of)?|no more than|at most) ([\d.]+) credits? (?:from|in) ([A-Z]{3}(?:(?:,| and| or)+ [A-Z]{3})*) courses$/i;
const CONDITION_LEAD_RE = /^(?:including|with at least|(?:[\d.]+ )?of which|(?:at least )?[\d.]+)\b/i;
/** Words that make the courses beside a bracketed amount options. */
const CHOICE_RE = /\b(?:any|no more than|choose|select|chosen|selected|from (?:among )?the following|credits? from(?=\))|in one of|(?:one|two|three|four|five|six|\d)\s+(?:of|from))\b/i;

/**
 * Amounts that came with no options: "restated" ones say what the courses beside
 * them are worth, "running" ones count other clauses too ("to a total of 7.0
 * credits"), and "open" ones point at courses the clause does not list.
 */
const emptyAmounts = new WeakMap<ProgramReq, { role: "restated" | "running" | "open"; wording: string }>();

const isRestated = (req: ProgramReq | undefined): boolean => req !== undefined && emptyAmounts.get(req)?.role === "restated";

/**
 * Settles the amounts that only describe the courses beside them: as
 * requirements of their own they could never be met. `choice` holds the words
 * that make those courses options, if any. Null when the clause counts courses
 * from other clauses, so only a person can check it.
 */
function settleTotals(req: ProgramReq, choice?: string): ProgramReq | null {
  if (req.kind === "chooseCredits") {
    req.from = req.from.filter((option) => !isRestated(option)).map((option) => settleTotals(option) ?? option);
    return req;
  }
  if (req.kind !== "allOf" && req.kind !== "oneOf") return req;
  if (req.items.some((item) => emptyAmounts.get(item)?.role === "running")) return null;
  const items = req.items.map((item) => settleTotals(item) ?? item);
  const total = items.find(isRestated);
  if (total?.kind === "chooseCredits") {
    const parts = items.filter(hasStructure);
    const lead = items.slice(0, items.indexOf(total)).filter((item) => !isRestated(item));
    const isLabelled = lead.length > 0 && !lead.some(hasStructure);
    const least = leastCredits({ kind: "allOf", items: parts });
    // With amounts of their own, the parts are rules and not options.
    const hasAmounts = parts.some((item) => item.kind === "chooseCredits" || item.kind === "pool");
    if (choice && least > total.credits && (!hasAmounts || choice === "in one of")) {
      if (items.filter(isRestated).length > 1 && choice === "no more than") return null;
      const options = items.slice(items.indexOf(parts[0]!)).filter((item) => !isRestated(item));
      const pick: ProgramReq = { ...total, from: options.flatMap(flattenOptions) };
      // "Two consecutive language courses (2.0 credits) in one of: Chinese, ...":
      // the words also say which options go together.
      return combine("allOf", choice === "in one of" ? [pick, ...lead] : [...lead, pick]);
    }
    // "Thematic Clusters (1.5 credits): 0.5 credit from each of ...": what was
    // read of the rule falls short of its total, so a person has to check it.
    const falls = isLabelled && least < total.credits;
    // "BIO120H1; Second Year (2.0 credits): ...": the words name the next rows.
    const isHeading = (index: number): boolean =>
      items[index]!.kind === "text" && index > 0 && isRestated(items[index + 1]);
    // A title can cover more than the parser recognized. Keep its amount
    // as lead text (checked by statedCredits), never a second, empty pool.
    if (falls && parts.length && req.kind === "allOf" && lead.length === 1 && lead[0]?.kind === "text" &&
        items.filter(isRestated).length === 1) {
      const body = items.slice(items.indexOf(total) + 1).filter((item) => !isRestated(item));
      const only = body[0];
      if (only?.kind === "pool" && only.credits === null && body.length === 1 && namesSubject(only)) {
        return { ...only, credits: total.credits };
      }
      return combine("allOf", [{ kind: "text", text: `${lead[0].text} (${total.credits} credits)` }, ...body]);
    }
    req.items = parts.length === 0 || falls
      ? labelTotals(items)
      : moveConditions(items.filter((item, index) => !isRestated(item) && !isHeading(index)));
    return combine(req.kind, req.items);
  }
  req.items = items;
  return req;
}

/** "(12.0 credits, including at least 1.0 credit at the 400-level) First Year:
 * BIO120H1, ...": the condition is a rule, not a label for the courses. */
function moveConditions(items: ProgramReq[]): ProgramReq[] {
  if (items[0]?.kind !== "text" || !CONDITION_LEAD_RE.test(items[0].text)) return items;
  const first = items.findIndex(hasStructure);
  return [...items.slice(first), ...items.slice(0, first)];
}

/** "Language Requirement (2.0 credits)" with no courses to go with it. */
function labelTotals(items: ProgramReq[]): ProgramReq[] {
  return items.flatMap((item, index): ProgramReq[] => {
    const next = items[index + 1];
    const isLast = !items.slice(index + 2).some((later) => later.kind === "text" && /^including\b/i.test(later.text));
    if (item.kind === "text" && next?.kind === "chooseCredits" && isRestated(next) && isLast) {
      return [{ kind: "pool", credits: next.credits, description: item.text }];
    }
    return isRestated(item) && items[index - 1]?.kind === "text" && isLast ? [] : [item];
  });
}

/** Points an amount without options at the words that say where they are. */
function describeAmounts(req: ProgramReq): ProgramReq {
  const empty = emptyAmounts.get(req);
  if (req.kind === "chooseCredits" && empty) return { kind: "pool", credits: req.credits, description: empty.wording };
  if (req.kind === "chooseCredits") req.from = req.from.map(describeAmounts);
  if (req.kind === "allOf" || req.kind === "oneOf") req.items = req.items.map(describeAmounts);
  return req;
}

/** A stand-in for the options beside it: "or equivalent", the misprint "PSY425H". */
const STAND_IN_RE = /^(?:or\b|[A-Z]{3,4}\d{2,3}[HY]?\b)/;

/** The fewest credits that can meet a requirement. */
function leastCredits(req: ProgramReq): number {
  if (req.kind === "oneOf") {
    const known = req.items.filter((item) => item.kind !== "text" || !STAND_IN_RE.test(item.text));
    return known.length ? Math.min(...known.map(leastCredits)) : 0;
  }
  if (req.kind === "allOf") return round2(req.items.reduce((sum, item) => sum + leastCredits(item), 0));
  return creditsForReq(req) ?? 0;
}

function asCreditChoice(req: ProgramReq | null): Extract<ProgramReq, { kind: "chooseCredits" }> | null {
  if (!req) return null;
  if (req.kind === "pool" && req.credits !== null && poolSubjects(req).length > 0) {
    return { kind: "chooseCredits", credits: req.credits, from: [{ ...req, credits: null }] };
  }
  if (req.kind === "chooseCredits" && req.from.length > 0 &&
      req.from.every((item) =>
        item.kind === "course" || (item.kind === "pool" && poolSubjects(item).length > 0))) {
    return req;
  }
  return null;
}

function poolSubjects(pool: PoolSpec): string[] {
  return pool.subjects ?? (pool.subject ? [pool.subject] : []);
}

/** "to a total of 7.0 credits" also counts what the text before it names. */
function isRunningTotal(amount: Extract<Token, { k: "credits" }>): boolean {
  return /^(?:to\s+)?a\s+total\s+of\b/i.test(amount.raw);
}

function isAtLeast(token: Token | undefined): boolean {
  return token?.k === "credits" && /^at\s+least\b/i.test(token.raw);
}

/** Words that lead into an amount: "approved by the chair or another 0.5 credit". */
const UNFINISHED_RE =
  /\b(?:an?|another|any|by|first|for|includes?|last|maximum|minimum|of|one|only|or|remaining|take|than|the|to|with)$/i;

/** A heading in the middle of a clause: ". Politics & Policy". */
const HEADING_RE = /^\.(?: (?:&|[A-Z][\w'-]*))+$/;

/** A rule that spreads the credits over several areas, disciplines or groups. */
const SPREAD_RE = /\b(?:two|three|four|five|\d) (?:different|distinct|separate)\b/i;

/** Prose that stands for courses it does not name, or for another way out. */
const NAMES_OPTIONS_RE = /^or\b|\b(?:areas?|courses?|clusters?|electives?|groups?|lists?)\b/i;

/**
 * Parts that restate some of the credits asked for beside them, with their
 * wording if it is known. They must be met too, but they do not add to what the
 * clause is worth.
 */
const subsetParts = new WeakMap<ProgramReq, string>();

function markAsSubset(req: ProgramReq, wording = ""): void {
  subsetParts.set(req, wording);
  if (req.kind === "allOf") req.items.forEach((item) => markAsSubset(item));
}

/**
 * "PCL469H1 and 3.0 credits with at least 1.5 credits from PCL courses: ...":
 * beside several parts, nothing in the tree says which one the subset is part
 * of, so it stays as text.
 */
function settleSubsets(req: ProgramReq): ProgramReq {
  if (req.kind !== "allOf") return req;
  const added = req.items.filter((item) => hasStructure(item) && !subsetParts.has(item));
  if (added.length < 2) return req;
  return {
    kind: "allOf",
    items: req.items.map((item) => {
      const wording = subsetParts.get(item);
      if (item.kind !== "pool" || !wording) return item;
      const text: ProgramReq = { kind: "text", text: wording };
      markAsSubset(text);
      return text;
    }),
  };
}

function addMinimum(req: ProgramReq, minimum: Minimum): ProgramReq {
  const narrowed = withMinimum(req, minimum);
  if (narrowed) return narrowed;
  const { pool, credits, raw } = minimum;
  const shared = shareAmount(req, minimum);
  if (shared) return shared;
  const part: ProgramReq = poolSubjects(pool).length > 0
    ? { kind: "pool", ...pool, credits }
    : { kind: "text", text: raw };
  markAsSubset(part, raw);
  return combine("allOf", [req, part]);
}

/**
 * "2.0 credits including at least 1.0 credit in BCH from: BCH422H1, ...,
 * CHM447H1": 1.0 credit from the BCH courses of the list and the other 1.0
 * credit from any of it.
 */
function shareAmount(req: ProgramReq, minimum: Minimum): ProgramReq | null {
  const { pool, credits } = minimum;
  if (req.kind === "allOf") {
    const [choice, ...others] = req.items.filter((item) => item.kind !== "text");
    const shared = choice && !others.length ? shareAmount(choice, minimum) : null;
    return shared && combine("allOf", req.items.map((item) => (item === choice ? shared : item)));
  }
  const subjects = poolSubjects(pool);
  if (req.kind !== "chooseCredits" || req.minimums || req.limit || !subjects.length || credits >= req.credits) return null;
  // A list of subjects alone says no more than the minimum itself.
  if (!req.from.some((option) => option.kind === "course")) return null;
  const counted = req.from.flatMap((option): ProgramReq[] => {
    if (option.kind !== "pool") {
      const codes = reqCodes(option);
      return codes.length > 0 && codes.every((code) => poolAccepts(pool, code)) ? [option] : [];
    }
    if (!poolSubjects(option).some((subject) => subjects.includes(subject))) return [];
    const accepts = levelOf(option).levels?.some((level) => !pool.levels || pool.levels.includes(level)) ?? true;
    return accepts ? [{ kind: "pool", ...pool, credits: null, ...(option.excludes ? { excludes: option.excludes } : {}) }] : [];
  });
  if (counted.length === 0) return null;
  return {
    kind: "allOf",
    items: [{ kind: "chooseCredits", credits, from: dedupe(counted) }, { ...req, credits: round2(req.credits - credits) }],
  };
}

/** Adds a level minimum to the credit choice it qualifies, if that is clear. */
function withMinimum(req: ProgramReq, minimum: Minimum): ProgramReq | null {
  if (req.kind === "allOf") {
    // After several amounts, "including" qualifies the last. A sentence of its
    // own may count every course in the clause.
    const last = req.items.length - 1;
    const amounts = req.items.flatMap((item, index) =>
      (item.kind === "chooseCredits" || item.kind === "pool") && item.credits !== null ? [index] : [],
    );
    const target = amounts.length === 1 ? amounts[0]! : last;
    if (!minimum.direct &&
        !req.items.every((item, index) => index === target || item.kind === "text")) return null;
    const narrowed = target < 0 ? null : withMinimum(req.items[target]!, minimum);
    if (narrowed && subsetParts.has(req.items[target]!)) markAsSubset(narrowed);
    return narrowed && {
      kind: "allOf",
      items: req.items.map((item, index) => (index === target ? narrowed : item)),
    };
  }

  const level = minimumLevel(minimum.pool);
  // Prose among the options stays as an option nobody can claim.
  const readable = req.kind === "chooseCredits"
    ? { ...req, from: req.from.filter(hasStructure) } : req;
  const plain = asCreditChoice(readable);
  if (!plain || !level || minimum.credits > plain.credits) return null;
  const choice = req.kind === "chooseCredits" ? req : plain;
  // "including 0.5 credit in 400-level ECO" is only a level when the whole
  // choice is ECO.
  const subjects = poolSubjects(minimum.pool);
  if (subjects.length > 0 && !choice.from.every((item) =>
    item.kind === "pool" && poolSubjects(item).every((subject) => subjects.includes(subject)))) {
    return null;
  }
  return {
    ...choice,
    minimums: [...(choice.minimums ?? []), {
      ...level, credits: minimum.credits, ...(minimum.pool.utscLevel ? { utscLevel: true } : {}),
    }],
  };
}

function minimumLevel({ minLevel, levels }: LevelInfo): { level: number; exact: boolean } | null {
  if (minLevel !== undefined) return { level: minLevel, exact: false };
  const lowest = levels?.[0];
  if (!levels || lowest === undefined) return null;
  if (levels.length === 1) return { level: lowest, exact: true };
  // "300/400-level" is open-ended, as undergraduate courses stop at 400.
  const reachesTop = levels.at(-1) === 400 && levels.length === (400 - lowest) / 100 + 1;
  return reachesTop ? { level: lowest, exact: false } : null;
}

/** Applies "at the 300+ level" to a pool that does not state a level itself. */
function atLevel(
  pool: Extract<ProgramReq, { kind: "pool" }>,
  { level, excludes }: { level: LevelInfo; excludes: string[] },
): Extract<ProgramReq, { kind: "pool" }> {
  if (pool.minLevel !== undefined || pool.levels || !poolSubjects(pool).length) return pool;
  const all = [...(pool.excludes ?? []), ...excludes];
  return { ...pool, ...level, ...(all.length > 0 ? { excludes: all } : {}) };
}

/** Takes the courses in ", excluding A, B" out of the options before it. */
function withoutCourses(options: ProgramReq[], codes: string[]): ProgramReq[] {
  if (codes.length === 0) return options;
  return options.flatMap((option): ProgramReq[] => {
    if (option.kind === "pool" && poolSubjects(option).length > 0) {
      return [{ ...option, excludes: [...(option.excludes ?? []), ...codes] }];
    }
    return option.kind === "course" && codes.includes(option.code) ? [] : [option];
  });
}

/** A level in front of a list narrows its pools and leaves out lower courses. */
function narrowOptions(
  options: ProgramReq[],
  rule: Extract<Token, { k: "level" }>,
): ProgramReq[] {
  const lowest = rule.level.minLevel ?? rule.level.levels?.[0] ?? 0;
  return options.flatMap((option): ProgramReq[] => {
    if (option.kind === "pool") return [atLevel(option, rule)];
    if (option.kind === "course") {
      return (courseLevel(option.code) ?? lowest) >= lowest ? [option] : [];
    }
    return [option];
  });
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
      !isRestated(part) &&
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
    // "HIS courses to a total of 4.0 credits". "Additional HPS courses to a
    // total of 4.0" also counts the courses in the clauses above.
    if (
      part.kind === "chooseCredits" &&
      part.from.length === 0 &&
      previous?.kind === "pool" &&
      previous.credits === null &&
      !/^(?:additional|further|more|other|remaining)\b/i.test(previous.description)
    ) {
      merged[merged.length - 1] = { ...previous, credits: part.credits };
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

/** Every course named in a requirement. */
function reqCodes(req: ProgramReq): string[] {
  if (req.kind === "course") return [req.code];
  if (req.kind === "allOf" || req.kind === "oneOf") return req.items.flatMap(reqCodes);
  return req.kind === "chooseCredits" ? req.from.flatMap(reqCodes) : [];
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
      const added = req.items.filter((item) => !subsetParts.has(item));
      for (const item of added.length > 0 ? added : req.items) {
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

/**
 * Credits a clause contributes. Normally `creditsForReq`, except when the
 * clause prints its own total, or uses "including" / "of which": those name a
 * *subset* of the credits already required, so the clause is worth the largest
 * component rather than the sum ("4.0 credits, including 1.0 credit at the 300+
 * level" is 4.0).
 */
function creditsForClause(req: ProgramReq, text: string): number | null {
  // "In addition, A or a breadth credit; and N credits from Groups ..."
  // gives two independent amounts, even if A also appears in those groups.
  if (req.kind === "allOf" && /^In addition, .+ or [\d.]+ credit from Breadth Category \d; and at least [\d.]+ credits? from Groups /.test(text) &&
      req.items[0]?.kind === "text" && req.items[0].text === "In addition") {
    return creditsForReq({ kind: "allOf", items: req.items.slice(1) });
  }
  const heading = text.match(LIST_HEADING_RE);
  if (heading && /\b[A-Z]{4}\d\d[HY]3\b/.test(text.slice(heading[0].length)) &&
      !/^(?:program|students|the program|this stream|any |at least )/i.test(text)) {
    return Number(heading[1] ?? heading[2]);
  }
  const external = text.match(/\b([\d.]+) credits? from the courses listed in requirement \d+ of the\b/i);
  if (external && req.kind === "text") return Number(external[1]);
  const [, required, all, listed, stated] = text.match(STATED_CREDITS_RE) ?? [];
  const total = (req.kind === "allOf" ? required ?? all ?? listed : undefined) ?? stated;
  if (total && (req.kind === "allOf" || req.kind === "text")) return Number(total);
  const isWorded = !RESTRICTION_RE.test(text) && !/\bcredits? and \d/i.test(text);
  const additional = (isWorded ? text.match(WORDED_CREDITS_RE) : null) ?? text.match(SUBJECT_CREDITS_RE) ??
    (SUBSET_TEXT_RE.test(text) ? text.match(/^(\d+(?:\.\d+)?) credits?\b.*[^:\s]$/i) : null);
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
  if (req.kind !== "allOf") return creditsForReq(req) ?? onlyAmount(text, req);

  const hasSubset = SUBSET_TEXT_RE.test(text);
  const isOverview = OVERVIEW_RE.test(text);
  const hasAdvice = /\bshould\b/i.test(text);
  const items = req.items.filter((item) => item.kind !== "text");
  const opening = text.match(/^(\d+(?:\.\d+)?) credits?\b/i);
  if (opening && creditsForReq({ kind: "allOf", items }) === Number(opening[1])) return Number(opening[1]);
  if (hasSubset && (isOverview || hasAdvice) && items.length < req.items.length) {
    const largest = largestAmount(items);
    return printedTotal(text, largest) ?? largest;
  }
  // Prose beside a single amount, or beside its subsets, adds nothing to it.
  const added = items.filter((item) => !subsetParts.has(item));
  const isAmount = added.length === 1 && asCreditChoice(added[0]!) !== null;
  const sum = hasSubset
    ? creditsForReq({ kind: "allOf", items }) ?? largestAmount(items)
    : creditsForReq(isAmount && !isOverview ? { kind: "allOf", items } : req);
  // An amount without courses is the printed one, not what the courses are worth.
  const named = items.filter((item) => item.kind !== "pool" || isPoolConstrained(item));
  const worth = named.length < items.length ? creditsForReq({ kind: "allOf", items: named }) : sum;
  return printedTotal(text, worth) ?? sum ?? onlyAmount(text, req);
}

/** Does every part of it state what it is worth? */
function hasWorth(req: ProgramReq): boolean {
  if (req.kind === "allOf" || req.kind === "oneOf") return req.items.every(hasWorth);
  return creditsForReq(req) !== null;
}

/** Is every part of it a named course, apart from labels? */
function namesCourses(req: ProgramReq): boolean {
  if (req.kind === "allOf" || req.kind === "oneOf") return req.items.every(namesCourses);
  return req.kind === "course" || req.kind === "text";
}

/** "2.0 to 2.5 credits from A, B/(C, D)": the amount printed for courses that
 * are not all worth the same, if it is the only one in the text. */
function onlyAmount(text: string, req: ProgramReq): number | null {
  if (!namesCourses(req)) return null;
  const [amount, ...others] = normalizeCreditUnits(text).matchAll(/(\d+(?:\.\d+)?)(?:\s*(?:to|[-–])\s*(\d+(?:\.\d+)?))?\s*credits?\b/gi);
  const least = leastCredits(req);
  return amount && !others.length && amount.slice(1).some((bound) => Number(bound) === least) ? least : null;
}

const BRACKETED_TOTAL_RE =
  /\((?:(?:a )?total of |no more than )?(\d+(?:\.\d+)?) credits?(?:(?: in)? total)?\)/gi;

/**
 * The total a clause prints beside its courses, as a label ("Core courses (1.5
 * credits): A and B") or at the end ("A and B (total of 1.0 credit)"). It says
 * what the listed courses add up to.
 */
function printedTotal(text: string, sum: number | null): number | null {
  const plain = normalizeCreditUnits(text);
  const [total, ...others] = plain.matchAll(BRACKETED_TOTAL_RE);
  if (!total || others.length) return null;
  const credits = Number(total[1]);
  const before = plain.slice(0, total.index);
  if (ANY_CREDITS_RE.test(before)) return null;
  if (!COURSE_CODE_IN_TEXT.test(before)) return /[a-z]/i.test(before) ? credits : null;
  // If the courses are worth less than it, it is the heading of the rows below:
  // "TRN250Y1 Year 3 (2 FCEs)".
  const closes = /^\.?$/.test(plain.slice(total.index + total[0].length).trim());
  return closes && credits <= (sum ?? credits) ? credits : null;
}

function largestAmount(items: ProgramReq[]): number | null {
  const amounts = items.map(creditsForReq).filter((value) => value !== null);
  return amounts.length > 0 ? Math.max(...amounts) : null;
}

/** Caps, totals that cover other clauses and bracketed totals in front of the
 * rules all hold amounts that do not add to what the clause is worth. */
const OVERVIEW_RE =
  /^\(|\b(?:maximum|no more than|only|up to|to (?:a total of )?\d+(?:\.\d+)? credits?)\b/i;
const SUBSET_TEXT_RE = /\b(?:including|of\s+which|which\s+must\s+include)\b/i;

// ---------------------------------------------------------------------------
// Completion-requirements parser
// ---------------------------------------------------------------------------

/** A subtotal printed on its own line is useful for display. Only retire
 * the row when the requirements it introduces are actually present. */
function isSubtotal(text: string, next: ProgramClause | undefined): boolean {
  if (!next || next.advisory) return false;
  if (/^\([\d.]+ credits? required\)$|^[\d.]+ credits?\s*:$|^(?:first|second|third|fourth) year [\d.]+ credits?$/i.test(text)) return true;
  if (/^\([\d.]+ credits?\) (?:first|second|third|fourth) year \([\d.]+ credits?\):$/i.test(text)) return true;
  const labelled = text.match(/^[A-Za-z ]+: ([\d.]+) credits?$/i);
  if (labelled) return next.index === "1" || (next.text.startsWith(labelled[1] + " credits in ") && /are required/i.test(next.text));
  const heading = text.match(/^([^()]+?)\s*\([\d.]+ credits?(?:; offered at [\w ]+)?\s*\)\s*[:*]?$/i);
  if (!heading || /\b(?:choose|any of|minimum|maximum|at least|up to|must|permission)\b/i.test(heading[1]!)) return false;
  return /^(?:years? [1-4]|(?:first|second|third|fourth|any|later) years?\b|(?:fall|winter) session|core\b)|\bstream$/i.test(heading[1]!) ||
    /^(?:[A-D]-level courses|additional required courses|writing requirement)$/i.test(heading[1]!) ||
    (/:$/.test(heading[1]!) && next.index === "1") ||
    (/^\d+ \. .+ electives in /i.test(text) && /^(?:at least )?[\d.]+ credits? from/i.test(next.text)) ||
    (/:$/.test(text) && (next.index === "1" || next.courses.length > 0));
}

/** UTSC prints the target either within a heading or after a dash. The
 * quantity can be the only indication of what a manual check is worth. */
const LIST_HEADING_RE =
  /^(?:[^()\d.;]{1,85} )?(?:\((?:at least )?([\d.]+) credits?(?: (?:as follows|(?:at the [A-D]- or [A-D]-level, )?(?:as )?from(?: among)?(?: the following(?: list)?)?))?\s*\)\*?\s*:?|[-–] ([\d.]+) credits?(?: from(?: the following)?| as follows)?:)\s+/i;

/** Standalone totals have a separate list of requirements. In particular,
 * "credits are required from ..." within one rule is not a summary. */
const PLAIN_TOTAL_RE =
  /^(?:a minimum of )?(\d+(?:\.\d+)?)\s*(?:total |[A-Z]{3} (?=credits? are required))?credits?\b(?: (?:in|of) [A-Z]{3}(?:\/ ?[A-Z]{3})?(?= are required))?(?: are required)?(?:\s*[,;]?\s*(?:including|of which|with at least|which must include)\b.*|\s*\(total\)|,? (?:specified as follows|as follows|(?:meeting|fulfilling) the following requirements))?[.:]?$/i;
const PROGRAM_TOTAL_RE =
  /^(?:(?:certificate|(?:academic )?program) requirements )?(?:students (?:must )?complete|(?:the|this) program (?:requires(?: (?:students to complete|(?:the )?completion of))?|has|consists of)) (?:a (?:minimum|total) of |at least )?([\d.]+) (?:required )?credits?\b(?=[.:]?$|,? (?:as follows|as (?:described|indicated) below|including|of which(?! no more than)|and includes the following requirements)\b)/i;

type Coverage = Extract<ProgramReq, { kind: "coverage" }>;

/** The older calendars write some of the same quantities in words. Only
 * convert unambiguous weights. A count of courses can include year courses. */
const MINIMUM_WORDS_RE = new RegExp(`\\b(${NUMBER_WORDS.join("|")}) (?=(?:[A-Z]{3} )?(?:credits?|full[ -]|half[ -]|FCE|[1-4]00))`, "gi");

function minimumWording(text: string): string {
  return lowerAmounts(normalizeCreditUnits(text.replace(MINIMUM_WORDS_RE, (_, word: string) =>
    String(NUMBER_WORDS.indexOf(word.toLowerCase()) + 1) + " ")))
    .replace(/\bF\.C\.E\.s?\s+/gi, "credits ")
    .replace(/\bat least one at the (?=\d00)/gi, "at least 1 credit at the ")
    .replace(/\b(\d+(?:\.\d+)?) (300\/400|[1-4]00\+) (?:credits?|FCEs?)\b/gi, "$1 credits at the $2 level")
    .replace(/\bFCE[’']s\b/gi, "credits")
    .replace(/\bfourth year level\b/gi, "400-level")
    .replace(/\bmust be a the /gi, "must be at the ")
    .replace(/\b(\d+) ([1-4]00[- +]*(?:level|series)) half-year courses?/gi, (_, n: string, level: string) =>
      `${Number(n) / 2} credits at the ${level}`)
    .replace(/\b(\d+) half ([A-Z]{3}) course at the/g, (_, n: string, subject: string) =>
      `${Number(n) / 2} ${subject} credits at the`)
    .replace(/\b([A-Z]{3}) credits? must be at the/g, "$1 credits at the")
    .replace(/\b(full[- ]course equivalents?|FCEs?)\b/gi, "credits")
    .replace(/\b(\d+) (?:([A-Z]{3}) )?half[- ]course equivalents?/g, (_, n: string, subject?: string) =>
      `${Number(n) / 2} ${subject ? subject + " " : ""}credits`)
    .replace(/\b(\d+) full ([1-4]00[+ -]*(?:series|level)) courses?\b/gi, "$1 credits at the $2")
    .replace(/\b(\d+(?:\.\d+)?) credits? ([A-Z]{3}) courses? at the/g, "$1 $2 credits at the")
    .replace(/\b([\d.]+) credits? of the student['’]s (?:[\d.]+ credits|program)/gi, "$1 credits")
    .replace(/\bcredits? must be in [A-Za-z ]+ \(([A-Z]{3}) prefix courses\),? at the/g, "$1 credits at the")
    .replace(/\b([\d.]+) credits? of these at the\b/gi, "$1 credits at the")
    .replace(/\bincluding ([\d.]+) at the/gi, "including $1 credits at the")
    .replace(/(?<!\S)\.(\d+) credits?/gi, "0.$1 credits")
    .replace(/\bcredits? at the ([A-Z]{3}) ([1-4]00)/g, "$1 credits at the $2")
    .replace(/\b(credits?) from a (?=[1-4]00)/gi, "$1 from ")
    .replace(/\b([A-D])\/([1-4]00)/g, "$2");
}

/** Read each minimum independently. They can be separated by a maximum,
 * a sentence boundary, or a second "including". */
function levelMinimums(text: string): Coverage[] {
  const rules: Coverage[] = [];
  const wording = minimumWording(text);
  const prefix = text.match(/\(([A-Z]{3}) prefix courses\)|must be ([A-Z]{3}) courses \(including/);
  for (const amount of wording.matchAll(/\b(?:at least (?:one )?|(?:a )?minimum of )?\d+(?:\.\d+)?\b/gi)) {
    const before = wording.slice(0, amount.index);
    if (/(?:up to|(?:no|not) more than|maximum of|at most|only) (?:a )?$/i.test(before)) continue;
    const rest = wording.slice(amount.index);
    const match = matchMinimum(rest, false);
    if (!match) continue;
    const { credits, pool, raw } = match.minimum;
    if (!pool.levels && !pool.minLevel) continue;
    const after = rest.slice(match.len);
    if (/^\s*(?:may|can|from (?:the )?groups?\b|in at least|in literature|language teaching|linguistics\/)/i.test(after)) continue;
    const previous = rules.at(-1);
    const subject = prefix?.[1] ?? prefix?.[2] ??
      (/\bof which (?:one |a )?$/i.test(before) || /\bof which\b/i.test(raw) ? previous?.subject : undefined);
    // Keep the inherited department visible even when the amount stands alone.
    const inherited = subject && !poolSubjects(pool).length ? subject : undefined;
    const description = raw.replace(/\bcredits?\b/i, (unit) =>
      (inherited ? inherited + " " : "") + (credits <= 1 && !text.includes(raw) ? "credit" : unit));
    rules.push({ ...(inherited ? { subject: inherited } : {}), ...pool, kind: "coverage", credits, description });
  }
  return rules;
}

function sameMinimum(a: Coverage, b: Coverage): boolean {
  const sameLevel = a.minLevel === b.minLevel && a.levels?.join() === b.levels?.join();
  const sameRange = a.minLevel === 300 && b.levels?.join() === "300,400" ||
    b.minLevel === 300 && a.levels?.join() === "300,400";
  return a.credits === b.credits && (sameLevel || sameRange) &&
    (!poolSubjects(a).length || poolSubjects(a).join() === poolSubjects(b).join());
}

/** A year heading sometimes lands at the end of the preceding list. Its
 * minimum belongs to the rows below it, never to the preceding list. */
const NEXT_YEAR_MINIMUM_RE =
  /\s+((?:first|second|third|fourth) year: \((at least [\d.]+ credits? at (?:the )?\d00-level)\))$/i;

/** A continuation beginning "with at most ... and at least ..." qualifies
 * the previous selection. Its exception belongs to the ceiling alone. */
function choiceBounds(text: string): ProgramReq | null {
  const parts = normalizeCreditUnits(text).match(
    /^with (at most ([\d.]+) credits? from (.+? courses)(?:, \(excluding ([^()]+)\))?), and (at least .+?)\.?$/i,
  );
  if (!parts) return null;
  const pool = parseCoursePool(parts[3]!);
  const floor = matchMinimum(parts[5]!, false);
  if (!pool || !poolSubjects(pool).length || !floor || floor.len !== parts[5]!.length) return { kind: "text", text };
  const { minimum } = floor;
  return combine("allOf", [
    { ...pool, kind: "coverage", credits: Number(parts[2]), maximum: true, description: parts[1]!,
      ...(parts[4] ? { excludes: extractCourseCodes(parts[4]) } : {}) },
    { ...minimum.pool, kind: "coverage", credits: minimum.credits, description: minimum.raw },
  ]);
}

function scopedMinimums(sections: ProgramReqSection[], counted: Coverage[]): ProgramClause[] {
  const extra: ProgramClause[] = [];
  for (const [i, section] of sections.entries()) {
    const rows = section.clauses;
    for (const [j, clause] of rows.entries()) {
      // A minimum "from Groups A and/or B" applies to courses on those
      // two printed lists. Some earlier editions omit the lists entirely.
      if (clause.advisory && /^notes?: at least .*from Groups A and\/or B/i.test(clause.text)) {
        const groups = ["A", "B"].map((name) => rows.find((row) => row.text.startsWith("Group " + name + " (")));
        const amount = minimumWording(clause.text).match(/at least ([\d.]+) credits?.*300\/400/i);
        if (amount) {
          const courses = groups.flatMap((group) => group?.courses ?? []).filter((code) => (courseLevel(code) ?? 0) >= 300);
          const text = clause.text.split(/ Courses may only| Effective Fall/)[0]!;
          // Even a manual check of the narrower rule covers the general floor.
          counted.push({ kind: "coverage", minLevel: 300, credits: Number(amount[1]), description: text });
          const req: ProgramReq = groups.every((group) => group?.courses.length)
            ? { kind: "coverage", credits: Number(amount[1]), courses, description: text }
            : { kind: "text", text };
          extra.push({ index: null, text, req, credits: null, advisory: false, courses: [] });
        }
        continue;
      }
      const previous = rows[j - 1];
      // A continuation with additional minimums and a shared cap describes
      // the preceding choice. Confirming it must not award the first amount.
      if (previous?.credits && clause.req?.kind === "text" &&
          /^with at least .*?\badditional (?:FCE|credits?).*?\bno more than\b/i.test(clause.text)) {
        clause.credits = null;
      }
      const these = clause.text.match(/^These ([\d.]+) credits must include: /i);
      const continuation = previous?.req?.kind === "chooseCredits" && /^with at (?:most|least) /i.test(clause.text);
      if ((these && clause.advisory && previous?.credits === Number(these[1])) || continuation) {
        const bounds = continuation ? choiceBounds(clause.text) : null;
        // Group caps and additional amounts overlap. Checking just the first
        // readable floor would let one course stand in for several credits.
        const complex = /\b(?:groups?|additional|no more than|at most)\b/i.test(clause.text);
        if (!these && !bounds && !/\badditional\b/i.test(clause.text)) continue;
        const rules = levelMinimums(clause.text);
        counted.push(...rules);
        const text = clause.text;
        const req = bounds ?? (complex || !rules.length ? { kind: "text" as const, text } : combine("allOf", rules));
        const check = { req, credits: null, coverageOf: [programClauseKey(i, j - 1)] };
        if (clause.advisory) extra.push({ ...clause, ...check, advisory: false });
        else Object.assign(clause, check);
        continue;
      }
      const nextYear = clause.text.match(NEXT_YEAR_MINIMUM_RE);
      const pair = clause.text.match(/^(?:for numbers|note: from section) (\d+) and (\d+)(?: above)?, /i);
      if (!nextYear && !pair) continue;
      const keys = rows.flatMap((row, k) => {
        if (row.advisory) return [];
        const selected = pair ? k < j && (row.index === pair[1] || row.index === pair[2]) : k > j;
        return selected ? [programClauseKey(i, k)] : [];
      });
      if (!keys.length || (pair && keys.length !== 2)) continue;
      const rules = levelMinimums(nextYear?.[2] ?? clause.text);
      if (!rules.length) continue;
      const check = { req: combine("allOf", rules), credits: null, coverageOf: keys };
      if (nextYear) {
        const body = clause.text.slice(0, nextYear.index);
        const req = reparseClause(body);
        if (!req) continue;
        clause.req = req;
        clause.credits = creditsForClause(req, body);
        extra.push({ ...check, text: nextYear[1]!, index: null, courses: [], advisory: false });
      } else if (clause.advisory) {
        extra.push({ ...clause, ...check, advisory: false });
      } else {
        Object.assign(clause, check);
      }
      counted.push(...rules);
    }
  }
  return extra;
}

/** With a subject or "additional" between the amount and FCE the
 * ordinary unit normalizer misses the weight. Preserve the original row,
 * including the manual check for open-ended elective categories. */
function restoreWordedAmounts(clauses: ProgramClause[]): void {
  for (const clause of clauses) {
    if (!clause.advisory || clause.courses.length) continue;
    const text = clause.text.replace(
      /^((?:A further )?[\d.]+ [^()\d.;]+? )(?:FCEs?|full course equivalents?)\b/i,
      "$1credits",
    );
    const worded = text !== clause.text && text.match(WORDED_CREDITS_RE);
    if (!worded) continue;
    if (!clause.index && !/credits at the \d00-level(?: is required|;)/i.test(text)) continue;
    const body = text.split(/; in addition, students may | is required\. It is recommended/i)[0]!;
    const req = reparseClause(body);
    const amount = Number(worded[1]);
    clause.advisory = false;
    clause.req = req && isSettled(req, body) && creditsForClause(req, body) === amount
      ? req : { kind: "text", text: clause.text };
    clause.credits = amount;
  }
}

/** Distribution tables sometimes name the subject only once. A bare
 * level elsewhere on the page is not permission to count every subject. */
function resolveDistribution(clauses: ProgramClause[]): void {
  const heading = clauses[0]?.text.match(/^At least [\d.]+ ([A-Z]{3}) credits(?: fulfilling the following distribution requirements:|, and [\d.]+ credits in one or more languages)/);
  for (const [i, clause] of clauses.entries()) {
    if (clause.advisory || clause.courses.length) continue;
    const text = normalizeCreditUnits(clause.text);
    if (heading && clause.req?.kind === "pool" && !namesSubject(clause.req) &&
        /^(?:at least (?:one )?)?[\d.]+ credits? at the \d00[+ -]*level(?:, including at least (?:one )?[\d.]+ credits? at the \d00-level)?\.?$/i.test(text)) {
      const [level, subset] = levelMinimums(text);
      if (!level) continue;
      const pool: ProgramReq = { ...level, kind: "pool", subject: heading[1]! };
      clause.req = subset ? addMinimum(pool, { pool: subset, credits: subset.credits, raw: subset.description, direct: true }) : pool;
    }
    // A spelled-out department follows a rule giving its code. Only
    // resolve the name when all the preceding course codes agree.
    const named = text.replace(/(\d00) level/g, "$1-level").match(/^An additional ([\d.]+ credits?) in (\w+) (at the \d00 or \d00-level) \(([\d.]+ of which must be taken at the \d00-level), i\.e\., [\d.]+ credits? \3 and [\d.]+ at the \d00-level\)\.$/i);
    const previous = clauses[i - 1]?.req;
    if (named && previous?.kind === "pool" && previous.subject && named[2]!.toUpperCase().startsWith(previous.subject)) {
      const codes = clauses.slice(0, i).flatMap((row) => row.advisory ? [] : row.courses);
      if (codes.length && codes.every((code) => courseSubject(code) === previous.subject)) {
        const req = reparseClause(`${named[1]} in ${previous.subject} ${named[3]}, ${named[4]}`);
        if (req?.kind === "chooseCredits" && req.minimums) clause.req = req;
      }
    }
    // "Additional ... courses, to a total of ... meeting the following
    // two conditions". The numbered rows are minima within the same total.
    const total = text.match(/Additional ([A-Z]{3}) courses, to a total of ([\d.]+) credits and meeting the following two conditions:$/);
    const first = clauses[i + 1], second = clauses[i + 2], alternatives = clauses[i + 3];
    if (!total || first?.index !== "1" || second?.index !== "2" ||
        !alternatives?.text.endsWith("may also be used in meeting the above two conditions.")) continue;
    const lower = levelMinimums(first.text), upper = levelMinimums(second.text);
    if (lower.length !== 1 || upper.length !== 2 || lower[0]?.minLevel !== 200 ||
        upper[0]?.minLevel !== 300 || upper[1]?.levels?.join() !== "400") continue;
    const credits = Number(total[2]);
    const introductory = clauses[i - 1]?.text.match(/up to ([\d.]+) credit at the 100 level will count/i);
    if (!introductory) continue;
    clause.req = {
      kind: "chooseCredits", credits,
      from: [{ kind: "pool", subject: total[1]!, credits: null, description: total[1]! },
        ...alternatives.courses.map((code) => ({ kind: "course" as const, code }))],
      // Reserve room for the higher years when more than the total is available.
      minimums: [
        { level: 200, credits: credits - Number(introductory[1]) },
        { level: 300, credits: upper[0].credits },
        { level: 400, exact: true, credits: upper[1].credits },
      ],
    };
    clause.credits = credits;
    first.req = lower[0]!;
    second.req = combine("allOf", upper);
    first.credits = second.credits = null;
    markAsReference(alternatives);
  }
}

/** These program minimums accompany area lists or exceptions that still
 * need a student's review. Count courses from the other rows only once. */
function distributionMinimum(text: string): Coverage | null {
  const areas = text.match(/^At least ([\d.]+) credits must be ([A-Z]{3}) courses\.(?= Students must take .*?courses dedicated to )/);
  if (areas) return { kind: "coverage", credits: Number(areas[1]), subject: areas[2]!, description: areas[0] };
  const campus = text.match(/^Students must take at least [\d.]+ credits, but no more than [\d.]+ credits, of ([A-Z]{3}) at the ([1-4]00) level(?:\. Of these [\d.–-]+ credits, at least|, of which) ([\d.]+) credits must be completed at (UTM|UTSC|UTSG)\b/);
  if (!campus) return null;
  const [, subject, level, credits, name] = campus;
  return {
    kind: "coverage", credits: Number(credits), subject: subject!, levels: [Number(level)], campus: campusDigit(name!),
    description: credits + " credits in " + name + " " + subject + " courses at the " + level + " level",
  };
}

/** A listed project can also fill a course slot. The internship route
 * is a separate alternative that only the student can confirm. */
function activityRequirement(text: string): ProgramReq | null {
  const activity = text.match(/\bexperiential activity must be met by completing at least one of the following: (.+)$/i);
  if (!activity) return null;
  const [list, manual] = activity[1]!.split(/[.,] (?=Students who complete |Professional Experience Year)/);
  const courses = extractCourseCodes(list!);
  if (!courses.length || !/^(?:\s*[A-Z]{3,4}\d{2,3}[HY]\d\s*,?)+\.?$/.test(list!)) return null;
  const items: ProgramReq[] = courses.map((code) => ({ kind: "course", code }));
  if (manual) items.push({ kind: "text", text: manual });
  return { kind: "oneOf", items };
}

/** When two subject ranges divide the program total, the overall minimum
 * checks those same courses. Only the lower end is compulsory in each pool,
 * but credits up to the upper end also count toward the program. */
function subjectRanges(clauses: ProgramClause[]): void {
  const index = clauses.findIndex((clause) => /must be [A-Z]{3} and\/or [A-Z]{3} courses/.test(clause.text));
  if (index < 0) return;
  const summary = clauses[index]!;
  const text = normalizeCreditUnits(summary.text);
  const minimum = text.match(/^(?:\([^()]+\) )?At least ([\d.]+) credits? must be ([A-Z]{3}) and\/or ([A-Z]{3}) courses\.(?: [\d.]+ credits? may be taken from .*)?$/);
  if (!minimum) return;
  const subjects = [minimum[2]!, minimum[3]!];
  const ranges = clauses.slice(index + 1).flatMap((row) => {
    const range = normalizeCreditUnits(row.text).match(/^([\d.]+) to ([\d.]+) credits? (?:from any ([A-Z]{3}) courses|in language \(([A-Z]{3}) courses\))\.?$/);
    if (!range || row.advisory || row.credits !== Number(range[1])) return [];
    return [{ row, subject: range[3] ?? range[4]!, credits: Number(range[1]), maxCredits: Number(range[2]) }];
  });
  if (!subjects.every((subject) => ranges.some((range) => range.subject === subject)) &&
      !resolveLanguageComponents(clauses.slice(index + 1), subjects)) return;
  const rules: Coverage[] = [
    { kind: "coverage", credits: Number(minimum[1]), subjects, description: summary.text },
    ...levelMinimums(text),
  ];
  summary.req = combine("allOf", rules);
  summary.credits = null;
  summary.advisory = false;
  for (const { row, subject, credits, maxCredits } of ranges) {
    if (subjects.includes(subject)) row.req = { kind: "pool", subject, credits, maxCredits, description: row.text };
  }
}

/** A program-wide ceiling can follow a separate, manual distribution
 * check. Only the rows that select courses contribute to the ceiling. */
function namedCourseCaps(sections: ProgramReqSection[]): ProgramClause[] {
  const caps: ProgramClause[] = [];
  for (const clause of sections.flatMap((section) => section.clauses)) {
    if (!clause.advisory && !clause.coverageOf) continue;
    const named = clause.text.match(PROGRAM_COURSE_CAP_RE);
    if (!named) continue;
    const courses = extractCourseCodes(named[2]!);
    const req: Coverage = {
      kind: "coverage", credits: Number(named[1]), courses, maximum: true, description: named[0],
    };
    const coverageOf = sections.flatMap((section, i) => section.clauses.flatMap((row, j) =>
      row.advisory || row.coverageOf ? [] : [programClauseKey(i, j)]));
    if (named[0] === clause.text) {
      Object.assign(clause, { req, credits: null, advisory: false, coverageOf });
    } else {
      caps.push({ index: null, text: named[0], credits: null, courses, advisory: false, req, coverageOf });
    }
  }
  return caps;
}

function checkProgramMinimums(sections: ProgramReqSection[], dropped: string | null): void {
  const clauses = sections.flatMap((section) => section.clauses);
  const counted: Coverage[] = [];
  const extra = scopedMinimums(sections, counted);
  const summaries = dropped ? [dropped] : [];
  for (const clause of clauses) {
    const body = dropped && clause.text.startsWith(dropped) ? clause.text.slice(dropped.length) : clause.text;
    const text = normalizeCreditUnits(body);
    const activity = activityRequirement(text);
    if (activity) {
      clause.req = activity;
      clause.credits = null;
      clause.checkOnly = true;
      clause.advisory = false;
      continue;
    }
    const distribution = distributionMinimum(text);
    if (distribution) {
      clause.req = { kind: "text", text: clause.text };
      clause.credits = null;
      clause.advisory = false;
      extra.push({ index: null, text: distribution.description, credits: null, courses: [], advisory: false, req: distribution });
      continue;
    }
    if (!/(?:[1-4]00|[A-D]-).*(?:level|series)|[1-4]00\+|300\/400 credits/i.test(text)) continue;
    if (!clause.advisory && !clause.courses.length && /^(?:required courses )?\([\d.]+ credits?[^()]*\) (?:first year:|[a-z ]+ foundations of [a-z ]+)$/i.test(text)) {
      markAsReference(clause);
    }
    if (clause.advisory) {
      if (/^notes?: at least .*from Groups A and\/or B/i.test(text)) continue;
      if (/^(?:\(?[\d.]+(?:\s*(?:to|or|[-–])\s*[\d.]+)? (?:[A-Z]{3} )?credits?\b|\(?total\b|required courses \(|a total of |students must complete a total of |of these:|notes?: (?:at least |[\d.]+ credits? must be))/i.test(text) ||
          /\b(?:major|minor|specialist) \([\d.]+ credits including /i.test(text) ||
          PROGRAM_TOTAL_RE.test(text)) summaries.push(clause.text);
      else if (/^(?:notes?: )?(?:no more than|only) /i.test(text)) {
        // The rest of the note may describe unrelated rules or examples.
        const cap = clause.text.match(PROGRAM_FIRST_YEAR_CAP_RE);
        if (cap) summaries.push(cap[0]);
      }
      continue;
    }
    const rules = levelMinimums(text.replace(NEXT_YEAR_MINIMUM_RE, ""));
    if (!rules.length) continue;
    counted.push(...rules);
    const stream = clauses.length > 1 && streamMinimums(text, rules);
    if (stream) {
      clause.req = stream;
      clause.credits = null;
      continue;
    }
    // With no separate course list the subject total is itself the rule.
    if (clauses.length === 1 && /^[\d.]+ credits? in [A-Z]{3} are required, including at least [\d.]+ credits? at the [\d/ -]+level\.?$/.test(text)) {
      const req = reparseClause(text.replace(" are required", ""));
      if (req?.kind === "chooseCredits" && req.minimums) clause.req = req;
    }
    // These lines already have a saved, counted slot. Change what it checks
    // in place. A minimum over particular groups cannot use the entire program.
    if (clauses.length > 1 && !clause.courses.length && /^(?:of the courses chosen,|of the [\d.]+ credits required for the (?:minor|major|specialist),|at least [\d.]+ credits of the student['’]s |[\d.]+ (?:(?:total|[A-Z]{3}) )?credits?(?: in [A-Z]{3})? are required[,;]? (?:including|of which|with at least))/i.test(text) &&
        !/\b(?:from each|teaching|literature|permission|no more than|maximum|unless|of which [\d.]+ credit must be [A-Z]{3}\.)/.test(text)) {
      clause.req = combine("allOf", rules);
      clause.credits = null;
    }
  }
  const caps: ProgramClause[] = [];
  for (const text of summaries) {
    const cap = text.match(PROGRAM_FIRST_YEAR_CAP_RE)
      ?? text.match(/\b(?:no more than|at most|(?:a )?maximum of) ([\d.]+) (?:credits?|FCEs?) at (?:the )?100[- ]level\b/i);
    if (cap) {
      const req: Coverage = { kind: "coverage", credits: Number(cap[1]), levels: [100], maximum: true, description: cap[0] };
      caps.push({ index: null, text: cap[0], credits: null, courses: [], advisory: false, req });
    }
    // A count of courses, unlike a count of FCEs, cannot be inferred from
    // their combined weight when a full-year course is an option.
    if (/\b(?:one|two|three|four|five) (?:[A-Z]{3} )?(?:[1-4]00[+ -]*(?:series|level) courses?|course at the [1-4]00)\b/i.test(text)) {
      extra.push({ index: null, text, credits: null, courses: [], advisory: false, req: { kind: "text", text } });
      continue;
    }
    const levels = levelMinimums(text);
    // The calendars sometimes omit the referenced group lists altogether.
    if (!levels.length && /\bcredits? at the [34]00[+-]* level from group [A-Z]\b/i.test(text)) {
      extra.push({ index: null, text, credits: null, courses: [], advisory: false, req: { kind: "text", text } });
      continue;
    }
    const missing = levels.filter((rule) => !counted.some((other) => sameMinimum(rule, other)));
    if (!missing.length) continue;
    counted.push(...missing);
    extra.push({
      index: null, text: missing.map((rule) => rule.description).join("; "),
      credits: null, courses: [], advisory: false, req: combine("allOf", missing),
    });
  }
  extra.push(...caps, ...namedCourseCaps(sections));
  // Manual ticks on existing rows use section.clause positions.
  if (extra.length) sections.push({ label: "Program minimums", credits: null, clauses: extra });
}

/**
 * Apply the calendar's campus to open subject pools after parsing, so progress
 * and suggestions use the same rule. A common subject prefix alone does not
 * establish transfer credit. Explicit course options and campus-specific
 * ranges are separate rules. Coverage tests can still inspect those options.
 */
export function scopeProgramPools(completion: ProgramCompletion, campus: "1" | "3" | "5"): void {
  for (const section of completion.sections) {
    for (const clause of section.clauses) {
      if (!clause.req) continue;
      const pools: PoolSpec[] = openPools(clause.req);
      // Transcript limits see courses outside the allocation, including other campuses.
      if (clause.checkOnly) pools.push(...minimums(clause.req));
      if (clause.substitution) pools.push(...openPools(clause.substitution.replacement));
      for (const pool of pools) {
        if (!namesSubject(pool) || pool.campus || pool.between || pool.utscLevel) continue;
        // A Scarborough clause can expressly include numeric levels from
        // another campus, e.g. "any D-level or 400-level CHM course".
        if (campus === "3" && /[A-D]-level or [1-4]00-level/i.test(pool.description)) continue;
        pool.campus = campus;
        // These directories explicitly list visiting subjects alongside
        // local ones. The exception applies only to the named prefix.
        if (campus === "5" && /\bESS \(St\. George\)/i.test(clause.text) && pool.subjects?.includes("ESS")) {
          pool.otherCampuses = { ESS: ["1"] };
        }
        if (campus === "3" && pool.subjects?.includes("JAL") && pool.subjects.includes("JLP")) {
          pool.otherCampuses = { JAL: ["1", "5"], JLP: ["1", "5"] };
        }
        if (campus === "3" && pool.subjects?.includes("ACT")) pool.otherCampuses = { ACT: ["1"] };
      }
    }
  }
}

/** Current and archived Arts & Science calendars share a home campus. */
export function parseArtsScienceRequirements(rawHtml: string): ProgramCompletion {
  const completion = parseCompletionRequirements(rawHtml);
  scopeProgramPools(completion, "1");
  return completion;
}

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
  let dropped: string | null = null;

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
  const wholeText = htmlToText(liveHtml(rawHtml));
  const printed = new Map<ProgramClause, string>();
  const isRepeated = (code: string): boolean => wholeText.split(code).length > 2;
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
      const live = liveHtml(lineHtml);
      const original = htmlToText(lineHtml);
      if (!original) continue;
      const currentText = live === lineHtml ? original : htmlToText(live);
      let text = currentText || original;
      const courses = extractCourseCodes(live);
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
        // A first-year cap may follow this heading on the same line.
        const intro = normalized.match(/^A total of ([\d.]+) credits?, meeting the following requirements: ?(.*)$/i);
        if (intro && /^\.?$/.test(intro[2]!.replace(PROGRAM_FIRST_YEAR_CAP_RE, ""))) {
          totalCredits = Number(intro[1]);
          summary = true;
        }
        // Archived introductions sometimes end with the program total after contact details.
        const contact = normalized.match(/^(?:Consult .+?|\S+@\S+) (\(([\d.]+) credits?(?:,? including [^()]+)?\))\.?$/i);
        if (contact && !courses.length) {
          totalCredits = Number(contact[2]);
          dropped = contact[1]!;
          summary = true;
        }
        const total = normalized.match(TOTAL_CREDITS_RE);
        if (total?.[1] !== undefined) {
          totalCredits = Number.parseFloat(total[1]);
          summary = /^\([^()]*(?:\([^()]*\)[^()]*)*\)[.:]?$/.test(text);
          // Only drop the exact first-line form we already skipped. Totals
          // with legacy units or punctuation keep their saved clause slots.
          if (summary && blockIndex === 1 && TOTAL_CREDITS_RE.test(text) && text.endsWith(")")) {
            dropped = text;
            continue;
          }
        }
        // Keep a standalone total as a note in its original slot. This keeps
        // persisted section.clause keys stable and avoids claiming courses
        // for program-wide level minimums a second time.
        const plain = normalized.match(PLAIN_TOTAL_RE) ?? normalized.match(PROGRAM_TOTAL_RE);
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
          const overview = target.req?.kind === "text" && target.credits === null &&
            OVERVIEW_LEAD_RE.test(target.text) && !courses.length;

          if (printed.has(target) || currentText !== original) {
            const shown = alternatives ? `(${original.replace(/\s+or\s*$/i, "")})` : original;
            printed.set(target, (printed.get(target) ?? target.text) + separator + shown);
          }
          if (!currentText) continue;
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
          target.req = target.advisory
            ? null
            : overview ? { kind: "text", text: target.text } : reparseClause(target.text);
          if (target.req && !overview) target.courses = withCompletedCodes(target.courses, target.text);
          target.credits =
            target.req === null || overview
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

      const counted = index !== null && !noteList && text.match(/^[Oo]ne ([A-Z]{3}) (\d00)-level course\.?$/);
      const note = noteList ? classifyNote(text, courses.length > 0) : null;
      const overview = OVERVIEW_LEAD_RE.test(text) && !/^[\d.]+ credits? are required\.?$/i.test(text) && courses.every(isRepeated) && blocks.length > 1 &&
        sections.every((section) => section.clauses.every((clause) => clause.advisory));
      const manual = levelMinimum || overview || note === "manual";
      const advisory =
        !currentText || referenceSection || block.list === "alpha" ||
        (!manual && !counted && (summary || note === "advisory" || isAdvisoryText(text, courses.length > 0)));

      // A summary glued to first year describes the whole program. Only the
      // following courses determine this row's value and its requirements.
      const lead = blockIndex === 1 && courses.length && text.match(
        /^(\([\d.]+ credits?,? (?:including|no more than|with a maximum of) [^()]+\)) first year:? \(([\d.]+) credits?\):?\s*/i,
      );
      if (lead) dropped = lead[1]!;
      const body = lead ? text.slice(lead[0].length) : text;
      const req: ProgramReq | null = advisory
        ? null
        : counted ? { kind: "pool", credits: 0.5, subject: counted[1]!, levels: [Number(counted[2])], description: text }
        : manual ? { kind: "text", text } : reparseClause(body);

      const subtotal = lead && !/year:? \([\d.]+ credits?/i.test(body) ? Number(lead[2]) : null;
      bulletCount = 0;
      const clause: ProgramClause = {
        index,
        text,
        req,
        credits: req && !manual ? creditsForClause(req, body) ?? subtotal : null,
        courses: req && !manual ? withCompletedCodes(courses, text) : courses,
        advisory,
      };
      if (currentText !== original) {
        const prefix = currentText.slice(0, currentText.length - text.length);
        printed.set(clause, original.startsWith(prefix) ? original.slice(prefix.length).trim() : original);
      }
      // The items A, B, C under "1.5 credits from one or more of the groups below:".
      if (block.list === "alpha" && courses.length) recordList(clause, reparseClause(text));
      ensureSection().clauses.push(clause);
      if (block.table) tableRows.set(clause, block.table);
    }
  }

  const clauses = sections.flatMap((section) => section.clauses);
  const opening = normalizeCreditUnits(wholeText);
  const variable = /^\(?\d+(?:\.\d+)?\s*(?:[-–—]|to|or)\s*\d+(?:\.\d+)? credits?\b/i.test(opening);
  // A year, elective group or parent degree can be the first credit figure.
  // Use only explicit program totals. Ranges depend on a student's choices.
  if (variable) {
    totalCredits = null;
  } else if (totalCredits === null) {
    const explicit = opening.match(
      /^(?:required courses\s*\(|specialist program:\s*\(|(?:students (?:must )?complete (?:a total of )?|a total of )|(?:requirements: )?the minor program requires |completion of the program requires |this focus requires (?:the )?completion of |completion of the focus in [^:]+? requires the following )(\d+(?:\.\d+)?) credits?\b/i,
    );
    const singleTarget = opening.match(/^(\d+(?:\.\d+)?) credits?(?: chosen from those listed below| in [A-Z]{3} are required, including\b|,?\s+including\b)/i);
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
      const titled = text.match(/^(?:[A-Za-z]+ )+(?:Major|Minor|Specialist) \(([\d.]+) credits including [^()]+\)$/i);
      if (titled && totalCredits === null && !variable) totalCredits = Number(titled[1]);
      if ((titled && totalCredits === Number(titled[1])) ||
        isSubtotal(text, clauses[i + 1]) ||
        /^sub-total = [\d.]+ credits?$/i.test(text) ||
        /^(?:required courses|elective courses|core biological physics courses|additional (?:courses|requirements) for the [^()]+ stream|specialist program:)\s*\([\d.]+ credits?[^()]*\)[:.]?$/i.test(text) ||
        /^(?:this focus requires (?:the )?completion of|completion of the program requires|completion of the focus in [^:]+? requires the following) [\d.]+ credits?\b/i.test(text) ||
        (i === 0 && (variable || /^(?:students must complete )?a total of [\d.]+ credits?\b/i.test(text)))
      ) markAsReference(clause);
    }
  }
  for (const [i, clause] of clauses.entries()) {
    if (clause.advisory) restoreYearAfterAdvice(clause);
    // A note repeating an earlier required choice does not require the
    // alternative as well. Keep a standalone note as a real requirement.
    if (clause.req?.kind === "chooseCredits" && /is required for the program, however if desired/i.test(clause.text) &&
        clauses.slice(0, i).some((earlier) => repeatsChoice(earlier.req, clause.courses, clause.credits))) {
      clause.req = { kind: "coverage", credits: clause.req.credits, courses: clause.courses, description: clause.text };
      clause.credits = null;
    }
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
  for (const [i, clause] of clauses.entries()) {
    const next = clauses[i + 1];
    if (!next || clause.courses.length) continue;
    // When the next line explains a requirement in words, its only
    // printed weight may be on the heading (e.g. two years of study).
    if (clause.advisory && !next.advisory && next.credits === null && /^two years of study/i.test(next.text)) {
      const amount = normalizeCreditUnits(clause.text).match(/\(([\d.]+) credits?\):$/i);
      if (amount) next.credits = Number(amount[1]);
    }
    if (clause.advisory) continue;
    const heading = clause.text.match(/\(([\d.]+) credits?\)[:*]?$/i);
    if (/^[\d.]+ credits in [A-Z]{3} are required, including /i.test(clause.text) &&
        next.index === "1" && clause.req?.kind === "text") clause.credits = null;
    // Some minors give only a department minimum and one required
    // course. Review the remaining credits manually, allowing cognates.
    const minor = clause.text.match(/^The Minor Program requires ([\d.]+) credits, of which [\d.]+ credits must be ([A-Z]{3}) courses\.$/);
    if (minor && !variable && next.courses.length === 1 && next.text === next.courses[0] + " is required." &&
        courseSubject(next.courses[0]!) === minor[2]) {
      const code = next.courses[0]!;
      const weight = courseCreditWeight(code);
      if (weight !== null) {
        clause.req = { kind: "text", text: clause.text };
        totalCredits ??= Number(minor[1]);
        clause.credits = Number(minor[1]) - weight;
        next.req = { kind: "course", code };
        next.credits = weight;
      }
    }
    if (heading && /^Choose from:/i.test(next.text)) {
      const list = next.courses.length ? next : clauses[i + 2];
      if (list?.courses.length && !/\b(?:must|except|excluding|minimum|maximum|approval)\b/i.test(list.text)) {
        clause.req = { kind: "chooseCredits", credits: Number(heading[1]), from: list.courses.map((code) => ({ kind: "course", code })) };
        clause.credits = clause.req.credits;
        markAsReference(list);
      }
    }
    const total = clause.text.match(/^students (?:must )?complete ([\d.]+) credits?(?:, including)?:$/i);
    if (total && !variable && next.index === "1" && (totalCredits === null || totalCredits === Number(total[1]))) {
      totalCredits = Number(total[1]);
      markAsReference(clause);
    }
  }
  resolveTables(clauses, tableRows);
  resolveReferences(clauses);
  for (const clause of clauses) resolveSubjectMinimum(clause);
  markPrintedLists(sections);
  for (const section of sections) resolveCategoryLists(section.clauses);
  linkCourseLists(clauses);
  for (const clause of clauses) {
    if (!clause.req) continue;
    // A permission-only aside can also name members of a nearby open pool.
    for (const choice of choicesIn(clause.req)) {
      for (const item of choice.from) {
        if (item.kind !== "text" || !/\bmay be considered\b.*\bapproval\b/i.test(item.text)) continue;
        for (const pool of openPools(choice)) excludeFromRule(pool, new Set(extractCourseCodes(item.text)));
      }
    }
  }
  // Older subject totals can share a paragraph with eligibility rules.
  // Keep those rules manual without awarding the whole program twice.
  const first = clauses[0];
  const subjectFce = first?.text.match(/^([\d.]+) [A-Z]{3} FCEs?, including /);
  if (first && subjectFce && !variable) {
    totalCredits = Number(subjectFce[1]);
    const req = first.advisory ? reparseClause(minimumWording(first.text)) : null;
    first.advisory = false;
    first.req = req?.kind === "chooseCredits" && req.minimums ? req : { kind: "text", text: first.text };
    first.credits = first.req.kind === "text" ? null : totalCredits;
  }
  for (const section of sections) resolveCaps(section.clauses);
  resolveCampusApproval(clauses);
  for (const clause of clauses) preserveCourseCount(clause);
  resolveSubjectEquivalents(clauses, totalCredits);
  resolveExclusions(clauses);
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
  for (const [clause, text] of printed) clause.text = text;
  restoreWordedAmounts(clauses);
  resolveDistribution(clauses);
  checkProgramMinimums(sections, dropped);
  resolveCognates(clauses, totalCredits);
  subjectRanges(clauses);
  totalCredits = recoverArchivedRules(clauses, totalCredits);
  restoreSubtotals(sections, totalCredits);
  resolveSpecialistAlternatives(sections, wholeText, totalCredits, {
    creditsForReq, extractCourseCodes, markAsReference, reparseClause,
  });
  // Some calendars repeat the numbered requirements in a suggested timetable.
  const sequence = clauses.findIndex((row) => /^Recommended Sequence of Courses:$/i.test(row.text));
  if (sequence >= 0) {
    const required = new Set(clauses.slice(0, sequence).flatMap((row) => row.index ? row.courses : []));
    for (const row of clauses.slice(sequence + 1)) {
      if (row.index) break;
      if (row.courses.length && row.courses.every((code) => required.has(code))) markAsReference(row);
    }
  }
  for (const section of sections) refineChoices(section.clauses, creditsForReq);
  resolveSpecialistRules(sections);
  if (variable) totalCredits ??= alternativeTotal(clauses, opening);
  resolveMajorAlternatives(clauses);
  resolveCombinedRules(clauses, totalCredits);
  resolveElectiveNotes(clauses);
  resolveAdditionalCredits(clauses, totalCredits);
  const confidence = scoreConfidence(sections);
  return {
    rawHtml,
    totalCredits,
    sections,
    confidence: variable && confidence === "full" ? "partial" : confidence,
  };
}

/** Older calendars spell out full-course equivalents. Some attach the whole
 * list to an enrolment paragraph. Keep the printed rows and their positions. */
function recoverArchivedRules(rows: ProgramClause[], total: number | null): number | null {
  if (!rows.length || rows.some((row) => !row.advisory)) return total;
  const [first, second, third, fourth, ...notes] = rows;
  const assign = (row: ProgramClause, credits: number | null, req: ProgramReq = { kind: "text", text: row.text }) => {
    row.advisory = false;
    row.credits = credits;
    row.req = req;
  };

  const pair = first!.text.match(/^Four FCEs, including at least one 300\+ series course\. All four must be ([A-Z]{3}) and\/or ([A-Z]{3}) courses\.$/);
  if (pair && !second) {
    assign(first!, 4, {
      kind: "chooseCredits", credits: 4,
      from: [{ kind: "pool", subjects: [pair[1]!, pair[2]!], campus: "1", credits: null, description: first!.text }],
      minimums: [{ level: 300, credits: 0.5 }],
    });
    return 4;
  }

  if (total && second && !third) {
    // Course codes cannot prove a literature designation or a placement exemption.
    const any = second.text.match(/^Any (\d+) [A-Z]{3} courses \(at least one full course equivalent must be /);
    if (Number(any?.[1]) === total || (second.courses.length > 1 &&
        /^This program has unlimited enrolment\b.*\beligible to enroll?\./i.test(second.text))) {
      assign(second, total);
    }
  }

  const intro = second?.text.match(/^One ([A-Z]{3}) FCE at the 100-level\.$/);
  const senior = third?.text.match(/^Two half-courses from the ([A-Z]{3}) 300\+ series\.$/);
  const other = fourth?.text.match(/^Four other ([A-Z]{3}) half-courses\.$/);
  const equivalent = notes[0]?.text.match(/\b([A-Z]{3}) courses will be counted as /);
  if (first!.text === "(Four full courses or their equivalent)" && intro && senior && other &&
      intro[1] === senior[1] && intro[1] === other[1] && equivalent) {
    const subjects = [intro[1]!, equivalent[1]!];
    const pool = (row: ProgramClause, credits: number, fields: Partial<PoolSpec>) =>
      assign(row, credits, { kind: "pool", credits, subjects, campus: "1", description: row.text, ...fields });
    pool(second!, 1, { levels: [100] });
    pool(third!, 1, { minLevel: 300, halfCoursesOnly: true });
    pool(fourth!, 2, { halfCoursesOnly: true });
    for (const row of notes) {
      if (/\b(?:no cross-listed courses|will not count towards)\b/i.test(row.text)) assign(row, null);
    }
    return 4;
  }
  return total;
}

/** A printed year subtotal can price its sole course list even when options
 * have different weights. Never give that amount to every row in a section. */
function restoreSubtotals(sections: ProgramReqSection[], total: number | null): void {
  // Subject codes alone do not establish the language of instruction or approval.
  for (const clause of sections.flatMap((section) => section.clauses)) {
    const language = clause.text.match(/^(\d+(?:\.\d+)?) [A-Z]{3} or [A-Z]{3} credits? taught in \w+\./);
    if (language && !clause.advisory && Number(language[1]) === total) {
      clause.req = { kind: "text", text: clause.text };
      clause.credits = total;
    }
  }
  for (const section of sections) {
    if (!section.credits || (total && section.credits > total)) continue;
    const [row, other] = section.clauses.filter((clause) => !clause.advisory);
    if (row && !other && row.credits === null && row.req?.kind === "allOf" && hasWorth(row.req)) {
      row.credits = section.credits;
    }
  }
}

function repeatsChoice(req: ProgramReq | null, codes: string[], credits: number | null): boolean {
  if (req?.kind === "allOf") return req.items.some((item) => repeatsChoice(item, codes, credits));
  if (req?.kind !== "chooseCredits" || req.credits !== credits || !codes.length) return false;
  const options = req.from.filter((item) => item.kind !== "text");
  return options.length === codes.length && options.every((item) => item.kind === "course" && codes.includes(item.code));
}

function markAsReference(clause: ProgramClause): void {
  clause.advisory = true;
  clause.credits = null;
  clause.req = null;
}

/** A page break can leave a required year at the end of an advice
 * paragraph. Never take courses from the recommendation. */
function restoreYearAfterAdvice(clause: ProgramClause): void {
  if (!/^(?:Consult |We recommend )/i.test(clause.text)) return;
  const year = normalizeCreditUnits(clause.text).match(/\. (?:first|second|third|fourth) year \(([\d.]+) credits?\): (.+)$/i);
  if (!year || !COURSE_CODE_IN_TEXT.test(year[2]!)) return;
  const body = year[2]!;
  const req = reparseClause(body);
  clause.advisory = false;
  clause.credits = Number(year[1]);
  clause.req = req && /^[\s,;/().]*$/.test(body.replace(COURSE_CODE_GLOBAL, "")) &&
    isSettled(req, body) && creditsForReq(req) === clause.credits ? req : { kind: "text", text: body };
}

/** An archived bullet can be glued to the end of an advice paragraph.
 * Only restore a bare course sequence that accounts for the missing credits
 * in the subtotal. The next choice retains its own level requirement. */
function restoreCoreBeforeSubtotal(rows: ProgramClause[], i: number, total: number | null): void {
  const advice = rows[i - 1];
  const subtotal = rows[i]!;
  const next = rows[i + 1];
  if (!advice?.advisory || !next || !total) return;
  const suffix = advice.text.match(/^Consult .+? for advice .+?\. (.+)$/)?.[1];
  if (!suffix || !COURSE_CODE_IN_TEXT.test(suffix) || !/^[\s,;/()]*$/.test(suffix.replace(COURSE_CODE_GLOBAL, ""))) return;
  const amounts = normalizeCreditUnits(subtotal.text).match(/^\(Total of above requirements: ([\d.]+) credits?\. If you take fewer than \1 credits?, you must take more than ([\d.]+) credits? from the next list, so that the total is ([\d.]+) credits?\.\)$/);
  const list = normalizeCreditUnits(next.text).match(/^([\d.]+ credits?) from the following list, (of which at least [^:]+): ([A-Z]{3}): any ([1-4]00(?:-\/[1-4]00)*-level)$/);
  if (!amounts || !list || Number(amounts[3]) !== total || Number(amounts[1]) + Number(amounts[2]) !== total) return;
  const electives = reparseClause(list[1] + " from " + list[3] + " courses at the " + list[4] + ", " + list[2]);
  if (electives?.kind !== "chooseCredits" || !electives.minimums || electives.credits !== Number(amounts[2])) return;
  const core = rows.slice(0, i - 1).filter((row) => !row.advisory);
  const req = reparseClause(suffix);
  const credits = req && creditsForReq(req);
  if (!req || !credits || !isSettled(req, suffix) || core.some((row) => !row.credits) ||
      core.reduce((sum, row) => sum + row.credits!, credits) !== Number(amounts[1])) return;
  Object.assign(advice, { advisory: false, req, credits });
  markAsReference(subtotal);
  next.credits = electives.credits;
  next.req = electives;
}

function resolveAdditionalCredits(rows: ProgramClause[], total: number | null): void {
  for (const [i, row] of rows.entries()) {
    if (row.text.startsWith("(Total of above requirements:")) restoreCoreBeforeSubtotal(rows, i, total);
    if (row.req?.kind !== "pool" || !row.req.subject) continue;
    const range = row.text.match(/^Additional ([\d.]+) to ([\d.]+) credits? from .+ to a total of ([\d.]+) credits? counting for the program\.$/);
    if (!range || Number(range[1]) !== row.credits || Number(range[3]) !== total) continue;
    row.req.maxCredits = Number(range[2]);
    const note = rows[i + 1];
    const ceiling = note?.text.match(/limited to at most ([\d.]+) credits? from ([A-Z]{3}(?:\/[A-Z]{3})*) courses at the 300-\/400-level/);
    if (note?.advisory && ceiling) {
      note.advisory = false;
      note.req = {
        kind: "coverage", credits: Number(ceiling[1]), subjects: ceiling[2]!.split("/"),
        levels: [300, 400], maximum: true, description: ceiling[0],
      };
    }
  }
}

/** A named equivalent joins the program's subject total, with the same
 * level requirements and exclusions. It cannot replace a specific core. */
function resolveSubjectEquivalents(clauses: ProgramClause[], total: number | null): void {
  const first = clauses[0];
  if (!first || !total || first.credits !== total) return;
  const choice = asCreditChoice(first.req);
  const pool = choice?.from[0];
  if (!choice || choice.from.length !== 1 || pool?.kind !== "pool" || !pool.subject ||
      pool.levels || pool.minLevel || pool.campus || pool.between) return;
  for (const note of clauses) {
    if (!note.advisory || !note.courses.length) continue;
    const equivalent = note.text.match(/^(?:Notes?: )?For the purpose of program completion, (\S+) counts as an? (\w+) course\.(?: |$)/i);
    if (!equivalent || !note.courses.includes(equivalent[1]!)) continue;
    const subject = equivalent[2] === "English" ? "ENG" : equivalent[2];
    if (subject !== pool.subject || courseSubject(equivalent[1]!) === subject) continue;
    choice.from.push({ kind: "course", code: equivalent[1]! });
    first.req = choice;
  }
}

/** "Any 6 courses (3.0 credits)" asks for six separate choices. "Half courses
 * or the equivalent" and uncounted credit amounts still go by weight alone. */
function preserveCourseCount(clause: ProgramClause): void {
  const count = clause.text.match(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten) courses \(([\d.]+) credits?\) from\b/i);
  if (!count || !clause.req) return;
  const number = Number(count[1]) || NUMBER_WORDS.indexOf(count[1]!.toLowerCase()) + 1;
  const amount = Number(count[2]);
  const choices = choicesIn(clause.req).filter((choice) => choice.credits === amount);
  if (choices.length !== 1 || amount !== number / 2) return;
  const choice = choices[0]!;
  if (!choice.from.every((item) => item.kind === "course" || item.kind === "text" || item.kind === "oneOf" &&
      item.items.every((option) => option.kind === "course"))) return;
  if (reqCodes(choice).some((code) => courseCreditWeight(code) !== 0.5)) choice.minCourses = number;
}

const CODE_LIST_SOURCE = `${COURSE_CODE_SOURCE}(?:\\s*(?:,(?:\\s*(?:and|or)\\b)?|/|\\band\\b|\\bor\\b)\\s*${COURSE_CODE_SOURCE})*`;
const resolveSpecialistRules = createSpecialistRules(CODE_LIST_SOURCE, extractCourseCodes, excludeFromRule);
const PROGRAM_FIRST_YEAR_CAP_RE =
  /\b(?:no more than|only) ([\d.]+) (?:credits?|FCEs?) (?:at (?:the )?100[- ]level|(?:of |(?=[^.]+\.?$))100[- ]level courses) (?:may|can) (?:be used to fulfill? (?:the )?program requirements|count toward the program['’]s completion)(?=[.)]|$)/i;
const PROGRAM_COURSE_CAP_RE = new RegExp(
  "(?:^|(?<=\\. ))No more than (?:more than )?(\\d+(?:\\.\\d+)?) (?:credits?|FCEs?) from " +
  `(${CODE_LIST_SOURCE}) may be used to fulfill? (?:the )?program requirements\\.?$`, "i",
);
const MAX_CREDITS_RE =
  /\b(?:up to|(?:no|not) more than|at most|(?:a )?maximum(?: of)?|only) (?:(?:one|an?) )?(\d+(?:\.\d+)?) (?:(?:(?:100-series )?[A-Z]{3} |cognate |transfer )?credits?|[A-Z]{3} course at the 100 level)\b/i;
const OPTIONAL_LIST_RE = new RegExp(
  "^(?:from|(?:may|can) be (?:substituted|taken) from|of this requirement can (?:also be completed from|be satisfied by taking one of))" +
    `(?: the following(?: [a-z-]+){0,4})?\\s*:?\\s*(${CODE_LIST_SOURCE})\\s*\\.?$`, "i",
);

/** A ceiling on a list of courses, including optional substitutions. Only add
 * options to a simple credit choice, never to a bundle of required courses. */
function withLimit(req: ProgramReq | null, credits: number, courses: string[]): ProgramReq | null {
  const choice = asCreditChoice(req);
  if (!choice || choice.limit || !courses.length || credits > choice.credits) return null;
  const extra = courses.filter((code) => !requirementAccepts(choice, code));
  return {
    ...choice,
    from: [...choice.from, ...extra.map((code): ProgramReq => ({ kind: "course", code }))],
    limit: { credits, courses },
  };
}

/** A subject total can be preceded by a label or followed by a note. Do
 * not replace any other mandatory part with the elective choice. */
function electiveChoice(row: ProgramClause) {
  const req = row.req;
  if (req?.kind === "allOf" && req.items.length === 2 && req.items[0]?.kind === "text" &&
      row.text.startsWith(req.items[0].text + ":")) return asCreditChoice(req.items[1]!);
  return asCreditChoice(req);
}

function addApprovedCourses(row: ProgramClause, credits: number, codes: string[], inline: boolean): void {
  const choice = inline && row.req?.kind === "allOf" ? asCreditChoice(row.req.items[0]!) : electiveChoice(row);
  if (!choice || choice.from.length !== 1 || choice.from[0]?.kind !== "pool" || choice.credits !== row.credits) return;
  const limited = withLimit(choice, credits, codes);
  if (limited) row.req = limited;
}

/** Keep approved substitutions inside the subject amount, with its existing
 * level minima. Stop at the end of the list, before requests for approval. */
function resolveElectiveNotes(clauses: ProgramClause[]): void {
  for (const [i, row] of clauses.entries()) {
    const previous = clauses[i - 1];
    const approved = row.text.match(/\bUp to ([\d.]+) credits? may be from other departments\. Approved courses include ([^.]+)/);
    if (approved && /^[\s,;/]*$/.test(approved[2]!.replace(COURSE_CODE_GLOBAL, ""))) {
      const target = approved.index ? row : previous;
      if (target && /^[\d.]+ credits? in /.test(target.text)) {
        addApprovedCourses(target, Number(approved[1]), extractCourseCodes(approved[2]!), !!approved.index);
      }
    }
    const equivalent = row.text.match(/^(?:Courses in other departments: )?Students may take up to (?:a )?([\d.]+) credits? from the Equivalent Courses list below\.?$/);
    const list = clauses[i + 2];
    if (equivalent && previous && clauses[i + 1]?.text === "Equivalent Courses" && list?.advisory &&
        /^[\s,;/*]*$/.test(list.text.replace(COURSE_CODE_GLOBAL, ""))) {
      addApprovedCourses(previous, Number(equivalent[1]), list.courses, false);
    }
    // The older calendars print the reduced weight in the choice itself.
    const weight = row.text.match(/ \[note that ([A-Z]{3}\d{3}Y\d) will be counted as (?:a )?([\d.]+) (?:credit|FCE) towards this requirement\.?\]\.?$/i);
    if (weight) {
      const choice = reparseClause(row.text.slice(0, weight.index));
      if (choice && requirementAccepts(choice, weight[1]!)) {
        row.req = withLimit(choice, Number(weight[2]), [weight[1]!]) ?? row.req;
      }
    }
    if (!row.advisory || !previous) continue;
    const cap = row.text.match(/^(?:Notes?: )?Only ([\d.]+) credits? of ([A-Z]{3}\d{3}Y\d(?:\s*\/\s*[A-Z]{3}\d{3}Y\d)*) may count toward the Minor program\b/);
    const named = row.text.match(/(?:^|\. )([A-Z]{3}\d{3}[HY]\d(?:\s*,\s*[A-Z]{3}\d{3}[HY]\d)*) may count toward the ["“]([^"”]+)["”] requirement\./);
    if (!cap && !named) continue;
    const choice = electiveChoice(previous);
    if (!choice || !choice.from.some((option) => option.kind === "pool")) continue;
    if (named && previous.text.startsWith(named[2] + ":")) {
      choice.from.push(...listedCredits(choice.credits, extractCourseCodes(named[1]!)).from);
      previous.req = choice;
    }
    if (cap) {
      // An enrolment exception to the normal limit needs manual confirmation.
      const codes = extractCourseCodes(cap[2]!);
      if (!codes.every((code) => requirementAccepts(choice, code))) continue;
      const limited = withLimit(choice, Number(cap[1]), codes);
      if (limited?.kind !== "chooseCredits") continue;
      const exception = row.text.match(/ except for .+? toward the Minor program\./);
      if (exception) limited.from.push({ kind: "text", text: cap[0] + exception[0] });
      previous.req = limited;
    }
  }
}

/** A separate approval note reserves part of the choice for an optional
 * substitution. The ordinary route still earns the whole amount locally. */
function resolveCampusApproval(clauses: ProgramClause[]): void {
  for (const [i, note] of clauses.entries()) {
    const match = note.text.match(/^A maximum of ([\d.]+) credits? may be taken from (\w+) courses at St\. George and departmental approval is required\./i);
    if (!match) continue;
    const subject = match[2]!.slice(0, 3).toUpperCase();
    const choice = clauses.slice(0, i).reverse().find((row) => row.req?.kind === "chooseCredits" &&
      row.req.from.some((item) => item.kind === "pool" && item.subject === subject));
    const req = choice?.req;
    const most = Number(match[1]);
    const local = req?.kind === "chooseCredits" && req.from.find((item) => item.kind === "pool" && item.subject === subject);
    note.advisory = false;
    note.credits = null;
    note.req = { kind: "text", text: note.text };
    const campus = choice?.courses[0]?.slice(-1);
    if (!choice || req?.kind !== "chooseCredits" || !local || local.kind !== "pool" || req.minimums || req.credits <= most ||
        (campus !== "3" && campus !== "5") || !choice.courses.every((code) => code.endsWith(campus))) continue;
    for (const row of clauses) {
      if (!row.req) continue;
      for (const pool of openPools(row.req)) {
        if (pool.subject === subject) pool.campus = campus;
      }
    }
    // Preserve the existing named-course ceiling on both routes. The note
    // needs confirmation only if the selected courses include a substitution.
    const visit = { ...local, campus: "1" as const, credits: most, description: match[0] };
    choice.req = combine("oneOf", [
      req, combine("allOf", [{ ...req, credits: round2(req.credits - most) }, visit]),
    ]);
    note.req = combine("oneOf", [
      { ...visit, kind: "coverage", maximum: true, credits: 0, description: "No St. George substitution" },
      note.req,
    ]);
  }
}

/** After the minimum from each group, electives can come from either group
 * or, up to the stated limit, from cognates or approved substitutes. */
function resolveCognates(clauses: ProgramClause[], total: number | null): void {
  const summary = clauses[0];
  if (!total || !summary?.advisory || !/see list of Cognate Courses/i.test(summary.text)) return;
  const cognates = clauses.find((row) => /^Up to [\d.]+ (?:credits?|FCEs?) from Cognate Courses:/i.test(row.text));
  const cap = cognates && normalizeCreditUnits(cognates.text).match(MAX_CREDITS_RE);
  if (!cognates?.courses.length || !cap) return;
  const required = clauses.filter((row) => !row.advisory);
  const groups = required.filter((row) => /^at least [\d.]+ (?:credits?|FCEs?) from group \w/i.test(row.text));
  if (groups.length < 2 || required.some((row) => !row.credits)) return;
  const most = Number(cap[1]);
  const rest = round2(total - most - required.reduce((sum, row) => sum + row.credits!, 0));
  if (rest < 0) return;
  const course = (code: string): ProgramReq => ({ kind: "course", code });
  const options = groups.flatMap((row) => {
    // A following sentence can allow a particular course only with a grade.
    const [list, condition] = row.text.split(/\. (?=Students who achieve at least )/);
    const codes = row.courses.filter((code) => list!.includes(code));
    if (condition && row.req?.kind === "chooseCredits") {
      row.req.from = [...codes.map(course), { kind: "text", text: condition }];
    }
    return codes;
  });
  if (!options.length) return;
  const electives = listedCredits(most, [...options, ...cognates.courses]);
  if (rest) {
    // A year course cannot be split across a half-credit slot and the
    // cognate slot. In that case take one choice with a shared ceiling.
    if (options.some((code) => (courseCreditWeight(code) ?? 0) > rest)) {
      electives.credits += rest;
      electives.limit = { credits: most, courses: cognates.courses };
      // Even a confirmed substitution must leave enough ordinary group credit.
      const credits = rest + groups.reduce((sum, row) => sum + row.credits!, 0);
      summary.req = { kind: "coverage", credits, courses: options, description: summary.text };
    } else {
      summary.req = listedCredits(rest, options);
      summary.credits = rest;
    }
    summary.advisory = false;
  }
  const approval = cognates.text.match(/or another .+ approved by .+$/i);
  if (approval) electives.from.push({ kind: "text", text: approval[0] });
  cognates.req = electives;
  cognates.credits = electives.credits;
  cognates.advisory = false;
}

/** A total followed by "at least ... from list 1" and "up to ... from list 2".
 * All of the total may come from the first list. */
function distributeChoice(total: ProgramClause, first: ProgramClause, last: ProgramClause, most: number): void {
  const heading = normalizeCreditUnits(total.text).match(
    new RegExp(`^(?:(${COURSE_CODE_SOURCE})\\s*,? plus |[a-z ()-]+: )?([\\d.]+) credits? from [a-z ]*lists 1 and 2, distributed as follows:$`, "i"),
  );
  const least = normalizeCreditUnits(first.text).match(/^at least ([\d.]+) credits? must be taken from list 1:/i);
  if (!heading || !least || !first.courses.length || !last.courses.length ||
      /\b(?:permission|approval|must also|unless|if|minimum grade)\b/i.test(first.text + " " + last.text) ||
      !/may be taken from list 2:/i.test(last.text)) return;
  const amount = Number(heading[2]);
  const courses = last.courses.filter((code) => !first.courses.includes(code));
  const choice = withLimit({
    kind: "chooseCredits", credits: amount, from: first.courses.map((code) => ({ kind: "course", code })),
  }, Math.min(most, amount - Number(least[1])), courses);
  if (!choice || amount < Number(least[1])) return;
  total.req = heading[1] ? combine("allOf", [{ kind: "course", code: heading[1] }, choice]) : choice;
  total.courses = [...new Set([...total.courses, ...first.courses, ...last.courses])];
  total.credits = creditsForReq(total.req);
  total.advisory = false;
  markAsReference(first);
}

/** Apply caps after named lists have been linked. A cap on its own asks for
 * nothing. In a mixed rule, never let the cap become a second credit target. */
function resolveCaps(clauses: ProgramClause[]): void {
  for (const [i, clause] of clauses.entries()) {
    const text = normalizeCreditUnits(clause.text).replace(
      /^Only ([\d.]+) (100-(?:level|series) [A-Z]{3}) FCEs? may be counted\b/i, "Only $1 credits from $2 courses may be counted",
    );
    if (/^[\d.]+ credits? may be courses on [a-z ]+ offered by other departments\.?$/i.test(text)) {
      markAsReference(clause);
      continue;
    }
    const cap = text.match(MAX_CREDITS_RE);
    if (!cap) continue;
    const most = Number(cap[1]);
    const prefix = text.slice(0, cap.index).trim();
    const tail = text.slice(cap.index! + cap[0].length).trim();
    // Course codes alone cannot verify transfer status or CR/NCR grading.
    // Keep these conditions outside the list of options.
    if (clause.req?.kind === "chooseCredits" && /\btransfer credits?$/i.test(cap[0])) {
      const parts = text.match(/^(.+?)\s+(Courses taken in Summer Abroad programs .+)$/i);
      const main = parts && reparseClause(parts[1]!);
      if (main?.kind === "chooseCredits") {
        clause.req = combine("allOf", [main, { kind: "text", text: parts![2]! }]);
        continue;
      }
    }
    const previous = clauses[i - 1];
    const earlier = clauses[i - 2];
    const list = tail.match(OPTIONAL_LIST_RE);
    const courses = list ? extractCourseCodes(list[1]!) : [];
    // A ceiling on first-year courses is a floor on later years when one
    // subject pool accounts for the whole requirement.
    const lower = tail.match(/^from 100-(?:level|series) ([A-Z]{3}) courses may be counted\b/);
    if (!prefix && lower && previous?.req?.kind === "chooseCredits") {
      const { from, credits } = previous.req;
      if (from.length === 1 && from[0]?.kind === "pool" && from[0].subject === lower[1] && credits > most) {
        previous.req.minimums = [...(previous.req.minimums ?? []), { level: 200, credits: round2(credits - most) }];
        // Keep an existing manual eligibility check beside the restored FCE pool.
        if (!clause.advisory && /\bFCEs?\b/i.test(clause.text) && /CR\/NCR/i.test(tail)) {
          clause.req = { kind: "text", text: clause.text };
          clause.credits = null;
          continue;
        }
      }
    }
    if (/^(?:-?|[a-z /-]+:|courses in other departments: students may take|students can count|students may take)$/i.test(prefix)) {
      if (!clause.advisory && /\b(?:need to take|at least|must (?:choose|take|complete|include|consult))\b/i.test(tail)) {
        clause.req = { kind: "text", text: clause.text };
        clause.credits = null;
        continue;
      }
      if (previous && /^[\d.]+ credits? including:$/i.test(previous.text)) {
        const choice = parsePickedOptions(`${previous.text} ${text}`);
        if (choice?.kind === "chooseCredits" && choice.limit) {
          previous.req = choice;
          previous.courses = clause.courses;
          previous.credits = choice.credits;
          previous.advisory = false;
        }
      } else if (previous && earlier && /^notes?:$/i.test(previous.text) && /^may be taken from:/i.test(tail)) {
        const choice = withLimit(earlier.req, most, courses);
        if (choice) {
          earlier.req = choice;
          earlier.courses = [...new Set([...earlier.courses, ...courses])];
        }
      } else if (previous && earlier && !clause.advisory) {
        distributeChoice(earlier, previous, clause, most);
      }
      markAsReference(clause);
      continue;
    }
    if (!clause.req || clause.advisory || clause.req.kind === "text" ||
        choicesIn(clause.req).some((choice) => choice.limit)) continue;
    // A parenthesis about a single alternative caps that course alone.
    if (/\(or (?:one of )?/i.test(prefix) || /\b(?:students? may (?:use|substitute)|please note that you can enroll in)$/i.test(prefix)) continue;
    if (/\bprogram restrictions\b.*\bmay count$/i.test(prefix)) {
      markAsReference(clause);
      continue;
    }
    // The two numbered lists live in the same row. The program already
    // prevents reuse of a course taken as a mandatory course.
    const pair = text.match(/^([\d.]+) credits? to be selected from lists 1 and 2 \(students can only use at a maximum [\d.]+ credits? from list \(2\), [^()]*\): \(1\) (.+?),? and \(2\) (.+)$/i);
    if (pair) {
      const ordinary = pair[2]!.replace(/\(whichever course that was not taken as a mandatory course\)/i, "");
      const limited = pair[3]!;
      const labels = (ordinary + limited).replace(COURSE_CODE_GLOBAL, "");
      if (/^[\s,/.;]*$/.test(labels)) {
        const main = reparseClause(`${pair[1]} credits from ${ordinary}`);
        const choice = withLimit(main, most, extractCourseCodes(limited));
        if (choice) {
          clause.req = choice;
          clause.credits = Number(pair[1]);
          continue;
        }
      }
    }
    const rule = prefix.replace(/[,;. ]*(?:of which|with|and|but)?$/i, "").trim();
    const amount = rule.match(/(?:^|\b)(\d+(?:\.\d+)?) (?:additional )?(?:[A-Z]{3} )?credits?\b/i);
    if (!amount) {
      // Permission is needed only to replace a course, not to take the
      // ordinary set of required courses.
      const direct = rule.match(/^(.+?) \(with permission and the appropriate prerequisites$/i);
      const main = direct && reparseClause(direct[1]!);
      if (main && isSettled(main, direct![1]!)) {
        clause.req = combine("oneOf", [main, { kind: "text", text: text.slice(direct![1]!.length).trim() }]);
        clause.credits = creditsForReq(main);
      }
      continue;
    }
    if (list) {
      const main = reparseClause(rule.replace(/^(?:\d(?:st|nd|rd|th) )?[^:\d]+:\s*/, ""));
      const choice = withLimit(main, most, courses);
      if (choice) {
        clause.req = choice;
        clause.credits = creditsForReq(choice);
        continue;
      }
    }
    // The cross-year group cap and the placement need review, but the
    // explicitly listed alternatives do not draw on either allowance.
    const group = rule.match(/^((?:Any \d+ courses \([\d.]+ credits?\) from )[^.]+), and \d00-level courses in (Group \w)\. The total number of half courses from \2\b/i);
    if (group) {
      const listed = reparseClause(group[1]!);
      if (listed?.kind === "chooseCredits" && isSettled(listed, group[1]!)) {
        listed.from.push({ kind: "text", text: text.slice(group[1]!.length + 2) });
        clause.req = listed;
        clause.credits = listed.credits;
        continue;
      }
    }
    // The ordinary list is sufficient without an optional placement. Approval
    // can only be confirmed by a student who uses that alternative.
    if (/based on suitability of (?:placement|research topic)/i.test(tail)) {
      const ordinary = rule.replace(/^[^:\d]+:\s*/, "");
      const main = isSettled(clause.req, text) ? clause.req : reparseClause(ordinary);
      if (main && isSettled(main, ordinary)) {
        clause.req = combine("oneOf", [main, { kind: "text", text: text.slice(cap.index) }]);
        clause.credits = creditsForReq(main) ?? clause.credits;
        continue;
      }
    }
    // A cap that needs information outside the list (e.g. course category,
    // placement approval, or limits on cognates) stays visible for review.
    if (REMAINDER_RE.test(text) || /\brecommended\s*[,;]$/i.test(prefix)) continue;
    if (/\b(?:of which|with|and|but|including|credits?|may be used to fulfill|students can count|students can only use at)$|[.;,(]$/i.test(prefix)) {
      clause.req = { kind: "text", text: clause.text };
      if (/\beach subgroup|\b(?:to|for) a total of\b/i.test(text)) clause.credits = null;
      else if (!COURSE_CODE_IN_TEXT.test(rule.slice(0, amount.index)) &&
          !/\bcredits?\b/i.test(rule.slice(amount.index! + amount[0].length))) {
        clause.credits = Number(amount[1]);
      }
    }
  }
}

const BANNED_LIST_RE = new RegExp(
  `(\\b${CODE_LIST_SOURCE})(?:\\s*,\\s*and courses with a CR/NCR final (?:mark|grade))?\\s+` +
    "(?:excluded\\b|(?:(?:cannot|may not|will not) be|(?:is|are) not) (?:counted|used|accepted|acceptable)\\b(?! together| in lieu)[^.()]*)",
  "gi",
);
const PROGRAM_BAN_RE = new RegExp(
  `(?:\\bwe do not accept |\\bare not permitted to take |\\bdo not count towards? any [a-z]+ programs?: |taught in English [–—] )(${CODE_LIST_SOURCE})` +
    "(?=\\s*(?:,? (?:or |and )?any CR/NCR|,? for instance [–—] are not included|\\.?$))",
  "gi",
);
const EXCLUSION_LEAD_RE = /\b(?:except(?:ing)?|excluding|excludes|other than|but (?:not|cannot be)|with the exception of)\b/gi;

/** A closing exception can qualify several pools, including an earlier subject
 * ("ESS courses or ... JEG courses (excluding ESS103H1, ...)"). Apply it after
 * resolving lists so a second pool cannot reintroduce the excluded courses. */
function resolveExclusions(clauses: ProgramClause[]): void {
  const program = new Set<string>();
  const local = new Map<ProgramClause, Set<string>>();
  for (const [i, clause] of clauses.entries()) {
    if (!clause.courses.length || !/except|exclud|other than|but not|cannot|\bnot\b/i.test(clause.text)) continue;
    const text = normalizeCourseCodes(clause.text);
    const banned = new Set<string>();
    for (const lead of text.matchAll(EXCLUSION_LEAD_RE)) {
      const exception = matchExclusions(text.slice(lead.index));
      if (!exception || /^\s*(?:substitutions|with the Specialist)\b/i.test(text.slice(lead.index + exception.len))) continue;
      for (const code of exception.codes) banned.add(code);
    }
    for (const match of text.matchAll(BANNED_LIST_RE)) {
      const codes = match[1]!.match(COURSE_CODE_GLOBAL) ?? [];
      for (const code of codes) {
        banned.add(code);
        if (/\b(?:program|certificate|for the major)\b/i.test(match[0])) program.add(code);
      }
      // "(A and B are strongly recommended. C may not be used for this requirement.)"
      const before = text.slice(0, match.index).trim();
      if ((!before || RECOMMENDED_RE.test(before)) && /^[.)\s]*$/.test(text.slice(match.index + match[0].length))) {
        markAsReference(clause);
        const previous = clauses[i - 1];
        if (previous && /this requirement/i.test(match[0])) {
          local.set(previous, new Set([...(local.get(previous) ?? []), ...codes]));
        }
        if (/CR\/NCR final (?:mark|grade)/i.test(match[0])) {
          // The transcript supplied to the planner carries no grading mode.
          clause.advisory = false;
          clause.req = { kind: "text", text: clause.text };
        }
      }
    }
    for (const match of text.matchAll(PROGRAM_BAN_RE)) {
      for (const code of match[1]!.match(COURSE_CODE_GLOBAL) ?? []) program.add(code);
    }
    if (clause.courses.length === 1 && /\bit cannot be counted towards? a [a-z]+ program\b/i.test(text)) {
      program.add(clause.courses[0]!);
    }
    if (banned.size) local.set(clause, banned);
  }
  // A mixed first-year row may include several years of compulsory courses.
  // Reserve them before a shorter "additional" elective can take them.
  const first = clauses[0];
  const required = first?.req && /^\([\d.]+ credits?[^()]*\) first year\b/i.test(first.text)
    ? mandatoryCourses(first.req) : [];
  for (const clause of clauses) {
    if (!clause.req) continue;
    const core = /^additional [\d.]+ credits? from\b/i.test(clause.text) ? required : [];
    if (!program.size && !local.has(clause) && !core.length) continue;
    const codes = new Set([...program, ...core, ...(local.get(clause) ?? [])]);
    if (clause.req.kind === "course" && codes.has(clause.req.code)) {
      clause.req = { kind: "text", text: clause.text };
    } else excludeFromRule(clause.req, codes);
  }
}

function excludeFromRule(req: ProgramReq, codes: Set<string>): void {
  if (req.kind === "pool") {
    const extra = [...codes].filter((code) => poolAccepts(req, code));
    if (extra.length) req.excludes = [...(req.excludes ?? []), ...extra];
  } else if (req.kind === "chooseCredits" || req.kind === "oneOf" || req.kind === "allOf") {
    const items = req.kind === "chooseCredits" ? req.from : req.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === "course" && codes.has(item.code)) {
        // A contradictory compulsory list needs review, never an empty AND.
        if (req.kind === "allOf" || items.length === 1) items[i] = { kind: "text", text: `${item.code} excluded` };
        else items.splice(i, 1);
      } else excludeFromRule(item, codes);
    }
  }
}

/** What a list printed for other rules offers. */
interface CourseList {
  codes: string[];
  pools: Extract<ProgramReq, { kind: "pool" }>[];
}
const courseLists = new WeakMap<ProgramClause, CourseList>();

/** Keeps the courses of a printed list for the rules that point at it.
 * Conditional substitutions are not unrestricted options. */
function recordList(clause: ProgramClause, req: ProgramReq | null): void {
  const text = normalizeCreditUnits(clause.text);
  if (/\b(?:permission|approval|excluding|except|only if)\b/i.test(text) || STATES_AMOUNT_RE.test(text)) return;
  // An explanatory footnote can name a course from a different requirement.
  const end = text.search(new RegExp(`\\s+\\*+\\s*${COURSE_CODE_SOURCE} is designed to meet\\b`));
  const codes = end < 0 ? clause.courses : clause.courses.filter((code) => text.slice(0, end).includes(code));
  courseLists.set(clause, { codes, pools: req ? openPools(req) : [] });
}

function markAsList(clause: ProgramClause): void {
  recordList(clause, clause.req);
  markAsReference(clause);
}

function openPools(req: ProgramReq): CourseList["pools"] {
  if (req.kind === "pool") return isPoolConstrained(req) ? [req] : [];
  const parts = req.kind === "chooseCredits" ? req.from : "items" in req ? req.items : [];
  return parts.flatMap(openPools);
}

/** "Group C: Environmental Policy (no more than 0.5 credit from Group C)". */
const OWN_CAP_RE = /\(no more than [\d.]+ credits? from Group [A-Z]\)/i;

/** "2 credits from one group and 1 from the other" allows either order.
 * The first heading can be part of the rule or on the next line. */
function linkPairedGroups(clauses: ProgramClause[], i: number): void {
  const rule = clauses[i]!;
  const amounts = rule.text.match(/\(([\d.]+) credits?\):? Students are required to take ([\d.]+) credits? from one group and ([\d.]+) credits? from the other group: ?/i);
  if (!amounts || Number(amounts[1]) !== Number(amounts[2]) + Number(amounts[3])) return;
  const start = rule.courses.length ? i : i + 1;
  const first = clauses[start];
  const second = clauses[start + 1];
  if (!first || !second || second.index !== null || (first !== rule && first.index !== null)) return;
  const heading = first.text.split(amounts[0]).at(-1)!;
  if (![heading, second.text].every((text) => /^[A-Za-z-]+ Grouping\b/.test(text) &&
      !/\b(?:permission|approval|excluding|except|only if|must|credits?)\b/i.test(text))) return;
  if (!first.courses.length || !second.courses.length || first.courses.some((code) => second.courses.includes(code))) return;
  const pick = (group: ProgramClause, amount: string): ProgramReq => ({
    kind: "chooseCredits", credits: Number(amount), from: group.courses.map((code) => ({ kind: "course", code })),
  });
  rule.req = combine("oneOf", [[first, second], [second, first]].map(([a, b]) =>
    combine("allOf", [pick(a!, amounts[2]!), pick(b!, amounts[3]!)])));
  rule.credits = Number(amounts[1]);
  rule.courses = [...first.courses, ...second.courses];
  if (first !== rule) markAsList(first);
  markAsList(second);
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
        return flattenOptions(new ReqParser(options).parseSequence(true));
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
    // Archives sometimes end one list with the next cluster's heading.
    const cluster = heading.text.match(/(?:^|[HY]\d )Group \d \((Cluster [A-Z])\)$/);
    const next = clauses[i + 1];
    if (cluster && next && !next.index && LIST_RE.test(next.text) && !STATES_AMOUNT_RE.test(next.text) &&
        !/\b(?:must|approval|permission|except|excluding)\b/i.test(next.text)) {
      lists.set(cluster[1]!.toLowerCase(), new Set(next.courses));
      markAsList(next);
    }
    linkPairedGroups(clauses, i);
    // Optional concentrations describe what a combination of earlier
    // electives earns. The next numbered requirement ends that appendix.
    if (/students can obtain the following concentrations\b/i.test(heading.text)) {
      for (const option of clauses.slice(i + 1)) {
        if (option.index !== null || !option.courses.length || !/^[^:]+:/.test(option.text) || RULE_WORDS_RE.test(option.text)) break;
        markAsReference(option);
      }
    }
    if (/\b(?:all required|must complete|mandatory)\b/i.test(heading.text)) continue;
    const group = hasGroups && heading.text.match(/^(Group (?:[A-Z0-9]|\d[A-Z])\b|Subgroup [A-Z] ?\([ivx]+\)|Cluster [A-Z]\b|List [A-Z]\b|Core Group\b)/);
    const title = heading.text.split(":", 1)[0]!.trim().toLowerCase();
    const key = group ? group[1]!.toLowerCase() : titles.has(title) ? title : null;
    const appendix = /^(?:\(sub-group: [^)]+\)|temporal requirement|(?:equivalent|methodology) courses)$/i.test(heading.text);
    // A separate list after an elective selection or an explicit
    // "include but are not limited to" is supporting material, even if
    // the lead-in itself states a credit requirement.
    const examples = /\b(?:courses include but are not limited to the following|remaining credits (?:selected )?from the .+ electives group\.?$)/i.test(heading.text);
    if (!examples && (heading.index !== null || (!key && !appendix) ||
        ANY_CREDITS_RE.test(normalizeCreditUnits(heading.text).replace(OWN_CAP_RE, "")))) continue;
    const list = heading.courses.length && !examples ? heading : clauses[i + 1];
    if (
      !list || list.index !== null || !list.courses.length ||
      (list !== heading && !/^\(?\s*[A-Z]{3,4}\d{2,3}[HY]\d/.test(list.text))
    ) continue;
    markAsList(list);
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

/** "1.0 credit must be STA courses" narrows the preceding C/D-level pool.
 * Both parts inherit its levels and exclusions. */
function resolveSubjectMinimum(clause: ProgramClause): void {
  const rule = clause.text.match(/and ([\d.]+) credits? from the following(?: \(\*\))?: (Any [A-D] or [A-D]-level .+?)\s*, ([\d.]+) credits? must be ([A-Z]{3}) courses\.(?: \(\*\) Some of the courses on this list have prerequisites .+)?$/);
  if (!rule || clause.req?.kind !== "allOf") return;
  const [, amount, description, minimum, subject] = rule;
  const pool = parseCoursePool(description!);
  if (!pool?.subjects?.includes(subject!) || Number(minimum) >= Number(amount)) return;
  const fixed = clause.req.items.slice(0, -1).filter((item) => item.kind !== "text");
  if (!fixed.length || !fixed.every((item) => item.kind === "course" || item.kind === "oneOf") ||
      (creditsForReq(combine("allOf", fixed)) ?? 0) + Number(amount) !== clause.credits) return;
  const { subjects, ...shared } = pool;
  clause.req = combine("allOf", [...fixed,
    { ...shared, subject: subject!, credits: Number(minimum), description: `${subject} courses` },
    { ...pool, credits: Number(amount) - Number(minimum) },
  ]);
}

/** A slash between codes before one course title denotes a single option. */
function clusterOptions(row: ProgramClause): ProgramReq[] {
  const options = row.text.match(new RegExp(`${COURSE_CODE_SOURCE}(?:\\s*/\\s*${COURSE_CODE_SOURCE})*`, "g")) ?? [];
  return options.map((option) => combine("oneOf", extractCourseCodes(option).map((code) => ({ kind: "course", code }))));
}

/** Archived lists can start in the last sentence of the rule, or continue
 * under separate subject headings. Only the parent states a credit target. */
function resolveCategoryLists(clauses: ProgramClause[]): void {
  for (const [i, clause] of clauses.entries()) {
    if (/^Group [A-Z] \([A-Za-z ]+\) [Cc]ourses$/.test(clause.text)) {
      for (const row of clauses.slice(i + 1)) {
        if (row.index || GROUP_HEADING_RE.test(row.text) || STATES_AMOUNT_RE.test(row.text) || RULE_WORDS_RE.test(row.text)) break;
        if (row.courses.length && !LIST_RE.test(row.text) && !ADVICE_RE.test(row.text)) markAsList(row);
      }
    }
    if (clause.advisory) continue;
    const clusters = clause.text.match(/\(([\d.]+) credits\) A minimum of ([\d.]+) credits must be chosen from two different clusters below for a total of ([\d.]+) credits\. The other ([\d.]+) credits may be selected from any of the courses listed below, and .+ may also be counted towards the completion of this requirement\.$/);
    if (clusters) {
      const total = Number(clusters[1]);
      const each = Number(clusters[2]);
      const other = Number(clusters[4]);
      const groups: ProgramClause[] = [];
      for (const group of clauses.slice(i + 1)) {
        if (!group.advisory || !group.courses.length || /^(?:notes?|students)\b/i.test(group.text)) break;
        groups.push(group);
      }
      if (groups.length >= 2 && each * 2 === Number(clusters[3]) && each * 2 + other === total &&
          groups.every((group) => !/\b(?:must|only|approval|permission|excluding|except)\b/i.test(group.text))) {
        const options = groups.map((group) => clusterOptions(group));
        const pairs = pickWholeOptions(options.map((from) => ({ kind: "chooseCredits", credits: each, from })), 2);
        if (pairs) {
          const rest = listedCredits(other, clause.courses);
          rest.from.push(...options.flat());
          clause.req = combine("allOf", [pairs, rest]);
          clause.credits = total;
          clause.courses = [...new Set(reqCodes(rest))];
        }
      }
      continue;
    }
    const text = normalizeCreditUnits(clause.text);
    // Some editions put the entire menu below its numbered amount. Only
    // strip headings named in that amount, even when two share a line.
    const heading = text.match(/^([\d.]+) credits?(?: in ([A-Za-z ,]+ or [A-Za-z ]+))? from:$/i);
    if (heading && clause.index && clause.req?.kind === "text") {
      clause.credits = Number(heading[1]);
      const names = heading[2]?.split(/, (?:or )?| or /) ?? [];
      const options: ProgramReq[] = [];
      for (const row of clauses.slice(i + 1)) {
        if (!row.advisory || row.index || !row.courses.length) break;
        let body = row.text;
        for (const name of names) body = body.replace(name + ":", "");
        if (!/^[\s,/.;]*$/.test(body.replace(COURSE_CODE_GLOBAL, ""))) break;
        options.push(...clusterOptions(row));
      }
      if (options.length) {
        clause.req = { kind: "chooseCredits", credits: clause.credits, from: options };
        clause.courses = reqCodes(clause.req);
      }
      continue;
    }
    const categories = text.match(/^([\d.]+) credits? from the following courses not already used to fulfill requirement \d+\. (Courses outside these lists, .+)$/i);
    const electives = text.match(/^([\d.]+) (?:additional )?(?:credits?|FCEs?) from the [a-z ]+ courses, with at least ([\d.]+) credits? from (?:the following )?courses with an? ([A-Z/]+) designator\. Students can choose courses from all (?:four |course )?groups\./i);
    if (!categories && !electives) continue;
    const codes = [...clause.courses];
    for (const row of clauses.slice(i + 1)) {
      if (row.index || /^notes?\b/i.test(row.text) || RULE_WORDS_RE.test(row.text)) break;
      if (!row.courses.length && row.advisory) continue;
      if (!row.courses.length || !/^[\s,/.;]*$/.test(row.text.replace(/^[A-Za-z ,&-]+:\s*/, "").replace(COURSE_CODE_GLOBAL, ""))) break;
      codes.push(...row.courses);
      markAsList(row);
    }
    if (!codes.length) continue;
    const amount = Number((categories ?? electives)![1]);
    if (categories) {
      const choice = listedCredits(amount, codes);
      choice.from.push({ kind: "text", text: categories[2]! });
      clause.req = choice;
    } else if (electives) {
      const subjects = electives[3]!.split("/");
      const minimum = Number(electives[2]);
      const required = codes.filter((code) => subjects.includes(courseSubject(code)!));
      if (!required.length || minimum >= amount) continue;
      clause.req = combine("allOf", [listedCredits(minimum, required), listedCredits(amount - minimum, codes)]);
    }
    clause.courses = [...new Set(codes)];
    clause.credits = amount;
  }
}

/** A title that holds rules, not options: "Second Year", "Core courses", "One of". */
const RULE_TITLE_RE =
  /^(?:any|all|both|one|two|three|four|at least|formerly)\b|\b(?:first|second|third|fourth|higher|later|upper|final|introductory|core|required|compulsory|mandatory|foundation\w*|capstone|prerequisites?|years?|[1-4]00)\b/i;
/** Words that make a paragraph a rule instead of a plain list. After the courses,
 * "please plan accordingly" and "Students are invited to ..." are only advice. */
const RULE_LEAD_RE = /\b(?:must|complet(?:e|ed|es|ion)|requires?|required|please|students?(?! are responsible))\b/i;
const RULE_WORDS_RE = /\b(?:must|requires?|required|(?:please|students) (?:complete|take))\b/i;
const STATES_AMOUNT_RE = /\d(?:\.\d+)?\s*(?:[A-Za-z-]+\s+){0,2}credits?\b/i;
const LIST_NOUN_SOURCE =
  "(?:lists?|courses|electives|options|groups?|areas?|clusters?|concentrations?|categories|disciplines|streams?|fields|those)";
/** "2.0 credits from the list of electives below", "... in two of the following
 * groups". When the rule prints a list of its own, that is the one it means. */
const POINTS_BELOW_RE = new RegExp(
  `\\b${LIST_NOUN_SOURCE}\\b[^.;]{0,80}\\bbelow\\b|` +
    `\\b(?<!\\bcomplete (?:all )?the )following (?:[a-z-]+ ){0,3}${LIST_NOUN_SOURCE}\\b(?![\\s\\S]*${COURSE_CODE_SOURCE})`,
  "i",
);
/** A heading over lists of options: "Course Groups", "Electives:". */
const LISTS_HEADING_RE = /^(?:(?:course (?:groups?|categories)|(?:[a-z]+ ){0,2}electives)\b[^.]{0,160}|(?:choose|select) from):?$/i;
const ADVICE_RE =
  /^courses dealing with\b|\b(?:recommended|suggested|of interest|may (?:also )?(?:count|be (?:used|counted|accepted|considered)))\b/i;

/** "4.0 credits chosen from those listed below:", with the list in the next clause. */
function pointsAtNext(clause: ProgramClause): boolean {
  if (clause.courses.length) return false;
  if (clause.advisory) return ADVICE_RE.test(clause.text) && /:$/.test(clause.text);
  return STATES_AMOUNT_RE.test(normalizeCreditUnits(clause.text)) &&
    (/:$/.test(clause.text) || POINTS_BELOW_RE.test(clause.text) || /\b(?:areas|concentrations)\b/i.test(clause.text));
}

/** The title of a paragraph that only lists courses: its first words, or the
 * heading above it. Null for any other clause. */
function printedListTitle({ clauses, label }: ProgramReqSection, i: number, inRun: boolean, previous?: ProgramClause): string | null {
  const clause = clauses[i]!;
  if (clause.advisory || !clause.req || clause.index !== null || !clause.courses.length) return null;
  const text = normalizeCreditUnits(clause.text);
  const lead = text.slice(0, text.search(COURSE_CODE_IN_TEXT))
    .replace(/Students are responsible for checking the co- and prerequisites for all courses\. /i, "")
    .replace(/[\s:([–-]+$/, "").trim();
  if (STATES_AMOUNT_RE.test(text) || RULE_WORDS_RE.test(text) || RULE_LEAD_RE.test(lead)) return null;
  // "4.5 credits chosen from the list below" and then "Third Year Courses" with its list.
  if (!lead && i === 0) return previous && /^[a-z]+[- ]year courses$/i.test(label ?? "") && POINTS_BELOW_RE.test(previous.text) ? "" : null;
  const heading = clauses[i - 1];
  // A list can go on in a second paragraph.
  if (!lead && inRun && heading?.courses.length) return "";
  // The rule right above needs no title in between.
  if (!lead && heading && pointsAtNext(heading)) return "";
  const title = lead || (heading && !heading.courses.length && heading.index === null ? heading.text.trim() : "");
  return title.length > 2 && title.length < 160 && !RULE_TITLE_RE.test(title) ? title : null;
}

/** "1.0 credit in Medieval or Modern stream courses" names the "Modern Stream". */
function namesTitle(text: string, title: string): boolean {
  const words = title.toLowerCase().replace(/^.*\bcluster \d+:|^[a-z]+ categories:/, "").split(/[:(]/)[0]!.trim();
  const [noun] = words.match(/\b(?:stream|concentration|courses)$/) ?? [];
  const name = words.slice(0, words.length - (noun?.length ?? 0)).trim();
  const plain = text.toLowerCase();
  return name.length > 3 && plain.includes(name) && (noun ? plain.includes(noun) : name.includes(" "));
}

/**
 * "2.0 credits from the list below" is often followed by the list in paragraphs
 * of its own: "Literature: ITA200H1; ITA201H1; ...". They offer courses to the
 * rule that points at them, and are not rules themselves.
 */
function markPrintedLists(sections: ProgramReqSection[]): void {
  const clauses = sections.flatMap((section) => section.clauses);
  for (const section of sections) {
    const start = clauses.indexOf(section.clauses[0]!);
    const previous = clauses.slice(0, Math.max(start, 0)).filter((clause) => !clause.advisory || !clause.courses.length).at(-1);
    for (let i = 0; i < section.clauses.length; i += 1) {
      // Lists that follow each other belong together, whatever their length.
      const run: ProgramClause[] = [];
      const titles: string[] = [];
      let end = i;
      for (; end < section.clauses.length; end += 1) {
        const clause = section.clauses[end]!;
        const title = printedListTitle(section, end, run.length > 0, previous);
        if (title !== null) {
          run.push(clause);
          titles.push(title);
        } else if (!run.length || clause.courses.length || clause.index !== null || STATES_AMOUNT_RE.test(clause.text)) break;
      }
      if (!run.length) continue;
      const above = clauses.slice(0, start + i);
      if (run.some((clause) => clause.courses.length >= 4) && isPointedAt(run, titles, above, clauses)) run.forEach(markAsList);
      i = end - 1;
    }
  }
}

function isPointedAt(run: ProgramClause[], titles: string[], above: ProgramClause[], clauses: ProgramClause[]): boolean {
  if (titles.some((title) => ADVICE_RE.test(title))) return true;
  // "Co-op students complete the following courses:" asks for all of what follows.
  const required = above.map(({ text }) => /\bcomplete (?:all (?:of )?)?the following\b/i.test(text)).lastIndexOf(true);
  const isHeading = ({ text, advisory }: ProgramClause): boolean =>
    LISTS_HEADING_RE.test(text.trim()) || (advisory && /^(?:Group|List|Cluster) [A-Z]\b/.test(text));
  if (above.slice(-2).some(isHeading)) return true;
  const parts = run.map((clause) => clause.req!);
  const all = parts.every((req) => req.kind === "allOf") ? leastCredits({ kind: "allOf", items: parts }) : null;
  return clauses.some((clause) => {
    const text = normalizeCreditUnits(clause.text);
    const isAbove = above.indexOf(clause) > required;
    if (clause === above.at(-1) && clause.advisory) return pointsAtNext(clause);
    if (clause.advisory || run.includes(clause)) return false;
    const amounts = text.slice(text.match(STATES_AMOUNT_RE)?.index ?? text.length);
    const amount = amounts.match(/^[\d.]+/)?.[0];
    // "The following courses are required (7.5 credits):" takes the whole list.
    if (isAbove && amount !== undefined && Number(amount) === all) return false;
    const isNext = clause === above.at(-1);
    return (isAbove && POINTS_BELOW_RE.test(text)) || (isNext && (pointsAtNext(clause) || /\bthe other group\b/i.test(text))) ||
      titles.some((title) => namesTitle(amounts.split(/\.\s/)[0]!, title));
  });
}

const GROUP_NOUN_SOURCE = "(?:[Ss]ub)?(?:[Gg]roup|[Ll]ist|[Cc]luster)s?";
const GROUP_ID_SOURCE = "(?:[A-Z](?: ?\\([ivx]+\\))?|\\d[A-Z]?)(?![\\w.]\\w)(?!\\w)";
const GROUP_JOIN_SOURCE =
  "(?:\\s*,\\s*(?:(?:and/or|and|or)\\s+)?|\\s*/\\s*|\\s+(?:and/or|and|or|through|to|&)\\s+|\\s*[-–]\\s*)";
/** "Group A", "Groups A, B, and/or C", "Clusters A-D", "Group C, or Subgroup C(i)". */
const GROUP_NAME_SOURCE = `(?:(?:the )?[Cc]ore [Gg]roup\\b|${GROUP_NOUN_SOURCE}\\s+${GROUP_ID_SOURCE})`;
const GROUPS_SOURCE = `(?:${GROUP_NAME_SOURCE}(?:${GROUP_JOIN_SOURCE}(?:${GROUP_NAME_SOURCE}|${GROUP_ID_SOURCE}))*)`;
/** "courses in Group A below (note: ...)": the words around the names. */
const GROUPS_TAIL_SOURCE = "(?:\\s+courses\\b)?(?:\\s+below\\b|\\s*\\((?:below|see [^()]*\\bbelow[^()]*)\\))*\\**";
const GROUP_REFERENCE_RE = new RegExp(
  "(?<!\\()\\b(?:from|in) (?:(?:among|any(?: combination)?|either|one or more|courses|listed|of|in|from|the) )*" +
    `(${GROUPS_SOURCE})${GROUPS_TAIL_SOURCE}`,
  "g",
);
/** "2.0 credits from the groups listed below", "... chosen from the following list". */
const LISTS_BELOW_RE = new RegExp(
  "\\bfrom (?:(?:any|one|one or more|any combination) of )?(?:the )?(?:" +
    "following(?: (?:courses|electives|lists?|(?:course )?groups))?(?: (?:listed )?below)?|" +
    "(?:(?:eligible|elective|other) )*(?:courses|electives|lists?|(?:course )?groups)(?: of (?:eligible )?(?:electives|courses))?(?: (?:found|given|listed))? below)" +
    "(?: \\(students should check [^()]+\\))?" +
    `(?=\\s*(?:\\)?$|[.,;]|(?:or|and|including|of which)\\b))(?!.*${COURSE_CODE_SOURCE})`,
  "i",
);
/** Conditions on how the courses spread over the groups, and running totals.
 * Nothing in a choice can hold them, so the student has to check the rule. */
const SPREAD_OVER_GROUPS_RE = new RegExp(
  "\\b(?:each|both|different|distinct|separate|either group|(?:from|in|of) (?:only |at least )?(?:one|two|three|four|five|six) (?:or more )?(?:of )?(?:the )?" +
    "(?:[a-z]+ )*(?:areas|categories|clusters|groups|lists)|(?:one|two|three|four) of Groups)\\b|\\bto(?:taling)?(?: a)? total\\b|" +
    "\\bfor a total\\b|\\b(?:must|should) be (?:chosen |taken )?from\\b",
  "i",
);
/** "up to 1.0 credit can be from Group B", "with no more than 0.5 credit from Group C". */
const GROUP_CAP_RE = new RegExp(
  "[,;.]?\\s*(?:(?:and|but|only|with|of which)\\s+)*(?:[Uu]p to|(?:a )?maximum(?: of)?|no more than|at most)\\s*(?:an? )?([\\d.]+) credits?" +
    `(?: (?:can|may) be(?: taken)?)? from (${GROUPS_SOURCE})${GROUPS_TAIL_SOURCE}`,
  "g",
);

const GROUP_HEADING_RE = new RegExp(`^(${GROUPS_SOURCE})[-–—:(\\s]*`);
const DEFINED_GROUP_RE = new RegExp(`^[^:;]*\\bfrom (${GROUP_NAME_SOURCE})\\s*:\\s*(?=${COURSE_CODE_SOURCE})`);

/** "1.0 credit from the Core Group: CAR215H1, ..." tells a later rule what the
 * Core Group is. */
function definedGroup(clause: ProgramClause): string | null {
  const [, name] = clause.advisory ? [] : clause.text.match(DEFINED_GROUP_RE) ?? [];
  return name ? groupKeys(name)[0]! : null;
}
const TITLE_END_RE = new RegExp(`${COURSE_CODE_SOURCE}|[:()\\d]`);

/** "Group C: Environmental Policy (no more than 0.5 credit from Group C)" and
 * "Group D: AFR351Y1, ..., and with permission: TRN300H1" describe a group that
 * a rule names, whatever else they say about it. */
function markNamedGroups(clauses: ProgramClause[]): void {
  const namedBy = new Map<string, ProgramClause[]>();
  for (const clause of clauses) {
    if (clause.advisory) continue;
    for (const [, names] of clause.text.matchAll(GROUP_REFERENCE_RE)) {
      for (const key of groupKeys(names!)) namedBy.set(key, [...(namedBy.get(key) ?? []), clause]);
    }
  }
  for (const clause of clauses) {
    const [, name] = clause.text.match(GROUP_HEADING_RE) ?? [];
    if (!name || clause.advisory || clause.index !== null || RULE_WORDS_RE.test(clause.text)) continue;
    if (namedBy.get(groupKeys(name)[0]!)?.some((rule) => rule !== clause)) markAsList(clause);
  }
}

interface NamedList extends CourseList {
  title: string;
}

/** "group a" is printed as "Group A". */
function groupName(key: string): string {
  const [noun = "", id = ""] = key.split(" ");
  return `${noun[0]!.toUpperCase()}${noun.slice(1)} ${id === "group" ? "Group" : id[0]!.toUpperCase() + id.slice(1)}`;
}

/** "Groups A, C and E-G" are the groups A, C, E, F and G. */
function groupKeys(names: string): string[] {
  const keys: string[] = [];
  let noun = "";
  let isRange = false;
  for (const [token] of names.matchAll(new RegExp(`[Cc]ore [Gg]roup|${GROUP_NOUN_SOURCE}(?=\\s)|${GROUP_ID_SOURCE}|\\b(?:through|to)\\b|[-–]`, "g"))) {
    const word = token.toLowerCase().replace(/\s/g, "");
    if (word === "coregroup") keys.push("core group");
    else if (new RegExp(`^${GROUP_NOUN_SOURCE}$`).test(token)) noun = word.replace(/s$/, "");
    else if (/^(?:through|to|[-–])$/.test(token)) isRange = true;
    else {
      const last = keys.at(-1)?.slice(-1).charCodeAt(0) ?? 0;
      for (let id = last + 1; isRange && id < word.charCodeAt(0); id += 1) keys.push(`${noun} ${String.fromCharCode(id)}`);
      isRange = false;
      keys.push(`${noun} ${word}`);
    }
  }
  return keys;
}

/** Read a heading glued to the preceding rule or list as a separate definition
 * without splitting the student's saved row. */
function groupDefinitions(clause: ProgramClause, rules: Map<ProgramClause, string>): ProgramClause[] {
  const parts = clause.text.split(/ (?=Group [A-Z0-9]: )/);
  if (parts.length === 1 || parts.slice(1).some((part) => !COURSE_CODE_IN_TEXT.test(part))) return [clause];
  const prefix = parts[0]!;
  if (clause.advisory && !GROUP_HEADING_RE.test(prefix) && !/^Notes?:/i.test(prefix)) return [clause];
  if (!clause.advisory && !/^[\d.]+ credits? from Group \w(?: or \w| or [A-Z]{3}\d{3}[HY]\d(?:, or [A-Z]{3}\d{3}[HY]\d)*)?$/.test(prefix)) return [clause];
  if (!clause.advisory) rules.set(clause, prefix);
  return parts.map((text) => {
    const courses = extractCourseCodes(text);
    const part = { ...clause, text, courses, advisory: true };
    if (GROUP_HEADING_RE.test(text) && courses.length) recordList(part, null);
    return part;
  });
}

/** The lists under each "Group A" heading, or null when the group cannot be used:
 * part of it is conditional, or the page has two lists of that name. */
function namedLists(clauses: ProgramClause[], rules: Map<ProgramClause, string>): Map<string, NamedList | null> {
  const lists = new Map<string, NamedList | null>();
  let current: NamedList | null = null;
  let key = "";
  // "Group B: A, B" ends with its paragraph, unless the next one goes on with a
  // course. Below "Group B" on its own, each paragraph can have a title.
  let isTitled = true;
  for (const clause of clauses.flatMap((row) => groupDefinitions(row, rules))) {
    const heading = clause.advisory ? clause.text.match(GROUP_HEADING_RE) : null;
    if (heading) {
      key = groupKeys(heading[1]!)[0]!;
      const title = clause.text.slice(heading[0].length).split(TITLE_END_RE)[0]!.trim();
      const known = lists.get(key);
      // "Group A: Methods 1: Theory" and "Group A: Methods 2: Ceramics" are one group.
      current = !lists.has(key) ? { title, codes: [], pools: [] } : known?.title === title ? known : null;
      lists.set(key, current);
      isTitled = true;
    }
    const defined = definedGroup(clause);
    if (defined) lists.set(defined, { title: "", codes: clause.courses, pools: [] });
    const list = courseLists.get(clause);
    const hasTitle = clause.courses.length > 0 && !LIST_RE.test(clause.text);
    if (hasTitle && !isTitled) current = null;
    if (clause.courses.length) isTitled = hasTitle && !heading;
    if (list) {
      current?.codes.push(...list.codes);
      current?.pools.push(...list.pools);
    } else if (clause.courses.length) {
      if (heading) lists.set(key, null);
      current = null;
    } else if (!clause.advisory) current = null;
  }
  return lists;
}

/** The lists printed below a rule, up to the next rule. */
function listsBelow(clauses: ProgramClause[], rule: ProgramClause): NamedList | null {
  const below: NamedList = { title: "", codes: [], pools: [] };
  for (const clause of clauses.slice(clauses.indexOf(rule) + 1)) {
    const list = courseLists.get(clause);
    if (list && !ADVICE_RE.test(clause.text)) {
      below.codes.push(...list.codes);
      below.pools.push(...list.pools);
    } else if (below.codes.length && (!clause.advisory || ADVICE_RE.test(clause.text))) break;
    else if (clause.advisory && clause.courses.length && !/^(?:please )?notes?\b/i.test(clause.text)) return null;
  }
  return below.codes.length ? below : null;
}

/** Puts the sentence into the form the grammar reads, without the remarks that
 * change nothing about which courses count. */
function plainListRule(text: string): string {
  return text
    .replace(PREREQUISITE_NOTES_RE, "")
    .replace(/of which ([\d.]+ credits?) must be from List 0$/i, "including $1 from List 0")
    .replace(/\s*\bUp to (?:an? |one )?[\d.]+ credits? can be used from [A-Z]{3}\d{3}[HY]\d, based on [^.]*\bapproved by department\./g, "")
    .replace(new RegExp(`\\s*\\bStudents must complete ${COURSE_CODE_SOURCE}(?: and ${COURSE_CODE_SOURCE})* before taking any [^.]*\\.?$`), "")
    .replace(/\s*\bStudents who want to [^.]* should take .*$/, "")
    .replace(/\s*\(excluding those already counted\)/g, "")
    .replace(/\bany combination of courses listed in the (?:two|three|four) groups below\*?/g, "the groups below")
    .replace(/\b(?:[Oo]ne|[Aa]n?) (?=(?:additional )?[\d.]+ (?:additional )?credits?\b)/g, "")
    .replace(/\b(?:Any|One) (?:\d+ )?courses? \(([\d.]+) credits?\)/g, "$1 credits")
    .replace(/([.;] )([\d.]+ credits? (?:can|may) be (?:taken )?from\b)/g, "$1Up to $2")
    .replace(/\b(credits?) from (?:an? )?([1-4]00-level(?: or above)?) courses? (?:from|listed in|in) /g, "$1 at the $2 from ")
    .replace(/\b(credits?) ([1-4]00)[- ]level courses? (?=(?:from|in) )/g, "$1 at the $2-level ")
    .replace(/\b(credits?) in any area from\b/g, "$1 from")
    .replace(/\bfrom: (?=Group\b)/g, "from ")
    .replace(new RegExp(`(\\bfrom ${GROUPS_SOURCE}${GROUPS_TAIL_SOURCE}) at any level\\b`, "g"), "$1")
    .replace(new RegExp(`(\\bfrom ${GROUPS_SOURCE}${GROUPS_TAIL_SOURCE}) (at the [1-4]00\\S*level)`, "g"), "$2 $1");
}

/**
 * "2.0 credits from Groups A or B, including at least 1.0 credit at the 300+
 * level", read with the courses of those groups in place of their names. Null
 * if a name is unknown, or the rule asks for more than a choice can hold.
 */
function parseListRule(
  text: string,
  lists: ReadonlyMap<string, NamedList | null>,
  before: ProgramReq | null = null,
): ProgramReq | null {
  let plain = plainListRule(text).replace(
    new RegExp(`([\\d.]+ (?:additional )?credits?) from each of (${GROUPS_SOURCE})${GROUPS_TAIL_SOURCE}`, "g"),
    (_, amount: string, names: string) => groupKeys(names).map((key) => `${amount} from ${groupName(key)}`).join("; "),
  );
  const each = plain.match(/^([\d.]+) credits? (?:\(FCEs\) )?from (Group [A-Z] and [A-Z]) courses, with at least (one|[\d.]+) (?:FCE|credits?) from each group\.?$/i);
  if (each) {
    const amount = each[3] === "one" ? 1 : Number(each[3]);
    const groups = groupKeys(each[2]!).map((key) => lists.get(key));
    if (amount * groups.length !== Number(each[1]) || groups.some((group) => !group?.codes.length)) return null;
    return { kind: "allOf", items: groups.map((group) => listedCredits(amount, group!.codes)) };
  }
  // A slash before a group continues the same list of alternatives.
  const slash = plain.match(/^([\d.]+ credits? from )([A-Z]{3}\d{3}[HY]\d(?:\s*\/\s*[A-Z]{3}\d{3}[HY]\d)*)\s*\/\s*(Group \w)$/);
  if (slash) plain = `${slash[1]}${slash[3]}, ${extractCourseCodes(slash[2]!).join(", ")}`;
  const methods = plain.match(/^([A-Z]{3}\d{3}[HY]\d) OR ([\d.]+) credits? in a [a-z ]+ methods course from (Group \w) to fulfill .+$/);
  if (methods) {
    const group = lists.get(methods[3]!.toLowerCase());
    if (!group?.codes.length || !/method/i.test(group.title)) return null;
    return combine("oneOf", [{ kind: "course", code: methods[1]! }, listedCredits(Number(methods[2]), group.codes)]);
  }
  if (SPREAD_OVER_GROUPS_RE.test(plain)) return null;
  const ways = /^[\d.]+ /.test(plain) ? plain.split(/,? (?:or|OR) (?=(?:additional )?[\d.]+ (?:additional )?credits?\b)/) : [];
  if (ways.length > 1) {
    const parts = ways.map((way) => parseListRule(way, lists));
    return parts.every((part) => part !== null) ? combine("oneOf", parts as ProgramReq[]) : null;
  }
  const caps = [...plain.matchAll(GROUP_CAP_RE)];
  if (caps.length > 1) return null;
  const [cap, most, capped = ""] = caps[0] ?? [];
  if (cap) plain = plain.replace(cap, "");
  const excluded = /\s*\(excluding 100-level courses\)/g;
  const isUpper = excluded.test(plain);
  let isKnown = true;
  let extra = cap ? groupKeys(capped) : [];
  const used: NamedList[] = [];
  const expanded = plain.replace(excluded, "").replace(GROUP_REFERENCE_RE, (_, names: string, at: number, whole: string) => {
    const level = Number(whole.slice(0, at).match(/ at (?:the )?([1-4]00)[- ]level $/)?.[1]);
    const keys = [...new Set([...groupKeys(names), ...extra])];
    extra = [];
    const found = keys.map((key) => lists.get(key));
    if (found.some((list) => !list?.codes.length)) isKnown = false;
    used.push(...found.flatMap((list) => list ?? []));
    const codes = new Set(found.flatMap((list) => list?.codes ?? []));
    const counts = (code: string): boolean => (level ? courseLevel(code) === level : !isUpper || courseLevel(code) !== 100);
    return `from ${[...codes].filter(counts).join(", ")}`;
  });
  if (!isKnown || !used.length || new RegExp(GROUP_NAME_SOURCE).test(expanded)) return null;
  const req = shareSubset(reparseClause(expanded));
  const offered = new Set(used.flatMap((list) => list.codes));
  if (!req || !isListRule(req, offered, text, before)) return null;
  const choices = choicesIn(req);
  // An open part of a list ("any other ANT courses") goes with all its courses.
  for (const { codes, pools } of used) {
    if (!pools.length) continue;
    const choice = choices.find((item) => codes.every((code) => reqCodes(item).includes(code)));
    if (!choice || isUpper) return null;
    choice.from.push(...pools.map((pool) => ({ ...pool, credits: null })));
  }
  if (cap) {
    const isCapped = (list: NamedList): boolean => groupKeys(capped).some((key) => lists.get(key) === list);
    const free = new Set(used.filter((list) => !isCapped(list)).flatMap((list) => list.codes));
    const courses = used.filter(isCapped).flatMap((list) => list.codes).filter((code) => !free.has(code));
    const limited = choices.filter((item) => reqCodes(item).some((code) => courses.includes(code)));
    if (limited.length !== 1 || limited[0]!.limit) return null;
    limited[0]!.limit = { courses, credits: Number(most) };
  }
  return req;
}

/** "6.0 credits from Group C, including at least one 0.5 credit course from
 * Subgroup C(i)": 0.5 credit from the subgroup and the other 5.5 from the group,
 * because one course cannot count for two parts. */
function shareSubset(req: ProgramReq | null): ProgramReq | null {
  if (req?.kind !== "allOf") return req;
  const [whole, part, ...others] = req.items.filter((item) => item.kind === "chooseCredits");
  if (!whole || !part || !subsetParts.has(part)) return req;
  const codes = reqCodes(whole);
  if (others.length || whole.minimums || whole.limit || !reqCodes(part).every((code) => codes.includes(code))) return null;
  const rest = { ...whole, credits: round2(whole.credits - part.credits) };
  return combine("allOf", req.items.map((item) => (item === whole ? { ...part } : item === part ? rest : item)));
}

function choicesIn(req: ProgramReq): Extract<ProgramReq, { kind: "chooseCredits" }>[] {
  if (req.kind === "chooseCredits") return [req];
  return "items" in req ? req.items.flatMap(choicesIn) : [];
}

/** Whether completed courses alone can settle the rule. A label in front of it
 * does not matter: "Applications: 2.5 credits from Group A". */
function isSettled(req: ProgramReq, text: string): boolean {
  if (req.kind === "text") return false;
  if (req.kind === "pool") return isPoolConstrained(req);
  if (req.kind === "chooseCredits") return req.from.length > 0 && req.from.every((item) => isSettled(item, text));
  if (!("items" in req)) return true;
  return req.items.every((item, i) => isSettled(item, text) ||
    (i === 0 && req.kind === "allOf" && item.kind === "text" && [":", " ("].some((end) => text.startsWith(item.text + end))));
}

/** The choice from a list has to be complete, and so does all that follows it: a
 * condition there ("of which 1.0 credit must ...") is about the list. What comes
 * before it is a rule of its own, and stays as it was. */
function isListRule(req: ProgramReq, offered: ReadonlySet<string>, text: string, before: ProgramReq | null): boolean {
  if (req.kind !== "allOf" || before?.kind !== "allOf") return isSettled(req, text);
  const start = req.items.findIndex((item, i) => JSON.stringify(item) !== JSON.stringify(before.items[i]));
  return req.items.slice(start).every((item) => isSettled(item, text)) &&
    choicesIn(req.items[start]!).some((choice) => reqCodes(choice).some((code) => offered.has(code)));
}

/** "From the list above and/or A, B" continues the preceding printed
 * list. Reuse its options, never the credits already earned there. */
function includePreviousList(clause: ProgramClause, clauses: ProgramClause[], i: number): void {
  const numbered = normalizeCreditUnits(clause.text).match(
    /^(?:Complete )?[\d.]+ credits? from (?:the )?remaining courses in requirement (\d+), or (?:from|the following courses):/i,
  );
  if (!numbered && !/^\d+(?:\.\d+)? credits? from the list above and\/or /i.test(clause.text)) return;
  const sources = numbered ? clauses.slice(0, i).filter((row) => row.index === numbered[1]) : [clauses[i - 1]];
  const previous = sources.length === 1 ? sources[0] : undefined;
  const current = clause.req;
  const above = previous?.req;
  if (current?.kind !== "chooseCredits" || above?.kind !== "chooseCredits" ||
      above.limit || above.minimums || !previous || (!numbered && !/from the following [a-z ]*courses:/i.test(previous.text)) ||
      /\b(?:approval|permission|excluding|except)\b/i.test(previous.text)) return;
  const options = above.from.filter((item) => item.kind === "course");
  if (options.length !== previous.courses.length ||
      !above.from.every((item) => item.kind === "course" || (item.kind === "text" && / courses$/i.test(item.text)))) return;
  const rest = current.from.filter((item) => !(numbered && item.kind === "text" && /^remaining courses in requirement \d+$/i.test(item.text)));
  current.from = dedupe([...options, ...rest]);
  clause.courses = [...new Set([...previous.courses, ...clause.courses])];
}

/** A minimum from a named list belongs inside the subject credits at the
 * end of a rule. Take it first, leaving only the balance to the open pool. */
function namedMinimum(
  clause: ProgramClause, lists: ReadonlyMap<string, NamedList | null>, clauses: ProgramClause[],
): ProgramReq | null {
  if (clause.req?.kind !== "allOf") return null;
  const text = dropRecommended(clause.text);
  const group = text.match(/, at least ([\d.]+) credits? of which must be from Course (Group \w)\s*[-–]\s*(.+?)\s*$/);
  const title = text.match(/, to include ([\d.]+) credits? from ([A-Za-z ]+) courses at the (\d00)\+ level, at least ([\d.]+) credits? of which must be from \2 courses at the (\d00) level$/);
  if (!group && !title) return null;
  const items = clause.req.items;
  const index = items.map((item) => item.kind).lastIndexOf("pool");
  const pool = items[index];
  if (pool?.kind !== "pool" || !pool.credits || !pool.subject ||
      !items.slice(index + 1).every((item) => item.kind === "chooseCredits" && item.from.every((part) => part.kind === "text"))) return null;
  let codes: string[] = [];
  if (group) {
    const list = lists.get(group[2]!.toLowerCase());
    if (!list || list.title !== group[3]) return null;
    codes = list.codes;
  } else if (title) {
    const rows = clauses.filter((row) => !row.index && row.text.split(":")[0]?.trim() === title[2]);
    if (rows.length !== 1 || RULE_WORDS_RE.test(rows[0]!.text) || STATES_AMOUNT_RE.test(rows[0]!.text)) return null;
    if (!rows[0]!.advisory) markAsList(rows[0]!);
    codes = (courseLists.get(rows[0]!)?.codes ?? []).filter((code) => (courseLevel(code) ?? 0) >= Number(title[3]));
  }
  const subset = listedCredits(Number((group ?? title)![1]), codes.filter((code) => poolAccepts(pool, code)));
  if (!subset.from.length || subset.credits > pool.credits) return null;
  if (title) subset.minimums = [{ level: Number(title[5]), exact: true, credits: Number(title[4]) }];
  const rest = round2(pool.credits - subset.credits);
  return combine("allOf", [...items.slice(0, index), subset, ...(rest ? [{ ...pool, credits: rest }] : [])]);
}

const REDUCED_GROUP_RE = new RegExp(
  "^([\\d.]+) credits? from (Group \\w) below\\. Note: Students taking " +
  "([A-Z]{3}\\d{3}Y\\d) or ([A-Z]{3}\\d{3}Y\\d) for requirement (\\d+) " +
  "only need to take ([\\d.]+) credits? from \\2 in requirement (\\d+)\\.$",
);

/** A longer course in one requirement can reduce the amount due in the
 * next. Only link a pair when the course has no competing use, so choosing
 * the longer route whenever available cannot take credit from another row. */
function linkReducedGroup(
  rows: ProgramClause[], index: number, groups: ReadonlyMap<string, NamedList | null>,
): boolean {
  const row = rows[index]!;
  const rule = row.text.match(REDUCED_GROUP_RE);
  if (!rule || row.advisory) return false;
  const prior = rows[index - 1];
  const group = groups.get(rule[2]!.toLowerCase());
  const courses = [rule[3]!, rule[4]!];
  const options = prior?.req?.kind === "chooseCredits" ? prior.req.from : [];
  const available = courses.every((code) => options.some((item) => item.kind === "course" && item.code === code));
  const shared = rows.some((other) => other !== prior && other !== row && other.req &&
    courses.some((code) => requirementAccepts(other.req!, code)));
  const credits = Number(rule[1]);
  const reduced = Number(rule[6]);
  if (!prior || prior.index !== rule[5] || row.index !== rule[7] ||
      prior.credits !== 0.5 || credits - reduced !== 0.5 || !group?.codes.length || group.pools.length ||
      !available || shared || courses.some((code) => group.codes.includes(code))) {
    row.req = { kind: "text", text: row.text };
    row.credits = null;
    return true;
  }
  row.credits = credits;
  row.courses = group.codes;
  row.req = listedCredits(credits, group.codes);
  prior.creditRoute = { courses, credits: 1 };
  row.creditRoute = { courses, credits: reduced };
  return true;
}

/** Match the labels in "the same tradition as was chosen from #3 above".
 * Retain unlabelled alternatives with empty lists so an ambiguous transcript
 * never silently selects the one label we recognize. */
function linkMatchingGroup(clause: ProgramClause, previous?: ProgramClause): void {
  const rule = clause.text.match(/^([\d.]+) credits? from (\d00)\+ level Department [^,]+ courses, at least ([\d.]+) credits? of which must be in the same tradition as was chosen from #(\d+) above\. (.+)$/);
  if (!rule || !previous || previous.index !== rule[4] || previous.req?.kind !== "chooseCredits" ||
      previous.req.credits !== 0.5 || clause.advisory) return;
  const labels = new Map<string, string[]>();
  for (const [, title, list] of rule[5]!.matchAll(/([A-Za-z ]+): ((?:[A-Z]{3}\d{3}[HY]\d[ ,]*)+)/g)) {
    const name = title!.trim();
    if (labels.has(name)) return;
    labels.set(name, extractCourseCodes(list!).filter((code) => (courseLevel(code) ?? 0) >= Number(rule[2])));
  }
  const byCourse: Record<string, string[]> = {};
  for (const option of previous.req.from) {
    if (option.kind !== "course") return;
    const title = previous.text.split(option.code)[1]?.split("/")[0]?.trim();
    byCourse[option.code] = labels.get(title ?? "") ?? [];
  }
  if (!Object.values(byCourse).some((courses) => courses.length)) return;
  clause.sameGroup = { credits: Number(rule[3]), byCourse };
  clause.credits = Number(rule[1]);
  clause.courses = [...new Set([...labels.values()].flat())];
  clause.req = { kind: "text", text: clause.text };
}

/** The earlier choice can only be identified with the transcript in hand. */
function matchingGroupRule(clause: ProgramClause, completed: Readonly<Record<string, number | null>>): ProgramReq | null {
  const sub = clause.substitution;
  if (sub && sub.whenCompleted in completed && clause.req?.kind === "allOf") {
    return { kind: "allOf", items: clause.req.items.map((item) =>
      item.kind === "course" && item.code === sub.insteadOf ? sub.replacement : item) };
  }
  if (!clause.sameGroup || !clause.credits) return clause.req;
  const { byCourse, credits } = clause.sameGroup;
  const selected = Object.keys(byCourse).filter((code) => code in completed);
  const codes = selected.length === 1 && byCourse[selected[0]!];
  if (!codes || !codes.length || credits >= clause.credits) return clause.req;
  const rest = listedCredits(clause.credits - credits, clause.courses);
  rest.from.push({ kind: "pool", credits: null, description: clause.text });
  return combine("allOf", [listedCredits(credits, codes), rest]);
}

/** A second route may name a specific appendix, not every list below. */
const LANGUAGE_LIST_RE = /, or (?:([\d.]+ credits?) )?at any level (?:of|in) an? [A-Za-z ]+ language \(see ([A-Za-z ]+ Courses) below\)\.?$/i;

const GROUP_ALTERNATIVES = new RegExp(
  `^[\\d.]+ (?:additional )?credits? from:? (Group \\w),? (and/or|or) ${CODE_LIST_SOURCE} *\\.?$`,
);

/** A group followed by named exceptions can look settled even though
 * only the exceptions survived. Only "and/or" explicitly permits mixing. */
function linkGroupAlternatives(
  clause: ProgramClause,
  lists: ReadonlyMap<string, NamedList | null>,
  clauses: ProgramClause[],
): boolean {
  const mixed = clause.text.match(GROUP_ALTERNATIVES);
  if (!mixed || clause.req?.kind !== "chooseCredits" || !clause.req.from.every((item) => item.kind === "course")) return false;
  const group = lists.get(mixed[1]!.toLowerCase());
  if (!group?.codes.length || group.pools.length) return false;
  const uncertain = clauses.filter((row) => row.text.includes("may not be available in Course " + mixed[1]));
  const codes = group.codes.filter((code) => !uncertain.some((row) => row.courses.includes(code)));
  const choice = listedCredits(clause.req.credits, codes);
  for (const row of uncertain) choice.from.push({ kind: "text", text: row.text });
  if (mixed[2] === "and/or") {
    choice.from.push(...clause.req.from);
    clause.req = choice;
  } else {
    clause.req = combine("oneOf", [choice, clause.req]);
  }
  clause.courses = [...new Set([...clause.courses, ...codes])];
  return true;
}

/** Gives rules such as "2.0 credits from Group A or B" and "1.5 credits from the
 * list below" the courses of the lists they mean. */
function linkCourseLists(clauses: ProgramClause[]): void {
  markNamedGroups(clauses);
  const rules = new Map<ProgramClause, string>();
  const lists = namedLists(clauses, rules);
  for (const [i, clause] of clauses.entries()) {
    if (linkReducedGroup(clauses, i, lists)) continue;
    linkMatchingGroup(clause, clauses[i - 1]);
    includePreviousList(clause, clauses, i);
    if (clause.advisory || !clause.req || definedGroup(clause)) continue;
    const restricted = clause.text.match(/ courses? from (Group \w)\.?$/);
    if (restricted && clause.req.kind === "pool" && clause.req.subject && clause.req.credits) {
      const pool = clause.req;
      const codes = lists.get(restricted[1]!.toLowerCase())?.codes.filter((code) => poolAccepts(pool, code));
      clause.req = codes?.length ? listedCredits(clause.req.credits, codes) : { kind: "text", text: clause.text };
      if (codes) clause.courses = codes;
      continue;
    }
    if (linkGroupAlternatives(clause, lists, clauses)) continue;
    const prefix = rules.get(clause);
    // A choice may already contain the named alternatives but omit the group.
    const groupOrCourse = /^[\d.]+ credits? from Group \w or [A-Z]{3}\d{3}[HY]\d\b/.test(clause.text);
    if (!prefix && !groupOrCourse && isSettled(clause.req, clause.text)) continue;
    if (prefix) {
      clause.req = { kind: "text", text: prefix };
      clause.courses = extractCourseCodes(prefix);
    }
    let text = normalizeCreditUnits(prefix ?? clause.text).replace(/\s+(?=[,;:.)])|(?<=\()\s+/g, "").replace(/[\s:]+$/, "");
    for (const [key, list] of lists) {
      // "Group G: Cross-Listed", "Group 2 (Value Theory)".
      const title = list?.title.replace(/ courses$/i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (title) text = text.replace(new RegExp(`\\b${groupName(key)}(?:: | \\(| - )${title}\\b\\)?`, "g"), groupName(key));
    }
    text = text.replace(/\bchosen from those listed below/i, "from the list below");
    const below = LISTS_BELOW_RE.test(text) ? listsBelow(clauses, clause) : null;
    if (below) text = text.replace(LISTS_BELOW_RE, "from List 0");
    const language = text.match(LANGUAGE_LIST_RE);
    let languageRoute: ProgramReq | undefined;
    if (language) {
      const title = language[2]!;
      const matches = clauses.slice(i + 1).filter((item) => item.text.startsWith(title));
      const list = matches.length === 1 && courseLists.get(matches[0]!);
      const amount = language[1] ?? text.match(/^[\d.]+ credits?/)?.[0];
      if (!list || !amount) continue;
      // The appendix mixes languages even within one subject. Only a single
      // listed course worth the whole amount proves the language requirement.
      const codes = list.codes.filter((code) => (courseCreditWeight(code) ?? 0) >= parseFloat(amount));
      languageRoute = listedCredits(parseFloat(amount), codes);
      languageRoute.from.push({ kind: "pool", credits: null, description: language[0].slice(2) });
      text = text.slice(0, language.index);
    }
    const req = namedMinimum(clause, lists, clauses) ?? parseListRule(text, new Map(lists).set("list 0", below), clause.req);
    if (!req) continue;
    clause.req = languageRoute ? combine("oneOf", [req, languageRoute]) : req;
    clause.courses = [...new Set([...clause.courses, ...reqCodes(clause.req)])];
    clause.credits = creditsForClause(clause.req, prefix ?? clause.text);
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

/** A range asks for its smaller amount: "3.0 to 4.0 credits from any NMC courses". */
function lowerAmounts(text: string): string {
  return text.replace(
    /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:to|or|[-–—])\s*(\d+(?:\.\d+)?)(?=\s*(?:additional\s+)?credits?\b)/gi,
    (range, low: string, high: string) => (Number(low) < Number(high) ? low : range),
  );
}

const HALF_SOURCE = "[A-Z]{3,4}\\d{2,3}H\\d";
const HALVES_OR_YEAR_NOTE_RE = new RegExp(
  `(${HALF_SOURCE}) and (${HALF_SOURCE})\\s*\\(or ([A-Z]{3,4}\\d{2,3}Y\\d(?:\\s*/\\s*[A-Z]{3,4}\\d{2,3}Y\\d)*)\\s*\\)`,
  "g",
);
const OR_NOTE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE})\\s*\\(or (?:one of )?(${COURSE_CODE_SOURCE}(?:\\s*[,/]\\s*${COURSE_CODE_SOURCE})*)\\s*\\)`,
  "gi",
);

/**
 * Puts the subject code where the pool grammar looks for it and drops brackets
 * that only give advice. Used for parsing; the clause keeps its own wording.
 */
function plainSubjects(text: string): string {
  const name = "(?:(?!(?:in|from|credits?|levels?|courses?)\\b)[A-Za-z&/]+\\s+){1,5}";
  return text
    // The subject can be repeated on either side of its level.
    .replace(/\b([A-Z]{3}) ?([1-9]00[- ]level) \1 courses?\b/g, "$2 $1 courses")
    .replace(/\b(credits? in) [A-Za-z ,&-]+ courses \(i\.e\. ([A-Z]{3}) prefix classes\)/g, "$1 $2 courses")
    .replace(/^([\d.]+ credits?) [A-Z]{3} courses as designated by the program: /, "$1 from ")
    .replace(/\b([\d.]+) of these credits must be at\b/gi, "$1 credits must be at")
    // A shared subject and its joint designators apply to both levels.
    .replace(/\b([1-9]00)-level ([A-Z]{3}) courses (?:and\/or|or) ([1-9]00)-level courses(?= \(including )/g, "$1/$3-level $2 courses")
    // "1.5 credits, including at least a 0.5 credit at the PHY 400-level, from ..."
    // and "2.0 credits including at least 1.0 credit in BCH from: ...".
    .replace(/(\bincluding at least )(?:an? )?([\d.]+)( credits?) at the ([A-Z]{3}) ?([1-4]00)[- ]?level\b/g, "$1$2 $4$3 at the $5-level")
    .replace(/(\bcredits?,? including at least [\d.]+ credits?) in ([A-Z]{3}) from:/g, "$1 from $2 courses:")
    // "4.5 credits from the following, including at least 1.5 credits from Group A
    // and at least 1.5 credits from Group B: Group A - ...".
    .replace(/^([\d.]+ credits?) from the following, (including [^:]*\bGroup [^:]*): /i, "$1 ($2) from: ")
    // "2.5 credits from the following (…)": the bracket holds the whole rule.
    .replace(new RegExp(`\\(([\\d.]+ (?:additional )?credits[^()]*?\\bfrom the following[^()]*?)\\s*\\):?(?=[^()\\d]{0,40}${COURSE_CODE_SOURCE})`, "g"), ": $1:")
    .replace(/\b(at least [\d.]+ credits?) of which at the\b/g, "of which $1 at the")
    // "3.5 credits in WST courses from the list below, of which ... (including
    // 0.5 credit from A or B) C D E".
    .replace(new RegExp(`^([\\d.]+ (?:additional )?credits) in [A-Z]{3} courses from the list below, (of which [^()]+?)\\s*\\(including ([^()]+?)\\s*\\)\\s+(${COURSE_CODE_SOURCE}.*)$`), "$1, $2, from: $4; including $3")
    // "4.5 credits from FLM courses and/or from the courses listed below, of
    // which at least 2.5 credits must be at the C- or D-level: ENGB71H3 ...".
    .replace(/(\bcredits?) from ([A-Z]{3} courses) and\/or from the courses listed below\s*(,[^:]*): /, "$1$3, from: $2, ")
    // "1.5 credits, at the C- or D-level, in Finance (MGF) courses offered by
    // the Department of Management".
    .replace(/(\bcredits?), (?=at the )/g, "$1 ")
    // "Department for the Study of Religion courses carrying any of the following
    // designators: RLG, JAR" and "courses with a GER designator" name subjects.
    // After "with at least 1.5 credits from" they limit groups listed elsewhere.
    .replace(/(?<!with at least [\d.]+ (?:credits?|FCEs?) from (?:the following )?)\b(?:other )?(?:Department (?:of|for) (?:(?:the|of|[A-Z][a-z]+) )+)?courses (?:carrying|with) (?:(?:an?|the) ([A-Z]{3}(?:\/ ?[A-Z]{3})*) designator|any of the following designators: ([A-Z]{3}(?:, [A-Z]{3})*))\b/g, "$1$2 courses")
    .replace(new RegExp(`[.*\\s]*\\bNote: ((?:${COURSE_CODE_SOURCE}(?:\\s*,\\s*|\\s+and\\s+|\\s+or\\s+)?)+) cannot be (?:used|counted)[^.]*\\.?`, "g"), ", excluding $1.")
    // "in music history (HMU) or music theory (TMU)", "in Music (MUZ) courses".
    .replace(new RegExp(`(\\bcredits?\\s+(?:in|of|from)\\s+|\\blevel,?\\s+in\\s+)${name}\\(([A-Z]{3})\\)`, "g"), "$1$2")
    .replace(new RegExp(`\\b([A-Z]{3})\\s+(or|and|and/or)\\s+${name}\\(([A-Z]{3})\\)`, "g"), "$1 $2 $3")
    // "Strategy course (MGS)", "MAT (or APM) courses".
    .replace(/\b[A-Z][a-z]+ (courses?) \(([A-Z]{3})\)/g, "$2 $1")
    .replace(/\b([A-Z]{3}) \(or ([A-Z]{3})\)/g, "$1 or $2")
    // "CIN (or cross-listed courses) at the 200- and/or 300-level".
    .replace(
      /\b([A-Z]{3}) \((or [a-z-]+ courses)\)((?: at the [\w\s/+-]*?-?level\b(?: or (?:above|higher)\b)?)?)/g,
      "$1 courses$3, $2",
    )
    .replace(new RegExp(`\\(\\s*((?:${COURSE_CODE_SOURCE}[\\s,/]*(?:and\\s+)?)+)excluded\\s*\\)`, "g"), "(excluding $1)")
    .replace(/\(in addition to (?=[A-Z]{3}\d{3}[HY]\d\s*\))/g, "(excluding ")
    // "1.0 credit in 200-level FRE courses (FRE210H1, FRE245H1, ...)".
    .replace(new RegExp(`(\\bcredits? (?:in|from|of) [^,;:()]*\\bcourses?) \\(\\s*(${COURSE_CODE_SOURCE}(?:, ${COURSE_CODE_SOURCE})+)\\s*\\)`, "g"), "$1: $2")
    .replace(/\b([A-Z]{3}) \(St\. George\)/g, "$1")
    .replace(/\s*\((?:note:\s*)?some of these courses have prerequisites\)/gi, "")
    // "PSY201H1 (or one of ECO220Y1/ EEB225H1) and PSY202H1 (or one of ...)", but
    // "MAT135H1 and MAT136H1 (or MAT137Y1)" gives a year course for both halves.
    .replace(HALVES_OR_YEAR_NOTE_RE, "(($1 and $2)/ $3)")
    .replace(OR_NOTE_RE, (_, code: string, others: string) => `(${code}/ ${others.replace(/,/g, "/")})`)
    .replace(new RegExp(`\\(\\s*instead of ${COURSE_CODE_SOURCE}(?: and ${COURSE_CODE_SOURCE})*\\s*\\)`, "g"), "")
    // Every course already counts once.
    .replace(/\s*\(\*?\s*if not taken (?:for|in) [^()]*(?:above|section|list \d+)\s*\)/gi, "")
    .replace(/\bnot used to satisfy first[- ]year course requirements? (?=from\b)/gi, "")
    .replace(/\s*\((?:you\s+)?(?:cannot double[- ]count(?: courses)?|courses cannot be double[- ]counted)\)/gi, "")
    .replace(/\s*\bcannot include any courses already used above\.?/gi, "");
}

/** "At least 1.0 ANT credit must be at the 300 level" limits the courses that
 * other clauses count. It asks for no courses of its own. */
const RESTRICTION_RE = /^at least \d+(?:\.\d+)? [A-Z]{3} credits? must be\b/i;
const LIST_BELOW_RE = new RegExp(
  "^([\\d.]+ credits?) chosen from the (?:list below|following list)[.;]\\s+" +
    `((?:(?:at least )?[\\d.]+ credits? [^:]+?[.;]\\s+)+)([A-Z][a-z ]+: ${COURSE_CODE_SOURCE}.*)$`,
  "i",
);

/** "Students who complete the ... (ASIP) stream will also meet this requirement." */
const OTHER_WAY_RE =
  /^(.+?)\s*\.\s+(Students (?:who complete [^.]+ will also meet this requirement|may substitute with another [^.]+))\.?$/;
/** "The requirement for an integrative ... activity must be met by completing at
 * least one of the following: PCL297H1, ...": prose in front of one list. */
const MET_BY_RE =
  /^((?:[^:;.\d]+\. )?[^:;.\d]+? (?:must|may) be met by )(?:(participating in [^:;.\d]+?) or by )?completing ((?:at least )?one of the following[a-z -]*:.+)$/i;
/** "... A maximum of a 0.5 credit from A/ B may be used to fulfil this requirement",
 * "... *Note: only 0.5 credit of A can be counted towards the ... requirement". */
const CAPPED_RE = new RegExp(
  "^(.+?)(?:[\\s.*]*|, and )(?:\\bNote:\\s*only|\\bA maximum of|\\bUp to|\\bNo more than|\\bNot more than|\\bAt most)(?:\\s+(?:an?|one))?\\s+([\\d.]+)\\s+credits?\\s+(?:from|in|of)\\s+" +
    `(?:(?:[a-z]+\\s+){0,4}\\(?\\s*(${COURSE_CODE_SOURCE}(?:\\s*[,/]\\s*${COURSE_CODE_SOURCE})*)\\s*\\)?|([A-Z]{3}(?:\\s+or\\s+[A-Z]{3})*)(?:\\s+courses)?)\\s+(?:may|can)\\s+` +
    "(?:be\\s+used\\s+to\\s+fulfill?|(?:be\\s+(?:used|counted)|count)\\s+to(?:wards?)?)\\s+(?:this|the)\\b[^.()]*\\brequirement\\b\\s*(\\([^()]*\\))?\\.?$",
  "i",
);
/** "1.0 to 1.5 credits in at least two of the three following categories: (1) one
 * field course (0.5 credit) from A, B; (2) one seminar (0.5 credit) from C; ...". */
const CATEGORIES_RE =
  /^[\d.]+(?: to [\d.]+)? credits in at least (two|three) of the (?:three|four|five) following categories: \(1\) (.+?)(?: Sub-total = .+)?$/i;
const UP_TO_EACH_RE =
  /^([\d.]+) credits? including: Up to ([\d.]+) credits? from ([^:]+?) Up to ([\d.]+) credits? from ([^:]+)$/i;
/** "Additional 2.5 credits, of which a maximum 1.0 credit may be environmental
 * courses offered by ... The remainder must be selected from the following: ...". */
const REMAINDER_RE =
  /^((?:additional )?[\d.]+ credits?), of which (a maximum (?:of )?(?:[^.]|\.\d)+)\. The remainder must be selected from the following: (.+)$/i;
/** "1.0 credit each (total 2.0 credits) from two of the following three fields: a.
 * Comparative Politics - POL203Y5 or ...", "0.5 credit from each of the three
 * Thematic Clusters. Politics & Policy JSU237H1, ...". */
const EACH_FIELD_RE = new RegExp(
  "^([\\d.]+ credits?) (?:each (?:\\([^()]*\\) )?from (two|three) of the following (three|four|five)|" +
    `from each of the (two|three|four|five)) (?:[A-Z][a-z]+ )?(?:areas|clusters|fields|groups)[.:] (.*${COURSE_CODE_SOURCE}.*)$`,
  "i",
);

/** Splits the lists at their headings and asks for the amount from each of the
 * fields to pick. Null if the headings do not separate as many lists as stated. */
function parseEachField([, amount, picked, offered, all, lists]: RegExpMatchArray): ProgramReq | null {
  const size = NUMBER_WORDS.indexOf((offered ?? all)!.toLowerCase()) + 1;
  const fields = lists!.split(new RegExp(`(?:^|(?<=[\\s)]))(?:[a-e]\\.\\s+)?[A-Z][A-Za-z]+(?:[\\s,&]+[A-Za-z]+)*\\s*[-:]?\\s+(?=\\(?\\s*${COURSE_CODE_SOURCE})`));
  const parts = fields.slice(1).flatMap((field) => reparseClause(`${amount} from ${field}`) ?? []);
  if (parts.length !== size || parts.some((part) => part.kind !== "chooseCredits")) return null;
  if (picked) return fields[0]!.trim() ? null : pickCount(NUMBER_WORDS.indexOf(picked.toLowerCase()) + 1, parts);
  // "May substitute a 0.5 credit in this requirement from the list of ..."
  return combine("allOf", [...parts, { kind: "text", text: fields[0]!.trim() }]);
}

/** Reads the sentence after a choice that limits some of its courses. */
function parseCappedChoice(text: string): ProgramReq | null {
  const [, rule, most, codes = "", subjects = "", note = ""] = text.match(CAPPED_RE) ?? [];
  const choice = rule ? reparseClause(rule) : null;
  if (!choice) return null;
  const courses = extractCourseCodes(codes);
  const isCapped = (code: string): boolean =>
    courses.includes(code) || subjects.includes(courseSubject(code) ?? "?");
  // Of several choices, the last one that offers the most of those courses.
  const best = (choice.kind === "allOf" ? choice.items : [choice])
    .flatMap((item) => (item.kind === "chooseCredits" && !item.limit ? [{ item, codes: reqCodes(item).filter(isCapped) }] : []))
    .sort((a, b) => a.codes.length - b.codes.length).at(-1);
  const isOpen = best?.item.from.some((option) =>
    option.kind === "pool" && poolSubjects(option).some((subject) => subjects.includes(subject)));
  if (!best || isOpen || (subjects && !best.codes.length)) return null;
  const unlisted = courses.filter((code) => !best.codes.includes(code));
  best.item.from.push(...unlisted.map((code): ProgramReq => ({ kind: "course", code })));
  best.item.limit = { courses: subjects ? best.codes : courses, credits: Number(most) };
  return combine("allOf", [choice, { kind: "text", text: note }]);
}

const SELECTIONS_RE = new RegExp(`^(${NUMBER_WORDS.join("|")}) of the following selections:\\s*(\\d.+)$`, "i");

/** Work terms are counted by course, even when the transcript assigns no credit. */
const WORK_TERMS_RE = new RegExp(
  "^(?:Co-op Work Term Courses: )?(?:In addition, )?[Ss]tudents must complete " +
    `(?:(${COURSE_CODE_SOURCE})(?: [:–-] [A-Z][a-z]+ Co-op Work Term \\d+)? and )?` +
    "at least (one|two|three) of the following co-op work term courses: (.+)$",
);

function parseWorkTerms(text: string): ProgramReq | null {
  const title = / [:–-] [A-Z][a-z]+ Co-op Work Term(?: \d+)?/g;
  if (/^Students must complete: /.test(text) && text.match(title)) {
    const codes = text.slice("Students must complete: ".length).replace(title, "").split(/[,\s]+/);
    if (codes.every((code) => COURSE_CODE_ANCHORED.test(code))) {
      return combine("allOf", codes.map((code) => ({ kind: "course", code })));
    }
  }
  const match = text.match(WORK_TERMS_RE);
  if (!match) return null;
  const [, fixed, number, list] = match;
  const count = NUMBER_WORDS.indexOf(number!) + 1;
  // A second attempt at a required placement cannot be proved by one code.
  const options = list!.replace(title, "");
  const repeat = options.match(/ \S+ \(in addition to the required [a-z]+ co-op work term listed above\)$/);
  const plain = options.slice(0, repeat?.index);
  const codes = [...new Set(plain.split(/[,\s]+/))];
  if (!codes.every((code) => COURSE_CODE_ANCHORED.test(code))) return null;
  const choice = pickWholeOptions(codes.map((code) => ({ kind: "course", code })), count);
  if (!choice) return null;
  const extra = repeat ? combine("oneOf", [choice, { kind: "text", text: repeat[0].trim() }]) : choice;
  return fixed ? combine("allOf", [{ kind: "course", code: fixed }, extra]) : extra;
}

/** "2.5 credits from electives in ..., of which 1.5 must be completed
 * from X courses: X courses: A; B; C ... Y courses: D; E". */
const ELECTIVE_LISTS_RE = new RegExp(
  "^([\\d.]+) credits from electives in [a-z ,]+, of which at least ([\\d.]+) credits? must be completed " +
    "from ([a-z ]+ courses): \\3\\s*:\\s*" +
    `((?:${COURSE_CODE_SOURCE}[ ,;]*)+)[a-z ,]+ courses:\\s*(.+)$`, "i",
);

function parseElectiveLists(text: string): ProgramReq | null {
  const [, total, minimum, , required, others] = text.match(ELECTIVE_LISTS_RE) ?? [];
  if (!required || !others || Number(total) <= Number(minimum)) return null;
  const first = reparseClause(`${minimum} credits from: ${required}`);
  const rest = reparseClause(`${round2(Number(total) - Number(minimum))} credits from: ${required}; ${others}`);
  if (first?.kind !== "chooseCredits" || rest?.kind !== "chooseCredits" || containsTextLeaf(rest)) return null;
  return combine("allOf", [first, rest]);
}

/** "One of the following languages: Estonian: ... Finnish: ..." offers
 * a choice within one heading. Different languages can share a subject code. */
function parseLanguageOptions(text: string): ProgramReq | null {
  const [, amount, alternative, list] = text.match(
    /^([\d.]+) credits? from one (?:of )?the following languages(?:, or ([^:]+))?: (.+)$/,
  ) ?? [];
  if (!list) return null;
  const groups = list.split(/(?:^| )([A-Z][a-z]+(?:,? (?:and )?[A-Z][a-z]+)*): /);
  if (groups[0] || groups.length < 5) return null;

  const choices: ProgramReq[] = [];
  for (let i = 1; i < groups.length; i += 2) {
    const courses = groups[i + 1]!;
    const parsed = reparseClause(`${amount} credits from: ${courses}`);
    if (parsed && !containsTextLeaf(parsed) && leastCredits(parsed) === Number(amount) &&
        extractCourseCodes(courses).reduce((sum, code) => sum + (courseCreditWeight(code) ?? 0), 0) >= Number(amount)) {
      choices.push(parsed.kind === "chooseCredits" ? wholeSetsOrCourses(parsed.from, parsed.credits) ?? parsed : parsed);
    } else {
      choices.push({ kind: "text", text: `${groups[i]}: ${courses}` });
    }
  }
  if (alternative) choices.push({ kind: "text", text: alternative });
  return combine("oneOf", choices);
}

/** Each bracket is a separate selection. The courses outside them remain
 * independent options, even when their titles run into the next bracket. */
function bracketedSelections(text: string): ProgramReq | null {
  const heading = text.match(/^([\d.]+) credits? from the following: (.*\[one of the following: .+)$/i);
  if (!heading) return null;
  const from: ProgramReq[] = [];
  const parts = heading[2]!.split(/\[one of the following: ([^[\]]+)\]/i);
  for (const [index, part] of parts.entries()) {
    const list = part.trim();
    if (!list) continue;
    const bracket = index % 2 === 1;
    const pool = bracket && parseCoursePool(list);
    if (pool && namesSubject(pool)) {
      from.push({ ...pool, singleCourse: true });
      continue;
    }
    const codes = extractCourseCodes(list);
    if (!codes.length || /[[\]]/.test(list) || TITLE_CONDITION_RE.test(list.replace(COURSE_CODE_GLOBAL, ""))) {
      return { kind: "text", text };
    }
    const items = codes.map((code): ProgramReq => ({ kind: "course", code }));
    if (bracket) from.push(combine("oneOf", items));
    else from.push(...items);
  }
  return { kind: "chooseCredits", credits: Number(heading[1]), from };
}

/** "Any C or D-level ... courses, excluding ..., 1.0 credit must be STA
 * courses." Reserve the specified subject first within the eligible pool. */
function subjectShare(text: string): ProgramReq | null {
  const share = text.match(/(?:^| and )([\d.]+) credits? from the following(?: \(\*\))?: (Any .+?),\s*([\d.]+) credits? must be ([A-Z]{3}) courses\.?(?: \(\*\) Some of the courses on this list have prerequisites .*)?$/);
  if (!share) return null;
  const pool = parseCoursePool(share[2]!.trim());
  const credits = Number(share[3]);
  const remaining = round2(Number(share[1]) - credits);
  const subject = share[4]!;
  if (!pool || !poolSubjects(pool).includes(subject) || remaining < 0) return { kind: "text", text };
  const items: ProgramReq[] = [];
  if (share.index) {
    // A bracket starts another required selection after the preceding title.
    const required = reparseClause(text.slice(0, share.index).replace(/ \[/g, " ; ["));
    if (!required) return { kind: "text", text };
    items.push(required);
  }
  const subset = { ...pool, credits, subject, description: share[3] + " credits must be " + subject + " courses" };
  delete subset.subjects;
  items.push(subset);
  if (remaining) items.push({ ...pool, credits: remaining });
  return combine("allOf", items);
}

/** Inline group headings delimit the courses for each minimum. The remainder
 * can come from either group, using courses the minimums didn't claim. */
function inlineDistribution(text: string): ProgramReq | null {
  const pair = text.match(/^([\d.]+) credits? from the following, including at least ([\d.]+) credits? from (Group [A-Z]) and at least ([\d.]+) credits? from (Group [A-Z]): \3 [–-] (.+) \5 [–-] (.+)$/);
  if (pair) {
    const [, total, a, , b, , first, second] = pair;
    const left = extractCourseCodes(first!);
    const right = extractCourseCodes(second!);
    const rest = Number(total) - Number(a) - Number(b);
    if (rest < 0 || !left.length || !right.length || /\b(?:permission|approval|excluding|except|must|only)\b/i.test(text)) {
      return { kind: "text", text };
    }
    const parts = [listedCredits(Number(a), left), listedCredits(Number(b), right)];
    if (rest) parts.push(listedCredits(rest, [...left, ...right]));
    return { kind: "allOf", items: parts };
  }
  const single = text.match(/^([\d.]+) credits? (at the \d00\+ level) \(at least ([\d.]+) credits? must be from (Group \d)\) from: \4: (.+?) Group \d: (.+)$/);
  if (!single) return null;
  const [, total, level, minimum, , first, second] = single;
  const subset = reparseClause(`${minimum} credits ${level} from: ${first}`);
  const rest = reparseClause(`${Number(total) - Number(minimum)} credits ${level} from: ${first}; ${second}`);
  return subset?.kind === "chooseCredits" && rest?.kind === "chooseCredits" &&
    !containsTextLeaf(subset) && !containsTextLeaf(rest)
    ? { kind: "allOf", items: [subset, rest] } : { kind: "text", text };
}

/** Rules whose options are more than courses: whole selections, lettered
 * options, or an activity that no course code stands for. */
function parsePickedOptions(text: string): ProgramReq | null {
  // "from the following D-level HLT courses, including at least one
  // *research-based course: ...". The marker follows each qualifying title.
  const marked = text.match(
    /^(\d+(?:\.\d+)?) credits? from the following (?:[^,:]+ courses, including|that includes) at least one (\*[^:]+): (.+)$/i,
  );
  if (marked) {
    const [, credits, marker, list] = marked;
    const codes = list!.match(COURSE_CODE_GLOBAL) ?? [];
    const titles = list!.split(COURSE_CODE_GLOBAL).slice(1);
    const from = codes.map((code): ProgramReq => ({ kind: "course", code }));
    const tagged = from.filter((_, index) => titles[index]!.includes(`(${marker})`));
    const subset: ProgramReq = tagged.length
      ? combine("oneOf", tagged)
      : { kind: "text", text: `including at least one ${marker}` };
    markAsSubset(subset);
    return combine("allOf", [{ kind: "chooseCredits", credits: Number(credits), from }, subset]);
  }
  // "Applications (1.5 credits at the C- or D-level, from the following): ..."
  // puts the whole choice in brackets. The heading adds no further condition.
  const titled = text.match(/^[A-Z][a-z]+ \(([\d.]+ credits? at the [A-D]- or [A-D]-level, from the following)\): (.+)$/);
  if (titled) return reparseClause(`${titled[1]}: ${titled[2]}`);
  const grouped = bracketedSelections(text) ?? subjectShare(text) ??
    parseWorkTerms(text) ?? parseElectiveLists(text) ?? parseLanguageOptions(text);
  if (grouped) return grouped;
  // "At least two of International Relations and/or Comparative Politics
  // (1.0 credit)": the slash belongs to the title, not to the requirements.
  const named = text.match(/^At least (one|two|three|four) of [A-Z][A-Za-z ]+ and\/or [A-Z][A-Za-z ]+ \(([\d.]+) credits?\): (.+)$/);
  if (named && extractCourseCodes(named[3]!).every((code) => courseCreditWeight(code) === 0.5) &&
      NUMBER_WORDS.indexOf(named[1]!) + 1 === Number(named[2]) * 2) {
    return reparseClause(`${named[2]} credits from: ${named[3]}`);
  }
  const other = text.match(OTHER_WAY_RE);
  const usual = other && COUNT_RE.test(other[1]!.replace(MET_BY_RE, "$3")) ? reparseClause(other[1]!) : null;
  if (other && usual && hasStructure(usual)) {
    return combine("oneOf", [usual, { kind: "text", text: other[2]! }]);
  }
  // "1.0 credit including: Up to 0.5 credit from A, B Up to 1.0 credit from C, D".
  const [, amount, most, limited, second, others] = text.match(UP_TO_EACH_RE) ?? [];
  if (amount && limited) {
    if (Number(second) < Number(amount) ||
        /\b(?:permission|approval|grade|unless|must)\b/i.test(text)) return { kind: "text", text };
    const pick = reparseClause(`${amount} credits from ${limited}, ${others}`);
    if (pick?.kind === "chooseCredits") {
      pick.limit = { courses: extractCourseCodes(limited), credits: Number(most) };
      return pick;
    }
  }
  const remainder = text.match(REMAINDER_RE);
  const main = remainder && reparseClause(`${remainder[1]} from ${remainder[3]}`);
  if (remainder && main?.kind === "chooseCredits") {
    main.from.push({ kind: "text", text: remainder[2]! });
    return main;
  }
  const categories = text.match(CATEGORIES_RE);
  if (categories) {
    const parts = categories[2]!.split(/;\s*(?:and\/or\s+)?\(\d\)\s*/)
      .map((part) => reparseClause(part.replace(/^one [a-z ]+ \(([\d.]+ credits?)\) from /i, "$1 from ")));
    const known = parts.filter((part) => part !== null && hasStructure(part)) as ProgramReq[];
    const picks = known.length === parts.length ? pickCount(NUMBER_WORDS.indexOf(categories[1]!.toLowerCase()) + 1, known) : null;
    return picks ?? { kind: "text", text };
  }
  const labelled = text.match(/^([A-Z][^:()\d]*) \([\d.]+ credits?\):\s*(.+)$/);
  const fields = (labelled?.[2] ?? text).match(EACH_FIELD_RE);
  if (fields) {
    const parts = parseEachField(fields);
    return parts ? combine("allOf", [{ kind: "text", text: labelled?.[1] ?? "" }, parts]) : { kind: "text", text };
  }
  const capped = parseCappedChoice(text);
  if (capped) return capped;
  const metBy = text.match(MET_BY_RE);
  if (metBy) {
    const courses = reparseClause(metBy[3]!);
    const activity: ProgramReq[] = metBy[2] ? [{ kind: "text", text: metBy[2] }] : [];
    const lead: ProgramReq = { kind: "text", text: `${metBy[1]}completing` };
    if (courses && hasStructure(courses)) return { kind: "allOf", items: [lead, combine("oneOf", [courses, ...activity])] };
  }
  // "Choose one of the options below: Option A: Immunology: (IMM341H1, ...".
  const [lead, ...lettered] = text.split(/\s*\bOption [A-Z]:\s*/);
  if (lettered.length > 1 && /^(?:choose )?one of the options below:?$/i.test(lead!)) {
    return combine("oneOf", lettered.flatMap((option) => reparseClause(option) ?? []));
  }
  const selections = text.match(SELECTIONS_RE);
  const parts = selections && reparseClause(selections[2]!);
  if (selections && parts?.kind === "allOf" && !parts.items.some((item) => item.kind !== "chooseCredits")) {
    return pickCount(NUMBER_WORDS.indexOf(selections[1]!.toLowerCase()) + 1, parts.items);
  }
  return null;
}

const PREREQUISITE_NOTES_RE = /\*+ Notes? \*+ .*?\bprerequisites\b.*$/i;
const RECOMMENDED_ASIDE_RE = /\s*[([]\s*((?:[^()[\]]|\([^()]*\))*?)\s+(?:is |are )?(?:(?:strongly|highly) )?recommended\.?\s*[)\]]/gi;

// Title case alone is insufficient. A capitalized condition still matters.
const COURSE_TITLE_SOURCE = "(?:[A-Z][A-Za-z'-]+|\\d{2}th)(?:[:,]? (?:[A-Z][A-Za-z'-]*|\\d{2}th|and|of|to|for|in|the|on|with|&)){0,14}";
const TITLE_CONDITION_RE = /\b(?:only|grade|permission|approval|required|minimum|maximum|must|transfer|or|not|years?|credits?|courses?|notes?|if|unless|recommended|standing|equivalent|consent|prerequisites?|restricted|completion|concurrent|placement|from|level|group|list|electives?|requirements?|including|either|one|two|three|four|plus|choose|take|additional|students?|substitute|exception|excluding|formerly)\b/i;
const POOL_ADVICE_RE = new RegExp(
  `(\\blevel courses?)\\s*,\\s*${CODE_LIST_SOURCE}\\s+(?:(?:is|are) )?(?:(?:strongly|highly) )?recommended\\.?$`, "i",
);
const BARE_TITLE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE}) (${COURSE_TITLE_SOURCE})\\b(?=\\s*(?:[*/;\\]]|\\.?$|(?:or |and )?\\(?${COURSE_CODE_SOURCE}))`, "g",
);
const TITLE_AFTER_CODE_RE = new RegExp(
  `(${COURSE_CODE_SOURCE})\\s*(?:\\(\\s*(${COURSE_TITLE_SOURCE})\\s*\\)|:\\s*(${COURSE_TITLE_SOURCE})(?=\\.?$|\\s+${COURSE_CODE_SOURCE}\\s*:))`, "g",
);

/** Remove only self-contained advice and titles. Keep alternatives such as
 * "(CHM151Y1 strongly recommended)/(CHM135H1 and CHM136H1)". */
function dropRecommended(text: string): string {
  text = text
    // Advice about preparation and enrolment is outside the preceding list.
    .replace(PREREQUISITE_NOTES_RE, "")
    .replace(/\s+Note: Students who wish to [^.]* should take .*?\bprerequisite for\b.*$/i, "")
    .replace(/\s+Note: Students enrolled in [^.]* cannot enroll in more than [\d.]+ [A-Z]{3}[A-D]-level courses\.?$/i, "")
    .replace(POOL_ADVICE_RE, "$1")
    // Numbered year subtotals can share either end of a row with its courses.
    .replace(/^year \d+ \([\d.]+ credits?\):?\s+(?=[A-Z]{3,4}\d{2,3}[HY]\d)/i, "")
    .replace(/([HY]\d)\s+year \d+ \([\d.]+ credits?\):?$/i, "$1")
    // A heading glued to the end of a course list. Leave a heading with its
    // own amount or any other condition intact.
    .replace(/(?<=[.)])\s+(?:First Year )?[A-Z]{3,4}\d{2,3}[HY]\d is recommended but not required\.?$/i, "")
    .replace(/([HY]\d[\s.)*\]]*)\b(?:first|second|third|fourth|early|upper|higher|later)(?: (?:and|or) (?:higher|fourth))? years?:?$/i, "$1")
    .replace(TITLE_AFTER_CODE_RE, (all, code: string, bracket: string, title: string) =>
      TITLE_CONDITION_RE.test(bracket ?? title) ? all : code)
    .replace(BARE_TITLE_RE, (all, code: string, title: string, start: number, source: string) => {
      // Counted lists use the titles to delimit consecutive options.
      if (/\bchoose \d+ from:/i.test(source)) return all;
      if (!code.endsWith("3") && !/^\s*(?:\/|\.?$)/.test(source.slice(start + all.length))) return all;
      if (TITLE_CONDITION_RE.test(title) || /\b[A-Z]{3,}\b|\b(?:and|of|for|as|in|to)$/.test(title)) return all;
      return code;
    })
    .replace(/([HY]\d)\s*\((?:statistics|genetics|plant or animal form and function\/environmental biology|(?:[a-z]+ (?:and )?)*biology|(?:History & Society|Art, Architecture, & Literature) courses)\)/g, "$1")
    .replace(/\s*\(strongly recommended to be taken in the first year, due to priority enrollment given to first-year students\)/gi, "")
    .replace(/\s*\(recommended (?:option|completion prior to \d(?:st|nd|rd|th) year)\)/gi, "")
    .replace(/\. It is strongly recommended that [A-Z]{4}\d{2}[HY]3 and [A-Z]{4}\d{2}[HY]3 be completed before the first work term\./gi, ".")
    .replace(/\s*\*The sequence [A-Z]{4}\d{2}[HY]3 and [A-Z]{4}\d{2}[HY]3 is recommended\. [A-Z]{4}\d{2}[HY]3 is the prerequisite for [A-Z]{4}\d{2}[HY]3\s*\.$/, "")
    .replace(/\s*\*?It is (?:highly )?recommended that students (?:obtain a TA-ship within the Department of [a-z ]+|in the [a-z ]+ program complete [a-z]{3}\d{3}[hy]1)\.?$/i, "")
    .replace(/\s*\. It is recommended that one course be in [a-z ]+ and the other in [a-z ]+, including (?:one half-course|(?:a )?\d\.\d credits?) in [a-z ]+\.$/i, "")
    .replace(/\s*\(\*\) (?:\(\*\) )?For students wishing to pursue graduate studies in [a-z ]+ it is recommended that [a-z]{4}\d{2}[hy]3 be chosen as one of these two courses\.$/i, "")
    // Courses mentioned as background for a recommendation are not choices.
    .replace(/\s*\*\s*\*Note\s*: We recommend students take [A-Z]{4}\d{2}[HY]3 and only consider (?!.*\b(?:must|permission|required|grade|approval)\b)[^.;]+\.(?: (?:Second|Third(?:\/Fourth)?) Year)?$/i, "")
    .replace(/\s*\(\s*recommended:\s*[A-Z]{3,4}\d{2,3}[HY]\d\s*\)/gi, "")
    .replace(/\s*\(should be taken in first year, enforced as a prerequisite for [A-Z]{3,4}\d{2,3}[HY]\d\s*\)/gi, "")
    .replace(/\s*; while either pair of courses is accepted, we strongly recommend \([^()]+\)\.?$/i, "")
    .replace(/\s*(?:Note:|\. For [A-Z]{3} programs,) \(\s*[A-Z]{3,4}\d{2,3}[HY]\d and [A-Z]{3,4}\d{2,3}[HY]\d\s*\) (?:- )?(?:Calculus )?for Life Sciences is highly recommended\.?$/i, "")
    .replace(/\s*\. It is recommended that (?:this course|one of these courses) be completed in the first year\.?$/i, "")
    .replace(/\s*\. It is (?:however )?recommended to include (?:at least )?[A-Z]{3,4}\d{2,3}[HY]\d(?:[\s,/]+(?:(?:and|or) )?[A-Z]{3,4}\d{2,3}[HY]\d)*\s*\.?$/, "")
    .replace(/\s*:\s*students are strongly recommended to complete this course in the [a-z ]+ semester of the [a-z]+ year\.?$/i, "")
    .replace(/\s+are required courses that students are recommended to take in second year \(their first year of registration in the program\)\.?$/i, "")
    .replace(/\s*\(\s*[A-Z]{3,4}\d{2,3}[HY]\d recommended for non-[A-Za-z -]+ majors\)/g, "")
    .replace(/\s+(?:strongly |highly )?recommended(?=\s*(?:\/|or\b))/gi, "");
  const tail = text.match(/\.\s+([^.;]+) (?:is|are) strongly recommended\)?\.$/i) ??
    text.match(/\s+(\(\s*[A-Z]{3,4}\d{2,3}[HY]\d\s*(?:,|and)\s*[A-Z]{3,4}\d{2,3}[HY]\d\s*\)(?:\s*\/\s*[A-Z]{3,4}\d{2,3}[HY]\d)+) is strongly recommended\)\.$/i);
  if (tail && !/\b(?:must|permission|required|grade|only|if|not)\b/i.test(tail[1]!) &&
      tail[1]!.match(COURSE_CODE_GLOBAL)?.every((code) => text.slice(0, tail.index).includes(code))) {
    text = text.slice(0, tail.index);
  }
  return text.replace(RECOMMENDED_ASIDE_RE, (aside: string, advice: string, start: number) => {
    const codes = advice.match(COURSE_CODE_GLOBAL) ?? [];
    const prefix = text.slice(0, start).trim();
    const listing = advice.replace(COURSE_CODE_GLOBAL, "").replace(/\b(?:the courses|and|or)\b/gi, "");
    return codes.length && prefix && !/[/(]$/.test(prefix) && !/[^\s,/;()]/.test(listing) &&
      !/^\s*(?:\/|or\b)/i.test(text.slice(start + aside.length)) ? "" : aside;
  });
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

/** The only named courses in this distribution rule are the ones with a cap.
 * Use their common designator only when it agrees with the department name. */
function cappedStudy(text: string): ProgramReq | null {
  const study = text.match(/^Additional credits in (\w+) (at the [A-D]-level or higher) \(([\d.]+) credits?\) (?:Of the \3 credits, (.+?)\. )?Supervised study \[[^\]]+\] or thesis \[[^\]]+\] courses may be used to fulfill a maximum of ([\d.]+) credits?\.?$/i);
  if (!study) return null;
  const [, name, level, amount, rule, cap] = study;
  const courses = extractCourseCodes(text);
  const subject = courseSubject(courses[0] ?? "");
  const pool = subject && parseCoursePool(subject + " courses " + level);
  if (!pool || !name!.toUpperCase().startsWith(subject!) || courses.some((code) => courseSubject(code) !== subject)) {
    return { kind: "text", text };
  }
  const choice: ProgramReq = {
    kind: "chooseCredits", credits: Number(amount), from: [pool], limit: { courses, credits: Number(cap) },
  };
  if (!rule) return choice;
  const match = matchMinimum(rule, false);
  return match?.len === rule.length ? addMinimum(choice, match.minimum) : { kind: "text", text };
}

function reparseClause(text: string): ProgramReq | null {
  text = withoutEnrolmentNotes(text);
  const alternative = conditionalAlternative(text, reparseClause) ?? trailingAlternative(text, reparseClause);
  if (alternative) return alternative;
  // Several years run together on some UTSC pages. A single choice
  // cannot stand in for those independent yearly requirements.
  if (/^(?:Program Requirements Total requirements: )?[\d.]+ credits?\b/.test(text) &&
      /\b[A-Z]{4}\d{2}[HY]3\b/.test(text) && /(?:First|Second|Third) Year(?: \([\d.]+ credits\))?: .+ (?:Second|Third|Third and Fourth|Fourth) Years?(?: \([\d.]+ credits\))?: /.test(text)) {
    return { kind: "text", text };
  }
  if (/^[\d.]+ credits? in [A-Za-z ]+ languages?: .*\bcomplementary elective courses \(optional\)/i.test(text)) {
    return { kind: "text", text };
  }
  // A stream heading prices the following compulsory halves and
  // electives together. Remove it only if those parts add up.
  const stream = text.match(/([\d.]+) credits from [A-Za-z ]+ Stream courses: ((?:[A-Z]{3}\d{3}H\d *; )+)and ([\d.]+) credits of any of the following:/);
  if (stream && extractCourseCodes(stream[2]!).length * 0.5 + Number(stream[3]) === Number(stream[1])) {
    return reparseClause(text.replace(stream[0], "; " + stream[2] + "and " + stream[3] + " credits of any of the following:"));
  }
  const inline = inlineDistribution(text);
  if (inline) return inline;
  // The course code cannot tell us which version the student took.
  if (/^industry-engaged version of\b/i.test(text)) return { kind: "text", text };
  if (/^\(note: the following requirements will apply for students enrolling in\b/i.test(text)) return { kind: "text", text };
  // A prerequisite for another course does not require both courses here.
  if (/\bis also strongly recommended [^.]+ and is required preparation for\b/i.test(text)) return { kind: "text", text };
  // A reference to another program's list does not enumerate the options.
  if (/\bcourses listed in requirement \d+ of the\b/i.test(text)) return { kind: "text", text };
  if (/^[Aa]dditional [a-z ]+ courses,? to a total of [\d.]+ credits?\b/.test(text)) return { kind: "text", text };
  // Keep the approved alternative together. Its codes and subjects are not
  // options in the unconditional list before it.
  const conditional = text.match(/,?\s+(or with permission of [^:]+: .+|or any [A-Z]{3} course with [^.]+ approved by .+|Note: [\d.]+ credits? from .+ based on suitability .+approval by .+|Note: A [^.]+ may also be used to meet this requirement\. Please contact .+ if you wish to request a substitution .+)$/i);
  if (conditional && /^[\d.]+ credits? from\b/i.test(text)) {
    const free = reparseClause(text.slice(0, conditional.index));
    if (free?.kind !== "chooseCredits" || !reqCodes(free).length) return { kind: "text", text };
    free.from.push({ kind: "text", text: conditional[1]! });
    return free;
  }
  const worded = dropRecommended(normalizeCreditUnits(normalizeCourseCodes(text.trim())))
    // "2.0 credits ... at least 1.0 ... and no more than 0.5 credit can be
    // from IRE courses: ..." is a single list with two constraints.
    .replace(/^([\d.]+ credits?) of electives chosen from the following courses below, of which at least ([\d.]+ credits?) must be at the 300- or 400-level and no more than ([\d.]+ credits?) can be from ([A-Z]{3}) courses: (.+)$/, "$1 including at least $2 at the 300/400-level, from $5. No more than $3 in $4 can be used towards this requirement.")
    .replace(/\s*\((?:environmental biology; )?cannot be substituted with [A-Z]{3,4}\d{2,3}[HY]\d(?: for this requirement)?\)/gi, "")
    // A seminar is any course in the stated pool apart from the exception.
    .replace(/^Seminars? in [A-Za-z ]+ at the [A-D]-level \(([\d.]+ credits?)\):? All ([A-Z]{3} [A-D]-level courses) are considered ["“]seminars,?["”],? with the exception of ([A-Z]{4}\d{2}[HY]3)\s*\.?$/i, "$1 from $2 excluding $3")
    .replace(/\. Additional courses [^.]*\bwill not count towards? your program:.*$/i, "")
    .replace(/;\s*Please note: [A-Z]{3,4}\d{2,3}[HY]\d environmental biology cannot be substituted with [A-Z]{3,4}\d{2,3}[HY]\d\s*\.?$/i, "")
    .replace(/\s*Please note:\s*[^.:]*\bwill not be accepted as substitutions\.?$/i, "")
    // ERMAJ1056: "2.0 credits to be chosen among ...: A, B ; C ; 1.5 credits". One
    // list, whose semicolons only separate departments, runs to the next amount.
    .replace(
      /\bcredits? to be chosen [^:;]*:.*?(?=;\s*\d+(?:\.\d+)? credits?\b|$)/gi,
      (list) => list.replace(/;/g, ","),
    )
    .replace(/\b(\d+\.\d) (?=from the following\b)/gi, "$1 credits ")
    // Year and topic share the same heading in Economics.
    .replace(/^(?:first|second|third|fourth)(?: and higher)? years? \([^()\d]+, ([\d.]+ credits?)\s*\)\s*:\s*/i, "")
    // "Core Courses (1.5 credits from): ..." and "Electives – 1.0 credit from: ...".
    .replace(/^[^()\d.;]{1,85} \(((?:at least )?[\d.]+ credits?) (?:as )?from(?: among)?(?: the following(?: list)?)?\s*\)\*?\s*:?\s+(?=[A-Z]{4}\d\d[HY]3\b)/i, "$1 from: ")
    .replace(/^[^()\d.;]{1,85} [-–] (?=[\d.]+ credits? from(?: the following)?: )/i, "")
    .replace(/^(?:foundations course|capstone course|in (?:first|second) year (?:or|and) higher) \([\d.]+ credits?\):\s*/i, "")
    .replace(/^(?:(?:certificate|(?:academic )?program) requirements )?students must complete (?:a total of )?(?=[\d.]+ credits? (?:at|in|from)\b)/i, "")
    // A permission-only alternative does not create another credit target.
    .replace(/\s+or another (?:\d+(?:\.\d+)? credits?|[HY]) course approved by\b.*$/i, "")
    // An inter-campus equivalent can be a pair of half courses.
    .replace(/^([A-Z]{3,4}\d{2,3}[HY]\d)\s*\(\s*note: we will also accept ([A-Z]{3,4}\d{2,3}[HY]\d) from UTM, or both of ([A-Z]{3,4}\d{2,3}[HY]\d) and ([A-Z]{3,4}\d{2,3}[HY]\d) together from UTSC(?:, in place of \1 for this requirement)?\)$/i, "$1 / $2 / ($3, $4)")
    .replace(/\s*\(\s*note:\s*[^()]*\b(?:cannot be used|is not acceptable)\b[^()]*\)/gi, "")
    .replace(/\s+NOTE:\s+.*\bare prerequisites for\b.*$/i, "")
    .replace(/^(?:one|two) \w+ courses? \(([\d.]+) credits?\), and no more, taken from /i, "$1 credits from ")
    // "Any course from JEG100H1, ... Methods Courses: All (1.0 credit) of GGR270H1, ...".
    .replace(/([HY]\d\b.*?)\ball \(([\d.]+ credits?)\) of (?=[A-Z]{3,4}\d{2,3}[HY]\d)/i, "$1at least $2 from ")
    .replace(/\ball \([\d.]+ credits?\) of (?=[A-Z]{3,4}\d{2,3}[HY]\d)/i, "")
    // "(4.0 POL credits) 4.0 POL credits."
    .replace(/^\(([\d.]+ (?:[A-Z]{3} )?credits?)\)\s+(?=\1\b)/, "")
    // "(4.0 credits, including at least 1.0 credit at the 300+ level) 4.0 credits from: ...".
    .replace(/^\(([\d.]+ credits?), (including [^()]*level)\)\s+\1 from:/, "$1, $2, from:")
    // "1.0 credit: Upper-year courses 1.0 credit from any ... LIN courses".
    .replace(/\b([\d.]+) credits?: [A-Z][a-z-]+(?: [a-z-]+){0,3} \1 credits? from\b/g, "$1 credits from")
    // "4.0 credits are required, of which 1.0 credit ...: 4.0 credits from A".
    .replace(/^(\d+(?:\.\d+)?) credits are required, (of which [^:]+): \1 credits from /i, "$1 credits, $2, from ");
  if (worded.length === 0) return null;
  // A clause we can't read is shown as the calendar words it.
  const trimmed = regroupOptions(worded);

  try {
    // In an all-required list the subject labels the list, not a further pool.
    const core = trimmed.match(/^([\d.]+) credits? (?:comprised )?of the following (?:core )?[A-Z]{3} courses, all of which are required: (.+)$/);
    if (core) {
      const list = reparseClause(core[2]!);
      return list && creditsForReq(list) === Number(core[1]) ? list : { kind: "text", text };
    }
    // "A / B * C will no longer be accepted ... past September 2027".
    // Eligibility for the time-limited substitute needs manual confirmation.
    const dated = trimmed.match(/^(.+?)\s*\*\s*([A-Z]{3,4}\d{2,3}[HY]\d will no longer be accepted .+)$/i);
    if (dated) {
      const main = reparseClause(dated[1]!);
      if (main) return combine("oneOf", [main, { kind: "text", text: dated[2]! }]);
    }
    // Keep commas inside the title as part of a single label.
    const title = trimmed.match(/^([^:()\d]{1,80}):\s*(\d+(?:\.\d+)?\s+.+)$/);
    if (title && !SELECTIONS_RE.test(trimmed)) {
      const body = reparseClause(title[2]!);
      if (body) return combine("allOf", [{ kind: "text", text: title[1]! }, body]);
    }
    // Course codes give the campus and subject, but not the offering department.
    // Keep that check mandatory even when the pool is one of several options.
    const department = trimmed.match(
      /(?:\([A-Z]{3}\)|\b[A-Z]{3}(?: [A-D]-[Ll]evel)?) courses? (offered by the (?:[A-Z][a-z]+ ){0,3}[Dd]epartment(?: of [A-Z][a-z]+)?\b)/,
    );
    if (department) {
      const check: ProgramReq = { kind: "text", text: department[1]! };
      markAsSubset(check);
      const included = trimmed.match(/\. Note: (?:that )?this includes [^()]+ courses \(([^()]+)\)\.?$/i);
      const body = reparseClause(trimmed.slice(0, included?.index).replace(" " + check.text, ""));
      if (body) {
        const general = combine("allOf", [body, check]);
        if (!included) return general;
        const codes = extractCourseCodes(included[1]!);
        const credits = creditsForReq(body);
        if (!credits || !codes.length || codes.some((code) => !requirementAccepts(body, code)) ||
            !new RegExp("^" + CODE_LIST_SOURCE + "$").test(included[1]!.trim())) {
          return general;
        }
        const from = codes.map((code): ProgramReq => ({ kind: "course", code }));
        return combine("oneOf", [{ kind: "chooseCredits", credits, from }, general]);
      }
    }
    // A remark to the student after a complete rule asks for nothing more. Keep
    // it with the options: it may allow courses the rule itself doesn't.
    const [, rule, remark] = trimmed.match(STUDENT_REMARK_RE) ?? [];
    const choice = asCreditChoice(rule ? reparseClause(rule) : null);
    if (choice) return { ...choice, from: [...choice.from, { kind: "text", text: remark! }] };
    const picked = cappedStudy(trimmed) ?? parsePickedOptions(trimmed);
    if (picked) return picked;
    const total = trimmed.match(TOTAL_LEAD_RE);
    const body = total && reparseClause(total[3]!);
    if (total && body && body.kind !== "text") {
      const isRestated = /are required[.:]$/i.test(total[1]!) && creditsForReq(body) === Number(total[2]);
      return isRestated ? body : combine("allOf", [{ kind: "text", text: total[1]! }, body]);
    }
    // "4.5 credits chosen from the list below. At least 2.5 credits must be at
    // the 300+ level. Second year courses: RLG205H1, ...".
    const listed = trimmed.match(LIST_BELOW_RE);
    if (listed) {
      const [, amount, rules, list] = listed;
      const choice = reparseClause(`${amount} from ${list}`);
      if (choice && creditsForReq(choice) !== null) {
        return rules!.split(/[.;]\s+/).filter(Boolean).reduce((req, rule) => {
          const minimum = matchMinimum(rule, false);
          if (minimum?.len === rule.length) return addMinimum(req, minimum.minimum);
          return combine("allOf", [req, { kind: "text", text: rule }]);
        }, choice);
      }
    }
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
    const subtotal = trimmed.match(/^(\d+(?:\.\d+)?) credits?(?: are required from the following list)?: (.+;.+)$/i);
    if (subtotal) {
      const groups = new ReqParser(subtotal[2]!).parseSequence();
      if (creditsForReq(groups) === Number(subtotal[1])) return groups;
    }
    if (/\bor else\b/i.test(trimmed) || RESTRICTION_RE.test(trimmed)) return { kind: "text", text: worded };
    // "2.0 to 2.5 credits from A, B/(C, D)": every group is needed when they add
    // up to either amount.
    const range = trimmed.match(/^\d+(?:\.\d+)? (?:to|[-–]) (\d+(?:\.\d+)?) (credits? from [^:]+)$/i);
    const whole = range && reparseClause(`${range[1]} ${range[2]}`);
    if (whole && namesCourses(whole) && leastCredits(whole) === Number(range[1])) return whole;
    const plain = plainSubjects(lowerAmounts(trimmed));
    // "1.0 credit from A and 0.5 credit from B, OR 0.5 credit from A and ...".
    // "students have two options: Complete 3.5 credits in GAS or Complete ...".
    const options = plain.match(/^[^:]*\boptions: Complete (.+)$/);
    const choices = options
      ? options[1]!.split(/ or Complete (?=\d)/)
      : plain.split(/, OR (?=\d+(?:\.\d+)? credits?\b)/);
    if (choices.length > 1 && (options || choices.every((choice) => /^\d.* and \d/.test(choice)))) {
      return combine("oneOf", choices.map((choice) => new ReqParser(choice).parseSequence()));
    }
    const parsed = new ReqParser(
      plain.replace(COURSE_NOTE_RE, "$1$2 ").replace(COUNTED_CREDITS_RE, "$1 credits "),
      !ALTERNATIVE_QUANTITIES_RE.test(plain),
    ).parseSequence();
    const req = settleTotals(settleSubsets(parsed), plain.split(COURSE_CODE_IN_TEXT)[0]!.match(CHOICE_RE)?.[0]) ?? { kind: "text", text: worded };
    if (req.kind === "text" && req.text.trim().length === 0) {
      return { kind: "text", text: worded };
    }
    return hasStructure(req) ? describeAmounts(req) : { kind: "text", text: worded };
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
  /** A transcript-dependent rule to show in place of the printed default. */
  effectiveReq?: ProgramReq;
  status: ClauseStatus;
  earnedCredits: number;
  requiredCredits: number | null;
  matchedCourses: string[];
  /** Persist this key for manual checks. The progress lookup key is positional. */
  overrideKey: string;
  /** True when the user manually marked this clause satisfied. */
  manual: boolean;
  /** Supporting course counts, even when the row still needs confirmation. */
  evidence?: { text: string; warning?: boolean };
}

export interface ProgramProgress {
  /** Separate confirmation when the checklist cannot price every requirement. */
  creditConfirmation?: { overrideKey: string; counted: number; confirmed: boolean };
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

/**
 * The key each row's manual check is saved under, by the row's position.
 *
 * Engineering checks are bound to the exact requirement and term, with separate
 * slots for repeated rows such as two free electives, so one can never end up on
 * another rule. Other calendars save the position itself. Either way a refresh
 * can set `checkKey` to the key a requirement had before.
 */
export function programCheckKeys(program: DegreeProgram): Map<string, string> {
  const slots = isEngineeringProgram(program.id) ? new Map<string, number>() : null;
  const keys = new Map<string, string>();
  program.completion?.sections.forEach((section, sectionIndex) => {
    section.clauses.forEach(({ checkKey, ...clause }, clauseIndex) => {
      const position = programClauseKey(sectionIndex, clauseIndex);
      let own = position;
      if (slots) {
        const identity = JSON.stringify([section.label, clause]);
        const slot = slots.get(identity) ?? 0;
        slots.set(identity, slot + 1);
        own = compactEngineeringCheck(`ae:${slot}:${identity}`);
      }
      keys.set(position, checkKey ?? own);
    });
  });
  return keys;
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

function isUtscCourse(code: string): boolean {
  return /^[A-Z]{3}[A-D]\d{2}[HY]3$/.test(code);
}

function poolAccepts(pool: PoolSpec, code: string): boolean {
  const other = pool.otherCampuses?.[courseSubject(code) ?? ""];
  if (pool.campus && !code.endsWith(pool.campus) && !other?.some((digit) => code.endsWith(digit))) return false;
  if (pool.halfCoursesOnly && !/H\d$/.test(code)) return false;
  if (pool.utscLevel && !isUtscCourse(code)) return false;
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
  const status = claimReq(req, state, completed, req.kind === "pool" ? req.maxCredits ?? cap : cap);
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
      if (node.minimums || node.limit || node.minCourses) {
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
      const initialCount = state.claimed.length;
      const included = creditsOf(inside, completed);
      const need = round2(credits - included);
      const room = round2((node.maxCredits ?? credits) - included);
      const candidates = [...state.available]
        .filter((code) => poolAccepts(node, code))
        // Preserve higher-level courses for more restrictive requirements.
        .sort((a, b) => (courseLevel(a) ?? 0) - (courseLevel(b) ?? 0) || a.localeCompare(b));
      claimBestFit(
        candidates,
        (code) => weightOf(code, completed),
        (code, codeLimit) => {
          if (!node.singleCourse || state.earned === start) takeCourse(node, code, state, completed, codeLimit);
        },
        state,
        Math.min(cap ?? Infinity, round2(start + room)),
      );
      // A full-year elective can reach the credit target before the
      // required number of distinct courses. Reserve additional matches
      // for that count, while respecting the original credit ceiling.
      const minimum = node.minCourses ?? 0;
      const count = () => inside.length + state.claimed.length - initialCount;
      if (count() < minimum) {
        for (const code of candidates) {
          if (count() >= minimum) break;
          if (weightOf(code, completed) > 0) takeCourse(node, code, state, completed, null);
        }
      }
      state.earned = Math.min(state.earned, round2(start + Math.max(0, room)));
      if (round2(state.earned - start) >= need && count() >= minimum) return "met";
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

/** The annual elective table pairs two term lists, each with a second
 * option allowing one outside elective. A half-year thesis may be on both
 * lists. Reserve it for Winter in a second trial, independently of which
 * term needs an outside elective offered in both. The full-year alternative
 * already has a separate branch with one fewer slot in each term. */
function claimTermPair(
  items: readonly ProgramReq[],
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
): ClaimStatus | undefined {
  const [fall, winter, year] = items;
  if (items.length > 3 || (year && year.kind !== "course") ||
      fall?.kind !== "oneOf" || winter?.kind !== "oneOf") return;
  if (fall.items.length !== 2 || winter.items.length !== 2 ||
      fall.items[0]?.kind !== "chooseCredits" || winter.items[0]?.kind !== "chooseCredits") return;
  const first = fall.items[1];
  const second = winter.items[1];
  if (first?.kind !== "chooseCredits" || !first.limit ||
      second?.kind !== "chooseCredits" || !second.limit) return;
  const shared = [...state.available].filter((code) =>
    matchingOption(first, code) && matchingOption(second, code));
  if (!shared.length) return;
  const outside = first.limit.courses;
  const named = shared.filter((code) => !outside.includes(code));
  const extra = shared.filter((code) => outside.includes(code));
  const reservations: string[][] = [[]];
  if (named.length) reservations.push(named);
  if (extra.length) reservations.push(...reservations.map((codes) => [...codes, ...extra]));

  let best: ClaimState | undefined;
  let status: ClaimStatus = "unmet";
  for (const reserved of reservations) {
    const trial = forkState(state);
    for (const code of reserved) trial.available.delete(code);
    const results = [claimReq(fall, trial, completed, cap)];
    for (const code of reserved) trial.available.add(code);
    results.push(claimReq(winter, trial, completed, cap));
    if (year) results.push(claimReq(year, trial, completed, cap));
    const result = results.every((s) => s === "met") ? "met" : trial.claimed.length ? "partial" : "unmet";
    if (!best || result === "met" || trial.earned > best.earned) {
      best = trial;
      status = result;
    }
    if (status === "met") break;
  }
  if (best) keepTrial(state, best);
  return status;
}

function claimEvery(
  items: readonly ProgramReq[],
  state: ClaimState,
  completed: Readonly<Record<string, number | null>>,
  cap: number | null,
): ClaimStatus {
  const terms = claimTermPair(items, state, completed, cap);
  if (terms) return terms;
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

/** Cross-listed codes remain a single option when a minimum and the
 * remaining credits draw on the same list. */
function claimedAlternative(item: ProgramReq, state: ClaimState): boolean {
  return item.kind === "oneOf" && item.items.every((option) => option.kind === "course") &&
    state.claimed.some((code) => requirementAccepts(item, code));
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
    : from.filter((item) => !claimedAlternative(item, state));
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
  type AtLevel = { level: number; credits: number; utscLevel: boolean };
  const levelOfCourse = (code: string) => ({ level: courseLevel(code) ?? 0, utscLevel: isUtscCourse(code) });
  const sum = (parts: readonly AtLevel[]): number =>
    parts.reduce((total, part) => round2(total + part.credits), 0);
  const candidates = [...state.available].filter((code) => requirementAccepts(node, code)).sort();
  const isLimited = (code: string): boolean => !!node.limit &&
    (node.limit.courses.includes(code) || node.limit.courses.includes(courseSubject(code) ?? ""));
  let remaining = round2(
    (node.limit?.credits ?? Infinity) - creditsOf(inside.filter(isLimited), completed),
  );
  const counted: AtLevel[] = inside.map((code) => ({
    ...levelOfCourse(code), credits: weightOf(code, completed),
  }));
  const missing: AtLevel[] = [];

  // A year course can fill a level minimum in full, but can only occupy
  // one place in a counted list. Reserve the other places for other courses.
  const perCourse = node.minCourses ? node.credits / node.minCourses : Infinity;
  const targets = [...(node.minimums ?? []), { level: 0, credits: node.credits, exact: false }]
    .sort((a, b) => b.level - a.level || Number(b.exact ?? false) - Number(a.exact ?? false));
  for (const { level, credits, exact, utscLevel } of targets) {
    if (level === 0 && node.minCourses) {
      for (const part of counted) {
        state.earned -= Math.max(0, part.credits - perCourse);
        part.credits = Math.min(part.credits, perCourse);
      }
    }
    const applies = (part: Pick<AtLevel, "level" | "utscLevel">): boolean =>
      (!utscLevel || part.utscLevel) && (exact ? part.level === level : part.level >= level);
    const end = round2(cap - sum(missing));
    const wanted = round2(
      credits - sum(counted.filter(applies)) - sum(missing.filter(applies)),
    );
    const target = Math.min(end, round2(state.earned + wanted));
    claimBestFit(
      candidates.filter((code) =>
        state.available.has(code) && applies(levelOfCourse(code))),
      (code) => weightOf(code, completed),
      (code, bound) => {
        const limited = isLimited(code);
        if (limited && remaining <= 0) return;
        if (!node.from.some((item) => requirementAccepts(item, code) && !claimedAlternative(item, state))) return;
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
        if (level === 0) state.earned = Math.min(state.earned, before + perCourse);
        counted.push({ ...levelOfCourse(code), credits: round2(state.earned - before) });
      },
      state,
      target,
    );
    missing.push({ level, utscLevel: !!utscLevel, credits: Math.max(0, round2(target - state.earned)) });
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
      const creditsIn = (codes: readonly string[]): number =>
        round2(
          codes
            .filter((code) => countsFor(req, code))
            .reduce((sum, code) => sum + weightOf(code, completed), 0),
        );
      const credits = creditsIn(counted);
      if (req.maximum) {
        if (!settled || !counted.length) return "unknown";
        return credits <= req.credits ? "met" : "unmet";
      }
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
  adjusted?: true;
  overrideKey: string;
  sharedCourse?: ProgramClause["sharedCourse"];
  variableTotal?: true;
  coverageOf?: string[];
  req: ProgramReq;
  cap: number | null;
  /** A longer combination may satisfy a stated range for the same credit. */
  upper?: number;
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
 * Estimate flexibility from the curriculum, independent of the transcript.
 * Count courses named elsewhere that fit a pool. Use the target in half
 * credits as a floor for large pools with few or no named options.
 */
function narrowestFirst(entries: readonly Entry[]): Entry[] {
  const named = entries.map((entry) => reqCodes(entry.req));
  const courses = new Set(named.flat());
  const widths = new Map(entries.map((entry, index) => {
    const options = new Set(named[index]);
    if (!entry.explicit) {
      for (const code of courses) {
        if (!options.has(code) && matchingOption(entry.req, code)) options.add(code);
      }
    }
    return [entry, Math.max(options.size, (entry.cap ?? 0) * 2)];
  }));
  return [...entries].sort((a, b) =>
    Number(b.checkable) - Number(a.checkable) ||
    widths.get(a)! - widths.get(b)! ||
    (a.cap ?? Infinity) - (b.cap ?? Infinity));
}

/**
 * Decides which clause each completed course counts towards. Clauses are served
 * in the order given and each gets as much as it can. When a course it needs is
 * already taken, the clause holding it hands it over if another course would do
 * as well there, which may in turn free that one from a third clause. A clause
 * that stays open gives a course up without a replacement when that finishes the
 * other one and no credits are lost.
 *
 * One large pool can block several smaller ones at once. Also try serving
 * those first and compare the whole assignments before accepting a change.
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
  /** One holder per course, except for mandatory repeats and explicit sharing. */
  let holders = new Map<string, readonly Entry[]>();

  const isOpenTo = (entry: Entry, code: string): boolean => {
    const owners = shared.get(code);
    return (holders.get(code) ?? []).every((holder) =>
      holder === entry || (owners?.includes(holder) && owners.includes(entry)) ||
      (holder.sharedCourse?.code === code && entry.sharedCourse?.code === code));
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
    if (trade === "finishAtCost") {
      // A half course need not displace a full one that met the pool.
      // Discount only courses the pool actually gives back.
      const released = entry.req.kind === "pool"
        ? current.claimed.filter((code) => !next.claimed.includes(code))
        : [];
      if (openCreditsGained([...changes, [current, next]]) + creditsOf(released, completed) < 0) return undo();
    }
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
  const contested = (entry: Entry): boolean =>
    rankOf(most.get(entry)!) > rankOf(best.get(entry)!);
  if (entries.some(contested)) {
    const retry = serve(narrowestFirst(entries));
    let gained = 0;
    let credits = 0;
    for (const entry of entries) {
      const before = best.get(entry)!;
      const after = retry.get(entry)!;
      gained += Number(after.status === "met") - Number(before.status === "met");
      credits += Math.min(after.earned, entry.cap ?? Infinity) - Math.min(before.earned, entry.cap ?? Infinity);
    }
    if (gained >= 0 && round2(credits) >= 0) best = retry;
  }

  // One course at a time can't trade a Y course for two H courses, so give a
  // clause that is still open the first pick when no other clause suffers.
  for (const entry of entries) {
    const rank = rankOf(best.get(entry)!);
    if (!contested(entry)) continue;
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

  // A longer alternative can fill a cap before the last required part.
  // Try omitting each optional course once to make room for a shorter one.
  const free = new Set(codes);
  for (const claim of best.values()) for (const code of claim.claimed) free.delete(code);
  for (const [entry, original] of best) {
    if (entry.req.kind !== "allOf" || entry.cap === null || original.status === "met") continue;
    const spare = wanted.get(entry)!.filter((code) => free.has(code));
    if (!spare.length) continue;
    const required = mandatoryCourses(entry.req);
    let choice = original;
    for (const code of original.claimed) {
      if (required.includes(code)) continue;
      const trial = claimFrom(entry, [...original.claimed.filter((c) => c !== code), ...spare]);
      if (trial.earned >= choice.earned && isBetter(trial, choice)) choice = trial;
    }
    // Prefer the shorter combination when both are possible. A longer
    // alternative alone is sufficient if every part fits the printed range.
    if (choice.status !== "met" && entry.upper) {
      const available = new Set([...original.claimed, ...spare]);
      const longer = claimMatches(entry.req, available, completed, entry.upper);
      if (longer.status === "met" && longer.earned <= entry.upper) choice = longer;
    }
    best.set(entry, choice);
    for (const code of choice.claimed) free.delete(code);
  }
  return best;
}

/** A capstone and streams can compete with a fifth elective. Compare the
 * whole allocations, since choosing within that row alone can reopen another.
 * A manual check settles its row whichever curriculum is displayed. */
function allocateCurricula(
  entries: readonly Entry[],
  curriculum: Entry,
  completed: Readonly<Record<string, number | null>>,
  manualOverrides: ReadonlySet<string>,
  exclusive: readonly string[],
): Map<Entry, Claim> {
  if (curriculum.req.kind !== "oneOf") return allocateCourses(entries, completed);
  // A stream and a technical elective can exclude each other across rows.
  // Try keeping each in turn, since either may have a replacement.
  const taken = exclusive.filter((code) => code in completed);
  const transcripts = taken.length < 2 ? [completed] : taken.map((keep) =>
    Object.fromEntries(Object.entries(completed).filter(([code]) => code === keep || !taken.includes(code))));
  let best: Map<Entry, Claim> | undefined;
  let mostMet = -1;
  let mostCredits = -1;
  for (const req of curriculum.req.items) for (const available of transcripts) {
    const path = { ...curriculum, req };
    const claims = allocateCourses(entries.map((entry) => entry === curriculum ? path : entry), available);
    const chosen = claims.get(path)!;
    claims.delete(path);
    claims.set(curriculum, chosen);
    let met = 0;
    let credits = 0;
    for (const [entry, claim] of claims) {
      const confirmed = manualOverrides.has(entry.overrideKey);
      if (confirmed || claim.status === "met") met++;
      credits += confirmed && entry.cap !== null ? entry.cap : Math.min(entry.cap ?? Infinity, claim.earned);
    }
    // On an exact tie keep the curriculum row complete instead of
    // moving its elective to a different list and leaving this row empty.
    const completesPath = chosen.status === "met" && best?.get(curriculum)?.status !== "met";
    if (met > mostMet || (met === mostMet &&
        (credits > mostCredits || (credits === mostCredits && completesPath)))) {
      best = claims;
      mostMet = met;
      mostCredits = credits;
    }
  }
  return best ?? allocateCourses(entries, completed);
}

type CoverageMinimum = Extract<ProgramReq, { kind: "coverage" }>;

function minimums(req: ProgramReq): CoverageMinimum[] {
  if (req.kind === "coverage") return [req];
  return req.kind === "allOf" || req.kind === "oneOf" ? req.items.flatMap(minimums) : [];
}

function countsFor(minimum: CoverageMinimum, code: string): boolean {
  return minimum.courses?.includes(code) || poolAccepts(minimum, code);
}

/**
 * A full elective list can leave a required thesis or focus course unused.
 * Try replacing the other choices, one at a time, with unused courses from
 * the minimum. Re-run the whole clause so even a change of pathway must
 * still meet its terms. Coverage itself never takes a course.
 */
function improveCoverage(
  claims: Map<Entry, Claim>,
  entries: readonly Entry[],
  coverage: readonly Entry[],
  completed: Readonly<Record<string, number | null>>,
): void {
  const codes = Object.keys(completed).sort();
  // As in the final result, only the first row requiring a repeated course
  // gets its credit. A scoped rule can use only the rows it names.
  const owners = () => {
    const rows = new Map<string, string>();
    for (const entry of entries) {
      for (const code of claims.get(entry)!.claimed) {
        if (!rows.has(code)) rows.set(code, entry.key);
      }
    }
    return rows;
  };
  const counted = ({ coverageOf }: Entry, rows: Map<string, string>) =>
    [...rows.keys()].filter((code) => !coverageOf || coverageOf.includes(rows.get(code)!));
  const met = (req: ProgramReq, courses: string[]) =>
    judgeCoverage(req, courses, completed, true) === "met";
  let used = owners();
  for (const rule of coverage) {
    if (met(rule.req, counted(rule, used))) continue;
    for (const target of minimums(rule.req)) {
      if (met(rule.req, counted(rule, used))) break;
      if (met(target, counted(rule, used)) || (!target.maximum && !met(target, codes))) continue;
      // For a ceiling, trade a capped course for an unrestricted one.
      const eligible = (code: string) => target.maximum ? !countsFor(target, code) : countsFor(target, code);
      const towards = (rows: Map<string, string>) =>
        creditsOf(counted(rule, rows).filter((code) => countsFor(target, code)), completed)
        * (target.maximum ? -1 : 1);
      for (const [entry, original] of claims) {
        if (met(target, counted(rule, used))) break;
        if (rule.coverageOf && !rule.coverageOf.includes(entry.key)) continue;
        const options = codes.filter((code) =>
          eligible(code) && !used.has(code) && matchingOption(entry.req, code));
        if (!options.length) continue;
        // Even an eligible half course can displace a year course needed
        // for a minimum. Compare their full weights, independent of the cap.
        for (const remove of original.claimed) {
          const before = claims.get(entry)!;
          if (!before.claimed.includes(remove)) continue;
          // Otherwise best fit can simply choose another half course.
          const replacements = eligible(remove)
            ? options.filter((code) => weightOf(code, completed) > weightOf(remove, completed))
            : options;
          if (!replacements.length) continue;
          const available = new Set([...before.claimed, ...replacements]);
          available.delete(remove);
          const cap = entry.upper ?? entry.cap;
          let next = claimMatches(entry.req, available, completed, cap);
          // Replacing a year course may need a second half that counts
          // toward the list but not the minimum. Try one exact fit.
          if (next.earned < before.earned) {
            const gap = round2(before.earned - next.earned);
            const companion = codes.find((code) => !used.has(code) && !eligible(code) &&
              weightOf(code, completed) === gap && matchingOption(entry.req, code));
            if (companion) next = claimMatches(entry.req, new Set([...next.claimed, companion]), completed, cap);
          }
          if (rankOf(next) < rankOf(before) || next.earned < before.earned) continue;
          claims.set(entry, next);
          const trial = owners();
          // Keep each satisfied part of a compound minimum, even while
          // another part (for example, its 400-level minimum) is short.
          const lost = coverage.some((other) => {
            const parts = other.req.kind === "allOf" ? other.req.items : [other.req];
            const prior = counted(other, used);
            const after = counted(other, trial);
            return parts.some((part) => met(part, prior) && !met(part, after));
          });
          if (lost || towards(trial) <= towards(used)) {
            claims.set(entry, before);
            continue;
          }
          used = trial;
          if (met(target, counted(rule, used))) break;
        }
      }
    }
  }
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
 * order. Contested lists also get a pass with the narrowest first. Within a
 * clause, `claimMatches` takes one branch per `oneOf`, best fit under a cap, and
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
  options?: { includeAssignments?: boolean; engineeringCategory?: EngineeringCategory },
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

  const checkKeys = programCheckKeys(program);
  const entries: Entry[] = [];
  let curriculum: Entry | undefined;
  let freeElective: Entry | undefined;
  let exclusive: readonly string[] = [];
  const coverage: Entry[] = [];
  let totalClauses = 0;
  /** Credits contributed by overridden clauses that claim nothing at all. */
  let overrideCredits = 0;

  completion.sections.forEach((section, sectionIndex) => {
    section.clauses.forEach((clause, clauseIndex) => {
      if (clause.advisory) return;
      const key = programClauseKey(sectionIndex, clauseIndex);
      const overrideKey = clause.alternativeCheckKey && manualOverrides.has(clause.alternativeCheckKey)
        ? clause.alternativeCheckKey : checkKeys.get(key)!;
      totalClauses += 1;

      const original = clause.req;
      if (clause.creditRoute) {
        clause = applyCreditRoute(clause, (code) => code in completed && weightOf(code, completed) === 1);
      }
      const req = matchingGroupRule(clause, completed);
      if (req === null || clause.checkOnly) {
        const manual = manualOverrides.has(overrideKey);
        const codes = Object.keys(completed);
        const verified = typeof clause.checkOnly === "object"
          ? meetsSubjectBalance(clause.checkOnly, codes, courseSubject, (code) => weightOf(code, completed))
          : req && hasCoverage(req)
            ? minimums(req).every((limit) => codes.some((code) => countsFor(limit, code))) &&
              judgeCoverage(req, codes, completed, true) === "met"
            : req && evaluateRequirement(req, codes, completed) === "met";
        const earned = manual ? (clause.credits ?? 0) : 0;
        overrideCredits = round2(overrideCredits + earned);
        clauses[key] = {
          overrideKey,
          status: manual || verified ? "met" : "unknown",
          earnedCredits: earned,
          requiredCredits: clause.credits,
          matchedCourses: [],
          manual,
        };
        return;
      }

      const range = req.kind === "allOf" &&
        clause.text.match(/^(\d+(?:\.\d+)?)\s*(?:to|[-–—])\s*(\d+(?:\.\d+)?) credits? from /i);
      const upper = range && Number(range[1]) === clause.credits && (clause.variableTotal || namesCourses(req))
        ? Number(range[2]) : undefined;
      const shared = clause.sharedCourse;
      const canShare = shared && (shared.without
        ? !(shared.without in completed) && weightOf(shared.code, completed) === 0.5
        : weightOf(shared.code, completed) === 1);
      const entry: Entry = {
        key,
        overrideKey,
        ...(canShare && { sharedCourse: shared }),
        ...(clause.variableTotal && { variableTotal: true }),
        ...(clause.coverageOf && { coverageOf: clause.coverageOf }),
        req,
        cap: clause.credits,
        ...(upper && { upper }),
        explicit: !reqHasPool(req),
        checkable: isCheckable(req, clause.credits),
      };
      // A short entry route leaves a larger balance for the final elective
      // pool. An independent range without a running total keeps both bounds.
      if (req.kind === "pool" && req.maxCredits && req.credits && completion.totalCredits &&
          /^Additional .* to a total of /.test(clause.text)) {
        const core = allocateCourses(entries, completed);
        const counted = new Set([...core.values()].flatMap((claim) => claim.claimed));
        const balance = round2(completion.totalCredits - creditsOf([...counted], completed));
        const credits = Math.max(req.credits, Math.min(balance, req.maxCredits));
        entry.req = { kind: "chooseCredits", credits, from: [req] };
        entry.cap = credits;
      }
      if (entry.req !== original) entry.adjusted = true;
      // Reserve kernel and technical courses first. The free elective can
      // use a spare ECE course or, failing that, a fifth CS/HSS course.
      if (key === completion.engineeringElectives?.free) {
        freeElective = entry;
        return;
      }
      (hasCoverage(req) ? coverage : entries).push(entry);
      if (req.kind === "oneOf" && /^Old curriculum: .*New curriculum:/i.test(clause.text)) {
        curriculum = entry;
      } else if (req.kind === "text" && /^Students may take only one of /i.test(clause.text)) {
        // Still require confirmation, since the rule also applies to unused courses.
        exclusive = clause.courses;
      }
    });
  });

  let earnedCredits = overrideCredits;
  let totalCredits = completion.totalCredits;

  const ordered = [...entries].sort((a, b) =>
    Number(b.checkable) - Number(a.checkable) || Number(b.explicit) - Number(a.explicit));
  const claims = curriculum
    ? allocateCurricula(ordered, curriculum, completed, manualOverrides, exclusive)
    : allocateCourses(ordered, completed);
  if (coverage.length) {
    // Once permission is confirmed, the no-substitution alternative no
    // longer has to survive a swap. The course list still enforces its cap.
    const active = coverage.filter(({ req, overrideKey }) =>
      !(manualOverrides.has(overrideKey) && req.kind === "oneOf" && req.items.some((item) => item.kind === "text")));
    improveCoverage(claims, entries, active, completed);
  }
  /** Courses two clauses require are credited to the first one. */
  const credited = new Set<string>();

  if (freeElective) entries.push(freeElective);
  for (const entry of entries) {
    const available = entry === freeElective
      ? Object.keys(completed).filter((code) => !credited.has(code)).sort()
      : claims.get(entry)!.claimed;
    const { claimed, earned, status } = claimMatches(
      entry.req, new Set(available), completed, entry.upper ?? entry.cap, assignments,
    );
    const shared = entry.sharedCourse;
    // Both halves of a split year course earn credit. Record its code
    // only once so that coverage rules still count one course.
    const split = shared && !shared.without ? shared.code : undefined;
    const repeated = claimed.filter((code) => credited.has(code) && code !== split);
    const matchedCourses = claimed.filter((code) => !credited.has(code));
    for (const code of claimed) credited.add(code);

    // Use the alternative total only when this allocation actually took
    // the longer combination or used the accelerated course in both slots.
    const longer = entry.variableTotal && entry.upper && earned === entry.upper && status === "met";
    const cap = longer ? entry.upper! : entry.cap;
    const waiver = shared?.without && repeated.includes(shared.code) ? 0.5 : 0;
    const required = cap === null ? null : cap - waiver;
    if (totalCredits !== null && required !== null && entry.cap !== null) {
      totalCredits += required - entry.cap;
    }
    // A single Y course may overshoot a 0.5-credit clause; the clause is
    // still only worth what it is worth.
    const worth = entry.req.kind === "pool" ? entry.req.maxCredits ?? cap : cap;
    let clauseEarned = Math.max(
      0,
      round2(Math.min(earned, worth ?? Infinity) - creditsOf(repeated, completed)),
    );

    const manual = manualOverrides.has(entry.overrideKey);
    // A tick confirms the whole row. It cannot identify the alternative
    // the student used, so keep its courses reserved and top up only the gap.
    if (manual && required !== null) {
      clauseEarned = Math.max(clauseEarned, required);
    }

    earnedCredits = round2(earnedCredits + clauseEarned);

    clauses[entry.key] = {
      overrideKey: entry.overrideKey,
      ...(entry.adjusted && { effectiveReq: entry.req }),
      status: manual ? "met" : clauseStatus(status),
      earnedCredits: clauseEarned,
      requiredCredits: required,
      matchedCourses,
      manual,
    };
  }

  if (coverage.length > 0) {
    const all = Object.values(clauses);
    for (const { key, overrideKey, req, coverageOf } of coverage) {
      const claims = coverageOf ? coverageOf.flatMap((k) => clauses[k] ?? []) : all;
      const counted = claims.flatMap((clause) => clause.matchedCourses);
      const settled = claims.every((clause) => clause.status !== "unknown" && !clause.manual);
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

  if (completion.engineeringElectives) {
    const added = applyEngineeringElectives(completion.engineeringElectives, clauses, completed, options?.engineeringCategory);
    earnedCredits = round2(earnedCredits + added);
  }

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

  // A manual check on an unpriced row cannot establish the remaining amount.
  // Let the student verify the calendar total independently, only once every
  // other rule is met. Bind this to the source and the actual gap, not a row.
  let creditConfirmation: ProgramProgress["creditConfirmation"];
  if (totalCredits !== null && earnedCredits < totalCredits && metClauses === totalClauses &&
      !isEngineeringProgram(program.id) && Object.values(clauses).some((row) => row.manual)) {
    const evidence = JSON.stringify([completion.rawHtml, totalCredits, earnedCredits]);
    const digest = sha256(new TextEncoder().encode(evidence));
    const overrideKey = "total:" + bytesToHex(digest.subarray(0, 16));
    const confirmed = manualOverrides.has(overrideKey);
    creditConfirmation = { overrideKey, counted: earnedCredits, confirmed };
    if (confirmed) earnedCredits = totalCredits;
  }

  // A clause of unknown worth can supply the whole total on its own. The
  // program is only finished once every clause is.
  const mostPercent = metClauses === totalClauses ? 100 : 99;

  return {
    ...(assignments && { assignments }),
    ...(creditConfirmation && { creditConfirmation }),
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
