import {
  selectionSatisfiesLinkage,
  type Course,
  type Section,
  type SectionCode,
} from "@better-ttb/shared";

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

// The credit suffix (e.g. Y1) is part of the code. Only the following F/S/Y
// identifies the offering. A shortened section like LEC101 isn't a course.
const coursePattern =
  /\b(?!LEC|TUT|PRA|LAB|SEM)([A-Z]{3}\s*\d{4}[HY]|[A-Z]{3}\s*\d{3}|[A-Z]{4}\s*\d{2})(?:\s*([HY]\d))?(?:[\s:.,(/\[–—-]*([FSY]))?\b/g;
const sectionPattern =
  /\b(LECTURE|TUTORIAL|PRACTICAL|LABORATORY|LAB|SEMINAR|LEC|TUT|PRA|SEM|[A-Z]{3}(?=[\s:-]*\d{4}\b))[\s:#-]*(\d{1,4})\b/g;
const methods: Record<string, string> = {
  LECTURE: "LEC",
  TUTORIAL: "TUT",
  PRACTICAL: "PRA",
  LABORATORY: "PRA",
  LAB: "PRA",
  SEMINAR: "SEM",
};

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

// Historical aliases in titles must not start a second pasted record.
function withoutAliases(text: string): string {
  return text.replace(/\((?:FORMERLY|FORMALLY)\s+[A-Z]{3}\s*\d{3}[HY]\d\)/g, " ");
}

function pastedRecords(text: string, warnings: Set<string>): RecordText[] {
  const records: RecordText[] = [];
  let current: RecordText | undefined;
  let heading: SectionCode | undefined;
  for (const raw of text.split("\n")) {
    const line = withoutAliases(raw).trim();
    if (!line) continue;
    const term = /^(FALL|WINTER|FULL[ -]YEAR)(?:\s+\d{4})?\s*:?$/.exec(line);
    if (term) {
      heading = semester(term[1]!);
      current = undefined;
      continue;
    }
    const codes = [...line.matchAll(coursePattern)];
    if (!codes.length) {
      if (current && line.match(sectionPattern)) current.text += " " + line;
      else {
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

function resolveCourse(
  record: RecordText,
  catalog: Map<string, Course[]>,
  warnings: Set<string>,
): Course | undefined {
  const title = withoutAliases(record.text);
  const codes = new Set<string>();
  const terms = new Set<string>();
  for (const [, stem, suffix, term] of title.matchAll(coursePattern)) {
    codes.add(stem!.replace(/\s/g, "") + (suffix ?? ""));
    if (term) terms.add(term);
  }
  // Season names in free-form titles ("The Rise and Fall of Trade
  // Cooperation") aren't offering labels. Match only structured positions.
  const termText = record.summary ? withoutAliases(record.summary) : title;
  const fields = termText
    .replace(coursePattern, "|")
    .replace(sectionPattern, "|")
    .split(/\||\b(?:TERM|SECTION\s*CODE)\b|[([]/);
  for (const field of fields) {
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
  const term = [...terms][0];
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
  const matches = (catalog.get(code) ?? []).filter(
    (course) =>
      (!term || term === course.sectionCode) &&
      (!period || period === course.sectionCode || course.sectionCode === "Y"),
  );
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
  const records = /^BEGIN:V(?:CALENDAR|EVENT)\s*$/m.test(normalized)
    ? calendarRecords(normalized, warnings)
    : pastedRecords(normalized, warnings);

  const catalog = new Map<string, Course[]>();
  for (const course of courses) {
    for (const key of new Set([course.code, course.code.replace(/[HY]\d$/, "")])) {
      const list = catalog.get(key) ?? [];
      list.push(course);
      catalog.set(key, list);
    }
  }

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
      const candidates = course.sections.filter(
        (s) => s.teachMethod === method && Number(s.sectionNumber) === Number(number),
      );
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
