import {
  selectionSatisfiesLinkage,
  type Course,
  type Section,
  type SectionCode,
} from "@better-ttb/shared";

import { blankTitleCodes } from "@/lib/title-codes";
import type { PinnedCourse } from "@/stores/plan";

interface Entry {
  pin: PinnedCourse;
  missing: string[];
}

interface RecordText {
  text: string;
  start?: string;
  summary?: string;
  semester?: SectionCode;
}

type Catalog = ReadonlyMap<string, Course[]>;

// A separated Y is a term unless a campus digit or another term follows it.
// Only the following F/S/Y identifies the offering. The fourth letter of a UTSC
// code is A to D, so "Tues 10:00" isn't one, and neither is a section like LEC101.
const termSeparator = String.raw`[\s:.,(/\[–—-]*`;
const coursePattern = new RegExp(
  String.raw`\b(?!LEC|TUT|PRA|LAB|SEM|MON|TUE|WED|THU|FRI|SAT|SUN)([A-Z]{3}\s*(?:\d{3,4}|[A-D]\s*\d{2}))` +
    String.raw`(\s*[HY]\d|\s*[HY](?:\s+\d)?(?=${termSeparator}[FSY]\b)|\s*H|Y)?(?:${termSeparator}([FSY]))?\b`,
  "g",
);
// The timetable has only these three methods. Other words before a number, such
// as "Pre-1800" or "Seminar 1", belong to a title.
const sectionPattern =
  /\b(LECTURE|TUTORIAL|PRACTICAL|LABORATORY|LAB|LEC|TUT|PRA)[\s:#-]*(\d{1,4})\b/g;
const methods: Record<string, string> = {
  LECTURE: "LEC",
  TUTORIAL: "TUT",
  PRACTICAL: "PRA",
  LABORATORY: "PRA",
  LAB: "PRA",
};

const hours = [
  String.raw`\d{1,2}:\d{2}(?:\s*[AP]\.?M\b)?`,
  String.raw`\d{1,2}\s*[AP]\.?M\b`,
  String.raw`(?:1?\d|2[0-4])\s*[-–—]\s*(?:1?\d|2[0-4])\b`,
].join("|");
// Day order varies by meeting. A Saturday can appear in "MWFS1" or "S1-3",
// but a separate S beside a section could be its term.
const days = String.raw`(?!S\b)[MTWRFHSU][MTWRFHSU/]*`;
const timePattern = new RegExp(
  [
    String.raw`\b(?:MON|TUES?|WED(?:NES)?|THU(?:RS?)?|FRI|SAT(?:UR)?|SUN)(?:DAYS?)?\b`,
    String.raw`\b(?:${days}\s*)?(?:${hours})`,
    String.raw`\b${days}\s?(?:1?\d|2[0-4])\b`,
    String.raw`\b\d(?:H|\s?H(?:OU)?RS?)\b`,
  ].join("|"),
  "g",
);
const detailPattern = new RegExp(
  [
    String.raw`\b(?:ROOM|RM|LOCATION|ONLINE|IN[ -]PERSON|HYBRID|A?SYNCHRONOUS|TB[AD]|FROM|TO|AND|AT)\b`,
    String.raw`\b(?:SECTION|MEETING|LECTURE|TUTORIAL|PRACTICAL|ENROLL?ED)\b`,
    String.raw`\b(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\b`,
  ].join("|"),
  "g",
);

// "Fall-Winter 2026-2027" names the whole session, which only a full-year course
// runs through.
const FULL_SESSION =
  /^\s*[:=-]?\s*FALL(?:\s+\d{4})?\s*(?:[-–—/&]|\b(?:AND|TO)\b)\s*WINTER\b(?:\s+\d{4}(?:\s*[-–—/]\s*\d{2,4})?)?(?:\s+SESSION\b)?/;

function semester(label: string): SectionCode {
  return label === "FALL" ? "F" : label === "WINTER" ? "S" : "Y";
}

// Read only the visible course fields. A UID, organizer, room or alarm can also
// contain code-like text, and must never become part of an imported selection.
function calendarRecords(text: string, warnings: Set<string>): RecordText[] {
  const records: RecordText[] = [];
  const lines = text.replace(/\n[ \t]/g, "").split("\n");
  const cancelled = lines.some((line) => line.trim() === "METHOD:CANCEL");
  let event: RecordText | undefined;
  let skip = false;
  let nested = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (line === "BEGIN:VEVENT") {
      if (event) warnings.add("Skipped an incomplete calendar event.");
      event = { text: "" };
      nested = 0;
      skip = cancelled;
    } else if (event && line === "END:VEVENT") {
      if (skip) warnings.add("Skipped cancelled calendar events.");
      else if (nested) warnings.add("Skipped an incomplete calendar event.");
      else records.push(event);
      event = undefined;
    } else if (event && line.startsWith("BEGIN:")) {
      nested++;
    } else if (event && line.startsWith("END:")) {
      nested--;
    } else if (event && !nested) {
      const property = /^(SUMMARY|DESCRIPTION|DTSTART|STATUS)(?:;[^:]*)?:(.*)$/.exec(line);
      if (!property) continue;
      const value = property[2]!.trim();
      if (property[1] === "DTSTART") event.start = value;
      else if (property[1] === "STATUS") skip ||= value === "CANCELLED";
      else {
        if (property[1] === "SUMMARY") event.summary = value;
        event.text += " " + value.replace(/\\N/g, " ").replace(/\\([,;\\])/g, "$1");
      }
    }
  }
  if (event) warnings.add("Skipped an incomplete calendar event.");
  if (!records.length && !warnings.size) warnings.add("No calendar events found.");
  return records;
}

/** A line without other courses' codes in its titles. A timetable has no transfer
 * credits, so "(APS164 Transfer)" is part of a title too. */
function withoutTitleCodes(text: string): string {
  return blankTitleCodes(text).replace(/\([A-Z]{3}\s?\d{3}\s+TRANSFER\)/g, " ");
}

/** Course codes in a line. Four digits alone can also be a year or a time, so
 * those count only when the catalog has the course. */
function findCodes(line: string, catalog: Catalog): RegExpExecArray[] {
  return [...line.matchAll(coursePattern)].filter(
    ([, stem, suffix]) => suffix || !/\d{4}$/.test(stem!) || catalog.has(compact(stem!)),
  );
}

function compact(code: string): string {
  return code.replace(/\s/g, "");
}

/** A line without its sections, days, times and the rooms after them. A building
 * can go without a room number after a time, but "CS" after a section can't. */
function withoutDetails(line: string): string {
  return (
    line
      .replace(sectionPattern, "@")
      .replace(timePattern, "#")
      .replace(detailPattern, " ")
      // Consume only one room per time. UTM's CCT is a building, but an
      // arbitrary three-letter prefix with four digits could be a graduate course.
      .replace(/[@#][^A-Z\d]*[A-Z]{2}\s[A-Z]?\d{2,4}[A-Z]?\b|#[^A-Z\d]*(?:[A-Z]{2}|CCT\d{4})\b/g, " ")
      // "BA1130" is a room wherever it comes, since a course code has more letters.
      .replace(/[@#].*/, (rest) => rest.replace(/\b[A-Z]{2}\d{2,4}[A-G]?\b/g, "#"))
  );
}

/** What a line says besides sections, times and rooms. */
function unexplained(line: string): string {
  return withoutDetails(line)
    .replace(/\b\d[\d.]*\b/g, " ")
    .replace(/['’]/g, "")
    .replace(/[^A-Z\d]+/g, " ")
    .trim();
}

// A code that didn't parse, like "MAT13Y1 F", is another course.
const strayCode = /[A-Z]\d|\d(?!ST|ND|RD|TH)[A-Z]|\b[FSY]\b/;

/** Whether a line gives a section and then only words that can't be another
 * course, such as an instructor, a building's name or "Waitlisted". */
function isAnnotatedSection(line: string): boolean {
  const start = line.search(sectionPattern);
  if (start < 0 || /[A-Z\d]/.test(withoutDetails(line.slice(0, start)))) return false;
  // The initials of "S. Engels" and "Y. Sun" aren't terms.
  const words = withoutDetails(line.replace(/\b[A-Z]\.(?=[\s-]*[A-Z])/g, " "));
  return (
    !strayCode.test(words) && !/\b[A-Z]{3,4} \d{2,3}\b|\bCANCELL?ED\b/.test(words)
  );
}

const termWords: Record<SectionCode, string> = {
  F: "F|FALL",
  S: "S|WINTER",
  Y: "Y|FULL[ -]YEAR",
};

/** A line without the current course's own term beside a section, as in "LEC0101 F" and
 * "Term: F LEC0101". Any other term belongs to another course. */
function withoutTerm(line: string, record: RecordText, catalog: Catalog): string {
  const [, stem = "", suffix = "", stated] = findCodes(record.text, catalog)[0] ?? [];
  const terms = stated
    ? [stated as SectionCode]
    : offeringsOf(compact(stem + suffix), catalog)
        .map((course) => course.sectionCode)
        .filter((term) => !record.semester || term === record.semester || term === "Y");
  if (!terms.length) return line;
  const term = `(?:${terms.map((code) => termWords[code]).join("|")})\\b`;
  const section = sectionPattern.source;
  return line.replace(
    new RegExp(
      String.raw`^[^A-Z\d]*(?:TERM\b[^A-Z\d]*)?${term}(?:\s\d{4}\b)?(?=[^A-Z\d]*${section})|(?<=${section}[^A-Z\d]*)${term}`,
      "g",
    ),
    " ",
  );
}

const longWords = /[A-Z]{4,}/g;

/** The titles of courses, reduced to the words that lines are compared by. */
function titlesOf(courses: Iterable<Course>): string[] {
  const names = new Set([...courses].map((course) => course.name.toUpperCase()));
  return [...names].map(unexplained);
}

/** Whether what is left of a line is the title of the course a record names, or
 * of another one. */
function titleOwner(
  rest: string,
  record: RecordText,
  catalog: Catalog,
  allTitles: () => string[],
): "same" | "other" | null {
  const own = titlesOf(
    findCodes(record.text, catalog).flatMap(([, stem]) => catalog.get(compact(stem!)) ?? []),
  );
  if (own.some((title) => `${title} `.startsWith(`${rest} `))) return "same";
  if (allTitles().includes(rest)) return "other";
  const isPlace = /\b(?:BUILDING|CENTRE|COLLEGE|HALL|LIBRARY)$/.test(rest);
  const isCutFrom = (title: string) =>
    rest.length >= 12 && rest.includes(" ") && title.startsWith(rest);
  // A title in the student's own short form still takes its words from the full one.
  const words = (!strayCode.test(rest) && rest.match(longWords)) || [];
  const isShortFor = (title: string) => {
    const known = title.match(longWords) ?? [];
    return (
      words.length > 0 &&
      words.every((word) =>
        known.some((other) => other.startsWith(word) || word.startsWith(other)),
      )
    );
  };
  if (own.some((title) => isCutFrom(title) || isShortFor(title))) return "same";
  // No person or place starts this way, so it's a title that has left the timetable.
  if (/^INTRO/.test(rest)) return "other";
  // One word can be an instructor, and "University College" is a building.
  const isName = words.length < 2 || isPlace;
  const isOther = allTitles().some((title) => {
    // An instructor can come after the title.
    if (!isPlace && isCutFrom(title)) return true;
    if (title.includes(" ") && rest.startsWith(`${title} `)) return true;
    const known: string[] = title.match(longWords) ?? [];
    return !isName && words.every((word) => known.includes(word));
  });
  return isOther ? "other" : null;
}

function pastedRecords(text: string, catalog: Catalog, warnings: Set<string>): RecordText[] {
  const records: RecordText[] = [];
  let current: RecordText | undefined;
  let heading: SectionCode | undefined;
  let titles: string[] | undefined;
  const allTitles = () => (titles ??= titlesOf([...catalog.values()].flat()));
  // A line break can fall inside "(formerly ...)" in a wrapped title.
  const lines = withoutTitleCodes(text).split("\n").map(line => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    const term = /^(FALL|WINTER|FULL[ -]YEAR)(?:\s+\d{4})?\s*:?$/.exec(line);
    // In a vertical table a season immediately before a section belongs
    // to the open course. A heading before a new code starts a new group.
    if (term && current && !line.endsWith(":") && lines[index + 1]?.search(sectionPattern) === 0) {
      current.text += "\t" + semester(term[1]!) + "\t";
      continue;
    }
    if (term || /^\s*:?\s*$/.test(line.replace(FULL_SESSION, ""))) {
      heading = term ? semester(term[1]!) : undefined;
      current = undefined;
      continue;
    }
    const codes = findCodes(line, catalog);
    if (!codes.length) {
      if (current && /^[FSY]$/.test(line)) {
        current.text += "\t" + line + "\t";
        continue;
      }
      // Sections go to the course above only when nothing else on the line
      // could name a different course.
      const details = current ? withoutTerm(line, current, catalog) : line;
      const rest = unexplained(details);
      const owner = current && rest ? titleOwner(rest, current, catalog, allTitles) : null;
      if (
        current &&
        (!rest || owner === "same" || (owner !== "other" && isAnnotatedSection(details)))
      ) {
        if (line.match(sectionPattern)) current.text += " " + line;
      } else {
        warnings.add("Skipped pasted lines without a recognizable course.");
        current = undefined;
      }
      continue;
    }
    for (const [index, code] of codes.entries()) {
      const start = index === 0 ? 0 : code.index;
      current = { text: line.slice(start, codes[index + 1]?.index) };
      if (heading) current.semester = heading;
      records.push(current);
    }
  }
  return records;
}

/** Offerings of a code, which may leave out its campus digit or its credit letter. */
function offeringsOf(code: string, catalog: Catalog): Course[] {
  // Graduate codes have no campus digit, but are sometimes given one.
  return catalog.get(code) ?? catalog.get(code.replace(/(\d{4}[HY])1$/, "$1")) ?? [];
}

/** The weekday and time an event starts in Toronto, or null for an all-day one. */
function startTime(start: string): { day: number; millisofday: number } | null {
  const [, year, month, day, hour, minute, utc] =
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z?)$/.exec(start) ?? [];
  if (!year) return null;
  let date = new Date(Date.UTC(+year, +month! - 1, +day!, +hour!, +minute!));
  if (utc) {
    const local = date.toLocaleString("sv-SE", { timeZone: "America/Toronto" });
    date = new Date(`${local.replace(" ", "T")}Z`);
  }
  return {
    day: date.getUTCDay(),
    millisofday: (date.getUTCHours() * 60 + date.getUTCMinutes()) * 60_000,
  };
}

/** Tells offerings of one code apart by an event's sections, then by its time.
 * Returns more than one when both would fit. */
function narrowByEvent(offerings: Course[], record: RecordText, period: SectionCode): Course[] {
  const named = [...record.text.matchAll(sectionPattern)];
  const sectionsOf = (course: Course) =>
    course.sections.filter((section) =>
      named.some(([, kind, number]) => isSection(section, kind!, number!)),
    );
  const bySection = offerings.filter((course) => sectionsOf(course).length);
  if (bySection.length < 2) return bySection.length ? bySection : offerings;
  const start = startTime(record.start!);
  const byTime = bySection.filter((course) =>
    sectionsOf(course).some((section) =>
      section.meetingTimes.some(
        (meeting) =>
          meeting.start.day % 7 === start?.day &&
          meeting.start.millisofday === start.millisofday &&
          meeting.sessionCode.endsWith(period === "F" ? "9" : "1"),
      ),
    ),
  );
  return byTime.length ? byTime : bySection;
}

function isSection(section: Section, kind: string, number: string): boolean {
  return (
    section.teachMethod === (methods[kind] ?? kind) &&
    Number(section.sectionNumber) === Number(number)
  );
}

function resolveCourse(
  record: RecordText,
  catalog: Catalog,
  warnings: Set<string>,
): Course | undefined {
  const title = withoutTitleCodes(record.text);
  const codes = new Set<string>();
  const terms = new Set<string>();
  let fullSession = false;
  for (const [, stem, suffix = "", term] of findCodes(title, catalog)) {
    codes.add(compact(stem! + suffix));
    if (term) terms.add(term);
  }
  // Season names in free-form titles ("The Rise and Fall of Trade
  // Cooperation") aren't offering labels. Match only structured positions.
  const termText = record.summary ? withoutTitleCodes(record.summary) : title;
  // A separate term cell may follow a title. Keep conflicts with the code visible.
  for (const cell of termText.replace(coursePattern, "|").split("\t")) {
    if (/^[FSY]$/.test(cell.trim())) terms.add(cell.trim());
  }
  const fields = termText
    .replace(coursePattern, "|")
    .replace(sectionPattern, "|")
    .split(/[\t|]|\b(?:TERM|SECTION\s*CODE)\b|[([]/);
  for (const field of fields) {
    if (FULL_SESSION.test(field)) {
      fullSession = true;
      continue;
    }
    const label = /^\s*[:=-]?\s*(FALL|WINTER|FULL[ -]YEAR)\b(?=\s*(?:$|\d{4}\b|SEMESTER\b|[)\],:;/–—-]|OR\b))/.exec(field);
    if (!label) continue;
    terms.add(semester(label[1]!));
    const next = /^\s*(?:[,/]|OR\b)\s*(FALL|WINTER|FULL[ -]YEAR)\b/.exec(field.slice(label[0].length));
    if (next) terms.add(semester(next[1]!));
  }
  for (const [, term] of record.text.matchAll(/\b(?:TERM|SECTION\s*CODE)\s*[:=-]?\s*([FSY])\b/g)) {
    terms.add(term!);
  }
  if (!codes.size) {
    warnings.add("Skipped calendar events without a recognizable course.");
    return;
  }
  if (codes.size > 1 || terms.size > 1 || /\b[FSY](?:\s*[,/]\s*|\s+OR\s+)[FSY]\b/.test(record.text)) {
    warnings.add("Skipped ambiguous entries with multiple course codes or terms.");
    return;
  }
  const code = [...codes][0]!;
  let term = [...terms][0];
  let period = record.semester;
  if (record.start !== undefined) {
    const date = /^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/.exec(record.start);
    const month = Number(date?.[2]);
    const day = Number(date?.[3]);
    if (
      !date ||
      !month ||
      month > 12 ||
      !day ||
      day > new Date(Date.UTC(Number(date[1]), month, 0)).getUTCDate() ||
      (month > 4 && month < 9)
    ) {
      warnings.add("Skipped events with invalid dates or outside fall and winter.");
      return;
    }
    period = month >= 9 ? "F" : "S";
  }
  let offerings = offeringsOf(code, catalog);
  if (!offerings.length && /\dY$/.test(code)) {
    // No full-credit course has this number, so the Y can only be the term.
    offerings = offeringsOf(code.slice(0, -1), catalog);
    term ??= "Y";
  }
  let matches = offerings.filter(
    (course) =>
      (!term || term === course.sectionCode) &&
      (!period || period === course.sectionCode || course.sectionCode === "Y"),
  );
  if (fullSession && !term) {
    const fullYear = matches.filter((course) => course.sectionCode === "Y");
    if (!fullYear.length && !period) {
      warnings.add("Skipped ambiguous entries with multiple course codes or terms.");
      return;
    }
    if (fullYear.length) matches = fullYear;
  }
  // Only between terms of one course. A short code shared by two campuses stays ambiguous.
  if (record.start !== undefined && new Set(matches.map((course) => course.code)).size === 1) {
    matches = narrowByEvent(matches, record, period!);
  }
  if (!matches.length) {
    warnings.add("Some courses or terms did not match the catalog. Check the code and term.");
    return;
  }
  if (matches.length > 1) {
    warnings.add("Some courses were ambiguous. Include the full course code and term (F, S or Y).");
    return;
  }
  const course = matches[0]!;
  if (course.cancelInd === "Y" || !course.sections.some((s) => s.cancelInd !== "Y")) {
    warnings.add(`${course.code} ${course.sectionCode} is cancelled or has no active sections.`);
    return;
  }
  const year = record.start?.slice(0, 4);
  if (
    year &&
    course.sessions.length &&
    !course.sessions.some((session) => session.includes(year))
  ) {
    warnings.add("Some events are from a different academic year. Check their sections.");
  }
  return course;
}

/** Pure, local import. Only catalog values and fixed messages leave this function. */
export function matchAcornTimetable(
  text: string,
  courses: readonly Course[],
): { entries: Entry[]; warnings: string[] } {
  const warnings = new Set<string>();
  const normalized = text.replace(/\r\n?/g, "\n").trim().toUpperCase();
  if (!normalized) return { entries: [], warnings: ["No courses found."] };
  const catalog = new Map<string, Course[]>();
  for (const course of courses) {
    const { code } = course;
    // Typed codes can stop at the credit letter or the digits.
    for (const key of new Set([code, code.replace(/([HY])\d$/, "$1"), code.replace(/[HY]\d?$/, "")])) {
      const list = catalog.get(key) ?? [];
      list.push(course);
      catalog.set(key, list);
    }
  }

  const records = /^BEGIN:V(?:CALENDAR|EVENT)\s*$/m.test(normalized)
    ? calendarRecords(normalized, warnings)
    : pastedRecords(normalized, catalog, warnings);

  // null records a conflict permanently so another occurrence cannot "win".
  const selections = new Map<Course, Map<string, Section | null>>();
  for (const record of records) {
    if (/\bCANCELL?ED\b/.test(record.text)) {
      warnings.add("Skipped cancelled classes.");
      continue;
    }
    const course = resolveCourse(record, catalog, warnings);
    if (!course) continue;
    const label = `${course.code} ${course.sectionCode}`;
    const chosen = selections.get(course) ?? new Map<string, Section | null>();
    selections.set(course, chosen);
    for (const [, kind, number] of record.text.matchAll(sectionPattern)) {
      const method = methods[kind!] ?? kind!;
      const candidates = course.sections.filter((s) => isSection(s, kind!, number!));
      const section = candidates[0];
      if (candidates.length !== 1 || !section || section.cancelInd === "Y") {
        warnings.add(`${label} has an unmatched, ambiguous or cancelled section.`);
        continue;
      }
      if (chosen.has(method) && chosen.get(method) !== section) {
        chosen.set(method, null);
        warnings.add(`${label} has conflicting ${method} sections. Left ${method} on Auto.`);
      } else {
        chosen.set(method, section);
      }
    }
  }

  const entries: Entry[] = [];
  for (const [course, choices] of selections) {
    const active = course.sections.filter((s) => s.cancelInd !== "Y");
    const required = new Set(active.map((s) => s.teachMethod));
    const sections = [...choices.values()].filter((s): s is Section => s !== null);
    const chosen: PinnedCourse["chosen"] = {};
    const label = `${course.code} ${course.sectionCode}`;
    if (selectionSatisfiesLinkage(sections)) {
      for (const section of sections) chosen[section.teachMethod] = section.name;
    } else {
      warnings.add(`${label} has incompatible linked sections. Left all sections on Auto.`);
    }
    const missing = [...required].filter((method) => !chosen[method]);
    if (missing.length) warnings.add(`${label} is incomplete. ${missing.join(", ")} left on Auto.`);
    entries.push({
      pin: { courseCode: course.code, sectionCode: course.sectionCode, chosen },
      missing,
    });
  }
  if (!entries.length && !warnings.size) warnings.add("No courses found.");
  return { entries, warnings: [...warnings] };
}
