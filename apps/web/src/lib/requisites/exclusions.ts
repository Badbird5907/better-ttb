import { courseLevel, courseSubject, type Course } from "@better-ttb/shared";

import { collectCourseCodes, type ReqNode } from "./ast";
import { CODE, CODE_LIST } from "./codes";
import { accepts, creditsFor, matchCoursePool, type CreditPool, type CreditWeights } from "./credits";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";
import { NO_REQUIREMENT, NOTE_TO_END, splitSentences, talksAboutCourses } from "./statements";
import { htmlToLines, separateFullYear } from "./text";

/**
 * Reads which courses cannot be counted together. The calendar lists courses,
 * pairs of courses and whole subjects, and limits some of them to a topic, a
 * term or an order. Anything else stays as written and rules nothing out.
 */

export interface Exclusion {
  /**
   * A course, a group that only counts as a whole, or wording to show. A code
   * without its campus digit, "CSC108H", is that course at any campus.
   */
  rule: ReqNode;
  /** The courses that wording such as "Any PHY course" covers. */
  pool?: CreditPool & {
    campuses?: string[];
    /** Minimum level in each numbering system named by the rule. */
    campusLevels?: Record<string, number>;
    /** Individually verified courses in addition to whole subjects. */
    courses?: string[];
  };
  /** A subject credit threshold, inclusive unless the text says "more than". */
  threshold?: { credits: number; strict: boolean };
  /** Set when only this order counts. Taking it later is fine. */
  order?: "before" | "before or with";
  /** The wording stays visible. Only planned sections establish overlap. */
  concurrent?: { codes?: string[]; subject?: string };
  /** Only courses publishing the same limit belong to this cap. */
  studyCap?: { host: string; maximum: number; courses: string[] };
  /** To receive credit for both, this course must precede the host. */
  prior?: string;
  /** Having taken this course bars subsequent enrolment in the named course. */
  barsLater?: string;
  /** What the calendar adds to the code without limiting it, such as its title. */
  note?: string;
}

/** The course the exclusions belong to. */
export interface ExclusionContext {
  code?: string | undefined;
  name?: string | undefined;
  catalogue?: ReadonlyMap<string, readonly Course[]>;
  /** An abbreviated code such as JGA305 needs a unique timetable match. */
  resolveStem?: (stem: string) => string | undefined;
}

// "VIS306H" leaves out the campus digit, "VPHA46" and "JGA305" the whole suffix.
const WRITTEN_CODE = "(?:[A-Z]{3,4}\\d{2,4}[HY]\\d?|[A-Z]{3}(?:[A-D]\\d{2}|\\d{3}))(?![A-Za-z0-9])";
const COURSE = new RegExp(`^${WRITTEN_CODE}`);
const ONLY_A_COURSE = new RegExp(`^${WRITTEN_CODE}$`);

const FORMERLY = new RegExp(`\\(\\s*formerly\\s+(${WRITTEN_CODE})\\s*\\)`, "gi");
const LEAD_IN = /^(?:exclusions?\s*:|also\s+excluded\s+are|in\s+addition,?|any\s+of(?=\s+[A-Z]{3}))\s*/i;
// "CSCA08H3 may not be taken after or concurrently with CSCA48H3"
const NOT_AFTER =
  /^(?:(this\s+course|[A-Z]{3,4}\d{2,3}[HY]\d?)\s+)?(?:may|can)\s*not\s+be\s+taken\s+(?:(?:with|concurrently)[\s-]+or\s+)?after\b[\s-]*(?:or\s+(?:concurrently\s+with|at\s+the\s+same\s+time\s+as)[\s:-]*)?/i;
const TAKEN_FIRST =
  /^\s*\(?\s*(?:if\s+)?taken\s+(?:previously|concurrently)(?:\s+or\s+(?:previously|concurrently))?\s*\)?/i;

const THESE_COURSES = new RegExp(`^These courses cannot be taken previously or concurrently with (${CODE})$`, "i");
const PRIOR = new RegExp(`must (?:successfully )?complete (${CODE}) prior to enrolling in (${CODE})`, "i");
const SAME_SESSION = new RegExp(`^(${CODE_LIST}) \\(taken in the same session\\)$`, "i");
const NOT_CONCURRENT = new RegExp(`^(?:may|can) ?not be taken concurrently with (${CODE_LIST})$`, "i");
const CONCURRENT_SUBJECT =
  /^Students may not have concurrent enrolment in (?:this course and in )?any other internship, research, or ([A-Z]{3}) course$/;
const STUDY_CAP = /^Students may take a maximum of (\d+\.\d+) credits? of ([A-Z]{3}) independent studies$/;
const NOT_TOGETHER = new RegExp(`^students are not allowed to take (${CODE}) and (${CODE}) concurrently$`, "i");

// "or equivalent" keeps its "or", so that it reads well on its own.
const JOIN = /^\s*(?:[,/&+]\s*)?(?:(?:and\/or|and|or(?!\s+(?:equivalent|higher)\b))\b\s*)?/i;
const JOIN_AT_END = /\s*(?:(?:[,/&+]|\s(?:and\/or|and|or)\b)\s*)+$/i;
const TERM = /^(?:offered|taken|if|when|fall|winter|summer|20\d\d)\b/i;
// "PSYC85H3 (prior to 2025)" got a new code. "(if taken prior to 2025)" is a limit.
const OLD_CODE = /^\(prior\s+to\s+20\d\d\)$/i;
const TITLE = /^:\s*(\S.*)$/;
// A title with a term, as in "ECO402H5 Special Topics: ... (20199)", is one topic of that code.
const TOPIC = /\b(?:topics?|seminar|offered|taken|fall|winter|summer)\b|\b20\d{2,3}\b/i;

const ONLY_ONE = new RegExp(`^Students may take only one of (${WRITTEN_CODE}) or (${WRITTEN_CODE})\\.?$`);
const HALF_CREDIT = /^Students may complete a maximum of 0\.5 credits? from \[([A-Z]{3,4}\d{2,3}H\d) or ([A-Z]{3,4}\d{2,3}H\d)\]\.?$/;
const BARS_LATER = new RegExp(`^Students who have taken (?:the proposed|this) course cannot enroll? in (${CODE})\\.?$`);
const EXCLUSION_HEADING = new RegExp(`^Exclusions?\\s*:\\s*[(\\[]?${WRITTEN_CODE}`, "i");

/** Only explicit exclusion statements in the offering's own notes are rules. */
export function offeringExclusions(offering: Course, context: ExclusionContext): Exclusion[] {
  const info = offering.cmCourseInfo;
  const source = [info?.exclusionsText];
  const notes = [typeof info?.note === "string" ? info.note : "", ...(offering.notes ?? []).map((note) => note.content)];
  const ordered: Exclusion[] = [];
  for (const html of notes) {
    if (!/exclusion|only one|maximum of|cannot enrol/i.test(html)) continue;
    for (const line of htmlToLines(html)) {
      // Some notes put several numbered restrictions in a single paragraph.
      for (const text of splitSentences(line.replace(/(^|\. )\d+\. (?=[A-Z])/g, "$1"))) {
        if (EXCLUSION_HEADING.test(text)) source.push(text);
        const pair = (text.match(ONLY_ONE) ?? text.match(HALF_CREDIT))?.slice(1);
        if (pair) {
          const codes = pair.map((name) => /[HY]\d$/.test(name) ? name : context.resolveStem?.(name));
          if (codes.includes(offering.code)) source.push(codes.find((code) => code !== offering.code));
        }
        const barsLater = text.match(BARS_LATER)?.[1];
        if (barsLater) ordered.push({ ...wording(text), barsLater });
      }
    }
  }
  return [...parseExclusions(source.join("<br>"), context), ...ordered];
}

export function parseExclusions(html: string | null | undefined, course: ExclusionContext = {}): Exclusion[] {
  const exclusions = htmlToLines(html).flatMap((line) => {
    const note = line.match(NOTE_TO_END);
    const rules = (note ? line.slice(0, note.index! + note[1]!.length) : line)
      .replace(/(?<![.;])\s+(?=Not\s+open\s+to\b)/g, "; ")
      // "FSL200+ level courses"
      .replace(/\b([A-Z]{3})(?=\d00\+)/g, "$1 ")
      .replace(FORMERLY, "/ $1");
    const parts = splitSentences(rules).flatMap(splitParts);
    const parsed = parts.flatMap((part, index) => {
      const limit = parts[index + 1]?.match(THESE_COURSES);
      const entries = readPart(part, course);
      if (limit && isWrittenAs(limit[1]!, course.code)) {
        for (const entry of entries) if (entry.rule.type !== "text") entry.order = "before or with";
      }
      return entries;
    });
    if (note) parsed.push(wording(note[2]!));
    return parsed;
  });

  const seen = new Set<string>();
  return exclusions.filter(({ rule }) => {
    const key = JSON.stringify(rule);
    const repeated = seen.has(key) || (rule.type === "course" && isWrittenAs(rule.code, course.code));
    seen.add(key);
    return !repeated;
  });
}

function wording(text: string): Exclusion {
  return { rule: { type: "text", text: text.trim() } };
}

/** Splits at semicolons outside brackets. */
function splitParts(sentence: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i <= sentence.length; i += bracketLength(sentence.slice(i)) || 1) {
    if (i < sentence.length && sentence[i] !== ";") continue;
    parts.push(sentence.slice(start, i).trim().replace(/\.$/, ""));
    start = i + 1;
  }
  return parts;
}

function readPart(part: string, course: ExclusionContext): Exclusion[] {
  const text = separateFullYear(part.replace(LEAD_IN, ""));
  if (!/[a-z0-9]/i.test(text) || NO_REQUIREMENT.test(text)) return [];

  const cap = text.match(STUDY_CAP);
  if (cap && course.code && cap[2] === courseSubject(course.code)) {
    return [{ ...wording(text), studyCap: { host: course.code, maximum: Number(cap[1]), courses: [] } }];
  }

  const prior = text.match(PRIOR);
  if (prior && isWrittenAs(prior[2]!, course.code)) return [{ ...wording(text), prior: prior[1]! }];

  const concurrent = text.match(SAME_SESSION) ?? text.match(NOT_CONCURRENT);
  if (concurrent) {
    const codes = concurrent[1]!.match(new RegExp(CODE, "g"))!;
    return [{ ...wording(text), concurrent: { codes } }];
  }
  const subject = text.match(CONCURRENT_SUBJECT)?.[1];
  if (subject) return [{ ...wording(text), concurrent: { subject } }];
  const pair = text.match(NOT_TOGETHER)?.slice(1);
  if (pair && course.code && pair.includes(course.code)) {
    return [{ ...wording(text), concurrent: { codes: pair.filter((code) => code !== course.code) } }];
  }

  const notAfter = text.match(NOT_AFTER);
  const isAboutThisCourse = !notAfter?.[1] || /^this/i.test(notAfter[1]) || isWrittenAs(notAfter[1], course.code);
  if (notAfter && isAboutThisCourse) {
    const order = orderIn(notAfter[0]);
    return readList(text.slice(notAfter[0].length), course).map((exclusion) => ({ ...exclusion, order }));
  }
  return notAfter || talksAboutCourses(text) ? [wording(text)] : readList(text, course);
}

const orderIn = (text: string) => (/\b(?:with|concurrently)\b/i.test(text) ? "before or with" : "before");

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

interface Item {
  rule: ReqNode;
  start: number;
  end: number;
  /** What stands between it and the item before. */
  join: string;
}

/** Reads "A, B/ C (Topic: ...) offered in Fall 2024, native speakers". */
function readList(text: string, course: ExclusionContext): Exclusion[] {
  const items = findItems(text, course);
  const result: Exclusion[] = [];
  let open: Item[] = [];

  const close = (): void => {
    result.push(...joinPairs(open).flatMap(({ rule }) => (rule.type === "or" ? rule.children : [rule])).map((rule) => ({ rule })));
    open = [];
  };

  for (let index = -1; index < items.length; index += 1) {
    const item = items[index];
    const next = items[index + 1];
    if (item) open.push(item);
    let from = item?.end ?? 0;
    const end = next?.start ?? text.length;

    const takenFirst = item && text.slice(from, end).match(TAKEN_FIRST);
    if (takenFirst) {
      close();
      const order = orderIn(takenFirst[0]);
      result.forEach((exclusion) => (exclusion.order = order));
      from += takenFirst[0].length;
    }

    const gap = text.slice(from, end);
    const separator = gap.match(JOIN)![0];
    const prose = gap.slice(separator.length).replace(next ? JOIN_AT_END : /$^/, "").trim();
    if (!/[a-z0-9]/i.test(prose)) continue;

    const isLimit = open.length > 0 && !/^\(?\s*or\b/i.test(prose) && (!separator.trim() || TERM.test(prose));
    if (isLimit) {
      const limited = open.splice(limitStart(open, prose));
      close();
      const note = noteOn(prose, course.name);
      result.push(
        ...(note === null
          ? [wording(text.slice(limited[0]!.start, from + gap.indexOf(prose) + prose.length))]
          : limited.map(({ rule }) => ({ rule, note }))),
      );
      continue;
    }

    close();
    // "placement in FSL120H1", "experience in courses like FRE491H5": the
    // courses only help to describe something else.
    const introduces = next && !JOIN_AT_END.test(gap);
    if (introduces && !/\bincluding$/i.test(prose)) {
      return [...result, ...readProse(text.slice(from + separator.length), course, result)];
    }
    result.push(...readProse(prose, course, result));
  }

  close();
  return result;
}

/** Finds the courses, and the brackets that hold only courses. */
function findItems(text: string, course: ExclusionContext): Item[] {
  const items: Item[] = [];
  let i = 0;

  while (i < text.length) {
    const isBracket = /[([]/.test(text[i]!);
    const length = isBracket
      ? bracketLength(text.slice(i))
      : /[A-Za-z0-9]/.test(text[i - 1] ?? "")
        ? 0
        : (text.slice(i).match(COURSE)?.[0].length ?? 0);
    const rule = length > 0 ? readGroup(text.slice(i, i + length), course) : null;
    if (rule) {
      const join = text.slice(items.at(-1)?.end ?? i, i);
      items.push({ rule, start: i, end: i + length, join: join.trim().toLowerCase() });
    }
    i += Math.max(length, 1);
  }

  return items;
}

/** Length of the bracket that opens `text`, or 0 when it never closes. Other text counts as 1. */
function bracketLength(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (/[([]/.test(text[i]!)) depth += 1;
    else if (/[)\]]/.test(text[i]!)) depth -= 1;
    if (depth === 0) return i + 1;
  }
  return 0;
}

/** Reads "(A, B)" and "(A and B)" as both, and "/" or "or" inside them as a choice. */
function readGroup(text: string, course: ExclusionContext): ReqNode | null {
  const body = text.replace(/^[([]\s*/, "").replace(/\s*[)\]]$/, "");
  // "[1.0 credit from (STA218H5 or MGT218H5) or STA220H5]" is one list
  const amount = body.match(/^\d\.\d credits? from\b/)?.[0];
  if (amount) return parseRequisite(`${amount} (${body.slice(amount.length).replace(/[()]/g, "")})`).root;

  const needs = body.split(/\s*[,+]\s*|\s+and\s+/).map((need) => need.split(/\s*\/\s*|\s+or\s+/));
  if (!needs.flat().every((code) => ONLY_A_COURSE.test(code))) return null;
  const readCode = (code: string): ReqNode => {
    if (course.resolveStem && /^[A-Z]{3}\d{3}$/.test(code)) {
      const match = course.resolveStem(code);
      return match ? { type: "course", code: match } : { type: "text", text: code };
    }
    return { type: "course", code };
  };
  return group("and", needs.map((codes) => group("or", codes.map(readCode))));
}

function group(type: "and" | "or", children: ReqNode[]): ReqNode {
  return children.length === 1 ? children[0]! : { type, children };
}

/**
 * Puts "A+B" together, and the "A and B" inside a longer list: "MAT137H5 and
 * MAT139H5, JMB170Y". Between the last two items "and" only ends the list.
 */
function joinPairs(items: readonly Item[]): Item[] {
  const isMixed = items.slice(1).some(({ join }) => join !== "and");
  const joined: Item[] = [];

  items.forEach((item, index) => {
    const previous = joined.at(-1);
    const isPair = item.join === "+" || (item.join === "and" && isMixed && index < items.length - 1);
    if (previous && isPair) {
      joined[joined.length - 1] = { ...previous, rule: { type: "and", children: [previous.rule, item.rule] } };
    } else {
      joined.push(item);
    }
  });
  return joined;
}

/**
 * Index of the first course a limit covers. "NEW357H1/AFR357H1 (Special Topics:
 * ...)" is one course under two codes, but "NEW214Y1/ NEW336H1 (Special Topics:
 * ...)" is two courses. "POL496H1/POL497H1 (taken in the same session)" speaks
 * of both, and a closing "if ..." also covers "or".
 */
function limitStart(items: readonly Item[], limit: string): number {
  const isShared = /^if\b|\b(?:both|same)\b/i.test(limit);
  const covers = /^if\b/i.test(limit) ? /^(?:\/|&|and|or)$/ : /^(?:\/|&|and)$/;
  let start = items.length - 1;
  while (start > 0 && covers.test(items[start]!.join) && (isShared || haveOneNumber(items[start - 1]!, items[start]!))) {
    start -= 1;
  }
  return start;
}

function haveOneNumber(one: Item, other: Item): boolean {
  const numbers = [one, other].map(({ rule }) => (rule.type === "course" ? rule.code.slice(3) : null));
  return numbers[0] !== null && numbers[0] === numbers[1];
}

/**
 * The part to show when the wording after a code still excludes the course:
 * its own title or an older year. A title that repeats the name of the course
 * being read is a topic that later became this course, so it is a limit.
 */
function noteOn(prose: string, courseName = ""): string | null {
  if (OLD_CODE.test(prose)) return prose;
  const title = prose.match(TITLE)?.[1];
  if (title === undefined || TOPIC.test(title) || lettersOf(courseName).includes(lettersOf(title))) return null;
  return title;
}

const lettersOf = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

const COMBINATION = new RegExp(`^(?:a combination of )?any (two|three) of:? *(${CODE_LIST})$`, "i");
const PAIRED_LEVELS = /^All ([A-D])-level\/([1-4]00)-level and ([A-D])-level\/([1-4]00)-level ([A-Z]{3}) courses(?: or equivalents)? except (.+)$/;
const CHINESE_COURSES = /^[Aa]ll ([A-Z]{3}(?:(?:, | and |\/)[A-Z]{3})*) (?:([1-4]00)- and higher[ -]level )?Chinese (language )?courses(?: except (.+))?$/;
const PUBLICATION_SECTION = /^Any course in ([A-Za-z ]+) across the campuses$/;
const AT_LEAST = /^(\d+\.\d+) ([A-Z]{3}) credits? or greater$/;
const MORE_THAN = /^more than (\d+\.\d+) ([A-Z]{3}) courses?$/;
const HIGHER = /^or higher level ([A-Z]{3}) course(?:,|$)/;

/** Paired UTSC and numeric levels cover both numbering systems. Read every exception or none of the rule. */
function pairedLevels(text: string): CreditPool | null {
  const match = text.match(PAIRED_LEVELS);
  if (!match) return null;
  const [, first, low, second, high, subject, exceptions] = match;
  const levels = [Number(low), Number(high)];
  const letterLevel = (letter: string) => ("ABCD".indexOf(letter) + 1) * 100;
  if (letterLevel(first!) !== levels[0] || letterLevel(second!) !== levels[1]) return null;
  const excludes = exceptions!.split(/,\s*(?:and )?| and /);
  if (!excludes.every((code) => ONLY_A_COURSE.test(code))) return null;
  return { subjects: [subject!], levels, excludes };
}

/** A transcript code alone cannot resolve competing calendar classifications. */
function classifiedCourses(
  course: ExclusionContext,
  matches: (section: string, subSection: string | undefined, code: string) => boolean,
): string[] {
  const result: string[] = [];
  for (const [code, offerings] of course.catalogue ?? []) {
    if (offerings.every(({ cmCourseInfo }) => {
      const sections = cmCourseInfo?.cmPublicationSections;
      if (!Array.isArray(sections) || sections.length !== 1) return false;
      const { section, subSections } = sections[0] ?? {};
      const sub = Array.isArray(subSections) && subSections.length === 1 ? subSections[0] : undefined;
      return matches(section, sub, code);
    })) result.push(code);
  }
  return result;
}

/** Follow the same numbered series only where each step names the previous
 * one as a prerequisite. Other topics can require the same language level. */
function languageSequence(first: string, course: ExclusionContext): string[] {
  const result: string[] = [];
  let previous = first;
  while (/^[A-Z]{3}[1-3]\d{2}[HY]\d$/.test(previous)) {
    const next = previous.replace(/\d/, (level) => String(Number(level) + 1));
    const offerings = course.catalogue?.get(next);
    if (!offerings?.length || !offerings.every(({ cmCourseInfo }) =>
      collectCourseCodes(parseRequisite(cmCourseInfo?.prerequisitesText).root).includes(previous),
    )) break;
    result.push(next);
    previous = next;
  }
  return result;
}

/** Whole subjects, and wording that stays as written. */
function readProse(prose: string, course: ExclusionContext, listed: readonly Exclusion[]): Exclusion[] {
  const combination = prose.match(COMBINATION);
  if (combination) {
    const codes = new Set(combination[2]!.match(new RegExp(CODE, "g")));
    const children = [...codes].map((code): ReqNode => ({ type: "course", code }));
    return [{ rule: { type: "nOf", n: combination[1]!.toLowerCase() === "two" ? 2 : 3, children } }];
  }

  const paired = pairedLevels(prose);
  if (paired) return [{ ...wording(prose), pool: paired }];

  const section = prose.match(PUBLICATION_SECTION)?.[1];
  if (section) {
    const courses = classifiedCourses(course, (name) => name === section);
    return [{ ...wording(prose), pool: { subjects: [], courses } }];
  }

  const chinese = prose.match(CHINESE_COURSES);
  if (chinese) {
    const [, prefixes, minimum, language, exceptions] = chinese;
    const excludes = exceptions?.split(/ or |, /).map((item) => item.replace(/^\((.+)\)$/, "$1")) ?? [];
    if (excludes.every((code) => ONLY_A_COURSE.test(code))) {
      // CHI includes literature and culture. Only the broader wording covers
      // the whole prefix. EAS names a language in its calendar subsection.
      const subjects = !language && /\bCHI\b/.test(prefixes!) ? ["CHI"] : [];
      const minLevel = Number(minimum ?? 0);
      const courses = /\bEAS\b/.test(prefixes!) ? classifiedCourses(course, (_, sub, code) =>
        courseSubject(code) === "EAS" && sub === "East Asian-Chinese" && (courseLevel(code) ?? 0) >= minLevel,
      ) : [];
      return [{ ...wording(prose), pool: { subjects, courses, excludes, minLevel } }];
    }
  }

  if (/^or higher(?: language level|, native speakers)$/.test(prose)) {
    const last = listed.at(-1)?.rule;
    if (last?.type === "course") {
      const courses = languageSequence(last.code, course);
      return [{ ...wording(prose), pool: { subjects: [], courses } }];
    }
  }

  const amount = prose.match(AT_LEAST) ?? prose.match(MORE_THAN);
  if (amount && course.code) {
    const pool = { subjects: [amount[2]!], campuses: [course.code.at(-1)!] };
    const threshold = { credits: Number(amount[1]), strict: MORE_THAN.test(prose) };
    return [{ ...wording(prose), pool, threshold }];
  }

  const higher = prose.match(HIGHER);
  if (higher && course.code && higher[1] === courseSubject(course.code)) {
    // The same language level can have different numbers on each campus.
    const campusLevels: Record<string, number> = {};
    for (const { rule } of listed) {
      if (rule.type !== "course" || courseSubject(rule.code) !== higher[1]) continue;
      const level = courseLevel(rule.code);
      const campus = rule.code.at(-1)!;
      if (level && level < 1000 && /[HY][135]$/.test(rule.code)) {
        campusLevels[campus] = Math.max(campusLevels[campus] ?? 0, level + 100);
      }
    }
    const hostLevel = courseLevel(course.code);
    if (hostLevel && Object.values(campusLevels).includes(hostLevel + 100)) {
      return [{ ...wording(prose), pool: { subjects: [higher[1]!], campusLevels } }];
    }
  }

  const result: Exclusion[] = [];
  let rest = prose;

  for (let match = matchCoursePool(rest); match; match = matchCoursePool(rest)) {
    const text = rest.slice(0, match.length);
    const order = /\btaken (?:previously|concurrently)\b/i.test(text) ? orderIn(text) : undefined;
    result.push({ ...wording(text), pool: match.pool, ...(order ? { order } : {}) });
    rest = rest.slice(match.length).replace(/^[,\s]+/, "");
  }
  return rest ? [...result, wording(rest)] : result;
}

// ---------------------------------------------------------------------------
// Checking courses
// ---------------------------------------------------------------------------

/** "CSC108H" can be CSC108H1 or CSC108H5, and "VPHA46" is VPHA46H3. */
export function isWrittenAs(written: string, code: string | undefined): boolean {
  return code !== undefined && waysToWrite(code).includes(written);
}

function waysToWrite(code: string): string[] {
  // Graduate numbers count only as printed, even when they end in H or Y.
  if (/\d{4}[HY]/.test(code)) return [code];
  return [code, code.slice(0, -1), code.slice(0, -2)];
}

export function inExclusionPool(pool: NonNullable<Exclusion["pool"]>, code: string): boolean {
  if (/\d{4}[HY]/.test(code) || (pool.campuses && !pool.campuses.includes(code.at(-1)!))) return false;
  if (pool.campusLevels && (courseLevel(code) ?? 0) < (pool.campusLevels[code.at(-1)!] ?? Infinity)) return false;
  return (accepts(pool, code) || !!pool.courses?.includes(code)) && !pool.excludes?.some((except) => isWrittenAs(except, code));
}

/** Whether `taken` includes everything the exclusion names. */
export function isExcludedBy(
  { rule, pool, threshold, studyCap }: Exclusion,
  taken: ReadonlySet<string>,
  weights?: CreditWeights,
): boolean {
  if (studyCap) {
    const counted = studyCap.courses.filter((code) => code === studyCap.host || taken.has(code));
    return creditsFor(counted, weights) > studyCap.maximum;
  }
  if (pool) {
    const matches = (code: string) => inExclusionPool(pool, code);
    if (!threshold) return [...taken].some(matches);
    const credits = creditsFor([...taken].filter(matches), weights);
    return threshold.strict ? credits > threshold.credits : credits >= threshold.credits;
  }
  if (rule.type === "text") return false;
  if (rule.type === "course") {
    if (taken.has(rule.code)) return true;
    if (!/\d[HY]\d$/.test(rule.code)) {
      for (const code of taken) if (isWrittenAs(rule.code, code)) return true;
    }
    return false;
  }
  const names = [...taken].flatMap(waysToWrite);
  return evaluateReq(rule, Object.fromEntries(names.map((name) => [name, null])), weights) === "met";
}
