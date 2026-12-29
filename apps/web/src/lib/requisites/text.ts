import { courseCreditWeight, courseSubject } from "@better-ttb/shared";

import type { RequisiteContext } from "./ast";
import { CODE, CODE_LIST } from "./codes";
import { EVERY_EQUIVALENT, protectProse, startsRule } from "./patterns";

/** Turns calendar HTML into plain lines, with typing slips around codes repaired. */

const BLOCK_TAG = /<\/?(?:p|div|li|ul|ol|br|h\d|table|tr|td)\b[^>]*>/gi;

/** A line of its own where a list closes, so that the paragraph after it is not read as one more item. */
export const LIST_END = "\u0004";

/**
 * One line of text per paragraph, list item or line break. Other tags are
 * dropped without adding a space, because some sit inside a course code.
 */
export function htmlToLines(html: string | null | undefined, markListEnds = false): string[] {
  if (html === null || html === undefined) return [];

  return String(html)
    .replace(/\r?\n/g, " ")
    .replace(/<\/(?:ul|ol)>/gi, markListEnds ? `\n${LIST_END}\n` : "\n")
    .replace(BLOCK_TAG, "\n")
    .replace(/<[^>]+>/g, "")
    // "STA215H5 *STA215H5 will no longer be accepted" adds a footnote
    .replace(/\s\*(?=[A-Z])/g, "\n*")
    .split("\n")
    .map((line) => repairTypos(decodeEntities(line).replace(/[\s\u200b]+/g, " ").trim()))
    .filter((line) => line.length > 0);
}

/**
 * Slips that would otherwise leave a scrap of text inside a list of courses.
 * Only the spacing and stray marks change. A missing suffix is never guessed.
 */
function repairTypos(line: string): string {
  return (
    line
      // POL 478H1, RLG200H 1 and Aps106H1
      .replace(/\b([A-Z]{3,4}) (\d{2,3}[HY]\d)\b/g, "$1$2")
      .replace(/\b([A-Z]{3,4}\d{2,3}[HY]) (\d)\b/g, "$1$2")
      .replace(/\b[A-Z][a-z]{2,3}\d{2,3}[HY]\d\b/g, (code) => code.toUpperCase())
      // EC0100Y5, typed with a zero for the letter O
      .replace(/\b([A-Z]{2})0(\d{3}[HY]\d)\b/g, "$1O$2")
      // MAT1MAT157Y1, a code started twice
      .replace(new RegExp(`\\b[A-Z]{3,4}\\d{1,2}(?=${CODE}\\b)`, "g"), "")
      // DRE/ENG121H5, one number shared by two subjects
      .replace(/(^|[\s([])([A-Z]{3})\/(?=[A-Z]{3}(\d{3}[HY]\d)\b)/g, "$1$2$3/")
      // WGS160Y1Y and MSE298Y1H, a code with its session letter
      .replace(new RegExp(`(${CODE})[FSYH]\\b`, "g"), "$1")
      // STA248H1or STAB27H3
      .replace(new RegExp(`(${CODE})(?=(?:and|or)\\s)`, "g"), "$1 ")
      // inCSC148H5 and CSC111H5)or(
      .replace(new RegExp(`\\b(in|of|and|or)(?=${CODE})`, "g"), "$1 ")
      .replace(/([)\]])(and|or)(?=[\s([A-Z])/g, "$1 $2 ")
      // CHM361H5(UTM) and FOR425H1 (APSC), which say again where a course is from
      .replace(new RegExp(`(${CODE})\\s?(?:\\((?:UTM|UTSC|UTSG|APSC)\\)|\\[(?:UTM|UTSC|UTSG|APSC)\\])`, "g"), "$1")
      // "1.0 VCCcredit" and "300//400 level"
      .replace(/\b([A-Z]{3})(?=credits?\b)/g, "$1 ")
      .replace(/\/\/(?=\d)/g, "/")
      // STAB22H3*, a footnote mark
      .replace(new RegExp(`(${CODE}|[)\\]])\\s?\\*+`, "g"), "$1")
      .replace(/\(pr (?=equivalent)/g, "(or ")
      .replace(/\{/g, "(")
      .replace(/\}/g, ")")
      .replace(/\s+/g, " ")
  );
}

/** Resolve a short code only when the campus catalogue settles both suffixes. */
export function resolveAbbreviations(text: string, { courseCode, catalogue }: RequisiteContext): string {
  if (!catalogue) return text;
  return text.replace(/\b[A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]?\b(?!-)/g, (short, at: number) => {
    if (mentionedOnly(text, short, at)) return short;
    const campus = courseCode?.at(-1);
    const campuses = campus ? [campus] : ["1", "3", "5"];
    const stems = /[HY]$/.test(short) ? [short] : [short + "H", short + "Y"];
    const matches = campuses.flatMap((digit) => stems.map((stem) => stem + digit)).filter((code) => catalogue.has(code));
    return matches.length === 1 ? matches[0]! : short;
  });
}

const SHORT_CODE = /\b[A-Z]{3}(?:\d{3}|[A-D]\d{2})[HY]\b/g;
// "PHY136H will not be accepted", "MAT223H and MAT224H are recommended"
const SENTENCE_ABOUT = new RegExp(
  `^(?:(?:\\s*[,/]\\s*|\\s+)(?:(?:and|or)\\s+)?(?:${CODE_LIST}|${SHORT_CODE.source}))*\\s+(?:will|is|are|cannot|recommended)\\b`,
  "i",
);

function mentionedOnly(text: string, code: string, at: number): boolean {
  return /\bnot\b[^.;\n]*$|\bas\s+$/i.test(text.slice(0, at)) || SENTENCE_ABOUT.test(text.slice(at + code.length));
}

/**
 * Completes codes printed without their campus digit ("PSY325H"). The other
 * codes settle which campus is meant, those of the same subject first. UTSC
 * numbers its own courses differently, so beside those "MAT240H" is the course
 * of either other campus. Without any other code nothing is guessed.
 */
export function completeCampusDigits(text: string): string {
  const codes = text.match(new RegExp(CODE, "g")) ?? [];
  if (codes.length === 0) return text;

  return text.replace(SHORT_CODE, (code, at: number) => {
    // "Not ENG100H" and "in the same term as ECE361H" ask for nothing.
    if (mentionedOnly(text, code, at)) return code;
    if (/^[A-Z]{3}[A-D]/.test(code)) return `${code}3`;

    const sameSubject = codes.filter((other) => courseSubject(other) === courseSubject(code));
    const campuses = new Set((sameSubject.length > 0 ? sameSubject : codes).map((other) => other.at(-1)!));
    const [campus] = campuses;
    return campuses.size === 1 && campus !== "3" ? `${code}${campus}` : `(${code}1 / ${code}5)`;
  });
}

// In "one of A, B and C", the last "and" closes a list of single courses.
// A slash chain or a bracketed pair can be a separate requirement.
const FINAL_CHOICE = new RegExp(
  `(\\bone of(?: the following(?: courses)?)?:? ${CODE}(?:,\\s*${CODE})+),? and (${CODE})` +
    "(?=\\s*(?:or equivalent\\b|[.;)\\]]|$))",
  "gi",
);

// A permission route is for concurrent registration in the whole group.
// Asking for prior completion of its courses would make the route useless.
const CONCURRENT_GROUP = new RegExp(`\\[(${CODE_LIST} as co-?requisites? with permission)\\]`, "gi");
const CONCURRENT_LIST = new RegExp(`(^|; )(${CODE}(?:\\s*/\\s*${CODE})* (?:taken )?concurrently)\\.?$`, "gi");

/** Expand omitted units and shared qualifiers before splitting alternatives. */
function expandCreditUnits(text: string): string {
  return text
    .replace(/(\d+) technical elective courses(?= plus )/gi, "$1 additional technical elective courses")
    .replace(/\bcredtis\b/gi, "credits")
    .replace(/\b(\d+\.\d+) including\b/gi, "$1 credits including")
    .replace(/\b([A-Z]{3}) (\d00-level) or \1 (\d00-level) course\b/g, "$1 $2 or $3 course")
    .replace(/\b(\d00-level course in [A-Z]{3}) or equivalent\b/g, "one $1 or equivalent")
    .replace(/^Coursework in ([A-Z]{3}) at the (\d00 level or higher)\b/i, "one $2 $1 course")
    .replace(/\bincluding (first[ -]year [a-z]+ and\/or [a-z]+)\.?$/i, "including one $1 course")
    .replace(/(\d+(?:\.\d+)? full credits? in [a-z ]+), one of which must be at the ([A-D]-level)/gi,
      "$1, including 1.0 credit at the $2")
    // "0.5 credit in X and 0.5 credit in Y, one of which..." applies to either half.
    .replace(/((0\.5 credit) in [a-z ]+ and \2 in [a-z ]+), one of which must be at the ([A-D]-level)/gi,
      "$1; $2 at the $3")
    .replace(/selected from first-year course offerings in the sciences \((\d\.\d credit) must be a ([A-Z, or]+) course\)/g,
      "in first-year sciences, including $1 in $2");
}

/**
 * Rewrites bracket shorthand into the plain list form the parser reads:
 * alternatives in brackets, renamed courses, and a slash or bracket that the
 * calendar puts in the wrong place.
 */
export function regroupBrackets(text: string): string {
  return (
    separateFullYear(groupNumberedOptions(repairOptions(expandCreditUnits(text)))).replace(FINAL_CHOICE, "$1, $2")
      // An equivalent is a substitute for the preceding course.
      .replace(new RegExp(`(${CODE}) equivalent(?= and )`, "g"), "$1/ equivalent")
      .replace(CONCURRENT_GROUP, (_group, body: string) => `[${protectProse(body)}]`)
      .replace(CONCURRENT_LIST, (_list, join: string, body: string) => join + protectProse(body))
      // "LIN104H5 (formerly LIN208H5)": either code counts
      .replace(new RegExp(`\\(\\s*formerly\\s+(${CODE})\\s*\\)`, "gi"), "/ $1")
      // "4.0 ENG credits (including ENG202H1, ENG203H1)" also needs those two
      .replace(new RegExp(`\\s*([([])including\\s+(?=${CODE})`, "g"), ", including $1")
      // "12.0 credits (including 1.0 EEB credit)", "5.5 credits (with at least 2.0 at the 300 level)"
      .replace(/\s*\((including\s+\d[^()]*|with\s+at\s+least\s+\d[^()]*)\)/g, ", $1")
      // "PSY201H5 (or equivalent)", "MIE222H1, (or MSE120H1 and MSE222H1)"
      .replace(/(?<=[\d)\]]|credits?)\s*[,/]?\s*\(\s*or\s+([^()]*)\)/gi, (_whole, option: string) => {
        if (EVERY_EQUIVALENT.test(option)) return `, or ${protectProse(option)}`;
        return `/ ${startsRule(option) ? `(${option})` : protectProse(option)}`;
      })
      // "CSCA67H3, (MATA67H3)": UTSC brackets the old code of the same course
      .replace(/\b([A-Z]{3}([A-D]\d{2}[HY]3)),\s*\(([A-Z]{3}\2)\)/g, "$1/ $3")
  );
}

const COURSE_PAIR_WITH_ENROLMENT = new RegExp(`^${CODE} */ *${CODE}, and enrolment in `, "i");

/** Recover a single stray bracket only where the surrounding options show the grouping. */
function repairOptions(text: string): string {
  const opens: number[] = [];
  let extra = -1;
  for (const mark of text.matchAll(/[()[\]]/g)) {
    if (/[([]/.test(mark[0])) opens.push(mark.index);
    else if (opens.length && text[opens.at(-1)!] === (mark[0] === ")" ? "(" : "[")) opens.pop();
    else if (extra < 0) extra = mark.index;
    else return text;
  }

  if (extra >= 0 && !opens.length) {
    const before = text.slice(0, extra);
    const after = text.slice(extra + 1);
    // "[A and B) or (C and D) ...]"
    if (new RegExp(`^\\[${CODE} and ${CODE}$`, "i").test(before) && /^ or \(/i.test(after)) {
      return `[(${text.slice(1)}`;
    }
    // "[A] and enrolment ...] or [B]" closes the whole first option.
    if (/^\[.*\] and (?:enrolment|permission)\b/i.test(before) && /^ (?:or|and) \[/i.test(after)) {
      return `[${text}`;
    }
    // "[[A] or B]]" or an extra ")" inside a slash chain.
    if ((before.endsWith("]") && text[extra] === "]") ||
        (new RegExp(`/ *${CODE}$`).test(before) && /^ *\//.test(after))) {
      return before + after;
    }
  }
  if (extra < 0 && opens.length === 1) {
    const at = opens[0]!;
    // "[Enrolment ... or [Enrolment ...]" has two parallel routes.
    const next = text.search(/ or \[enrolment\b/i);
    if (at === 0 && /^\[enrolment\b/i.test(text) && next > 0) {
      return `${text.slice(0, next)}]${text.slice(next)}`;
    }
    // A final credit minimum or enrolment route missing just its closing mark.
    const tail = text.slice(at + 1);
    if ((/ and $/i.test(text.slice(0, at)) && /^at least \d\.\d credits? at the /i.test(tail)) ||
        (/ or $/i.test(text.slice(0, at)) && COURSE_PAIR_WITH_ENROLMENT.test(tail))) {
      return text + (text[at] === "[" ? "]" : ")");
    }
    // An outer pair, or the final option in "(...) or (...".
    if ((at === 0 && /^\(\(.*\) and \(/i.test(text)) || /[)\]] or $/i.test(text.slice(0, at))) {
      return text + (text[at] === "[" ? "]" : ")");
    }
  }
  return text;
}

/** "one of the following: (1) A and B, (2) C, or (3) D" is ((A and B) or (C) or (D)). */
function groupNumberedOptions(text: string): string {
  const options = text.match(/\bone of the following(?: \w+)?: ?\(1\) (.+?)\.?$/i);
  if (!options) {
    // "(1) A and (2) B" only numbers the parts.
    return text.replace(/(?:^|,?\s*\band|,)\s*\(\d\)\s+/g, (_number, at: number) => (at === 0 ? "" : "; "));
  }
  const grouped = options[1]!.split(/,?\s+(?:or\s+)?\(\d\)\s+/).map((option) => `(${option})`);
  return `${text.slice(0, options.index)}(${grouped.join(" or ")})`;
}

// A code cut short, as in "MAT (55%)", still marks where a course belongs.
const GRADED = `(?:${CODE}|[A-Z]{3}(?=\\s*\\())(?:\\s*\\(\\s*\\d+\\s*%\\s*\\))?`;
const SLASHED = `${GRADED}(?:\\s*/\\s*${GRADED})*`;
// The last choice sometimes lacks its closing bracket before a semicolon or the end.
const HALVES_OR_FULL = new RegExp(
  `\\(\\s*(${SLASHED}\\s*,\\s*${SLASHED})\\s*/\\s*(${GRADED})\\s*(?:\\)|(?=;|\\.?$))`,
  "g",
);

/**
 * "(MAT148H1, MAT149H1/ MAT137Y1)". Read literally this needs MAT148H1 with
 * MAT137Y1, which cover the same material.
 */
export function separateFullYear(text: string): string {
  return text
    // UTSC also prints the replacement full course in parentheses.
    .replace(/\[([A-Z]{4}\d\dH3 and [A-Z]{4}\d\dH3)\/\(([A-Z]{4}\d\dY3)\)\]/g,
      (whole, halves: string, full: string) => isOneSubjectSequence(halves, full) ? `[(${halves})/ ${full}]` : whole)
    // Full-year options beside a pair and a placement route.
    .replace(/(Y1\/\s*)([A-Z]{4}\d\dH3 and [A-Z]{4}\d\dH3)(?=\/\s*a placement\b)/g, "$1($2)")
    .replace(HALVES_OR_FULL, (whole, halves: string, full: string) =>
    isOneSubjectSequence(halves, full) ? `(${halves})/ ${full}` : whole,
  );
}

/** Two half courses followed by the full-year course that replaces both. */
function isOneSubjectSequence(halves: string, full: string): boolean {
  const codes = (text: string) => text.match(new RegExp(CODE, "g")) ?? [];
  const subjects = new Set(codes(halves + full).map((code) => code.slice(0, 3)));
  return (
    subjects.size === 1 &&
    codes(halves).every((code) => courseCreditWeight(code) === 0.5) &&
    codes(full).every((code) => courseCreditWeight(code) === 1)
  );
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
