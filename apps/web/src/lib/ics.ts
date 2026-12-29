import {
  addDays, confirmedWeeks, FALL_2026, firstMeetingDate, meetingLocationLabel,
  WINTER_2027, type MeetingTime,
} from "@better-ttb/shared";

import { CALENDAR_TIME_ZONE, TERM_DATE_BOUNDS } from "@/lib/term-dates";
import {
  activeMeetingsForTerm,
  meetingsForTerm,
  courseAppliesToTerm,
  isManualMeeting,
  type SelectedTimetableSection,
  type Term,
} from "@/lib/timetable";

interface BuildIcsOptions {
  calendarName: string;
  selectedSections: readonly SelectedTimetableSection[];
  now?: Date;
}

const TERMS: Term[] = ["fall", "winter"];
const CRLF = "\r\n";

export function buildIcsCalendar({
  calendarName,
  selectedSections,
  now = new Date(),
}: BuildIcsOptions): string {
  const dtstamp = formatUtcDateTime(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//better-ttb//Timetable Export//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
  ];
  const events: string[] = [];

  selectedSections.forEach((selection) => {
    if (isCancelled(selection)) return;
    TERMS.forEach((term) => {
      if (!courseAppliesToTerm(selection.course.sectionCode, term)) {
        return;
      }

      activeMeetingsForTerm(selection.section, term).forEach((meeting, index) => {
        if (isManualMeeting(meeting) || weeksUnknown(meeting) || meeting.weeklyStart === null) {
          return;
        }
        events.push(
          ...eventLines({
            selection,
            term,
            meeting,
            meetingIndex: index,
            dtstamp,
          }),
        );
      });
    });
  });

  const omissions = calendarOmissions(selectedSections);
  if (omissions.length > 0) {
    lines.push(`X-WR-CALDESC:${escapeIcsText(omissions.join(". "))}`);
  }
  lines.push(...vtimezoneLines(), ...events, "END:VCALENDAR");

  return `${lines.map(foldIcsLine).join(CRLF)}${CRLF}`;
}

export function foldIcsLine(line: string): string {
  if (line.length <= 75) {
    return line;
  }

  const chunks: string[] = [];
  let rest = line;

  while (rest.length > 75) {
    chunks.push(rest.slice(0, 75));
    rest = ` ${rest.slice(75)}`;
  }

  chunks.push(rest);
  return chunks.join(CRLF);
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function isCancelled({ course, section }: SelectedTimetableSection): boolean {
  return course.cancelInd === "Y" || section.cancelInd === "Y";
}

/** Explain which classes the calendar leaves out or cuts short. */
export function calendarOmissions(
  selections: readonly SelectedTimetableSection[],
): string[] {
  const cancelled = selections.filter(isCancelled).map(({ course, section }) =>
    `${course.code} ${course.sectionCode} ${section.name}`);
  const selectedSections = selections.filter(selection => !isCancelled(selection));
  // Manual slots have a weekday and time but no dates, even for the first event.
  const manual = sectionsMeeting(selectedSections, isManualMeeting);
  const weekly = sectionsMeeting(selectedSections, (meeting) => meeting.weeklyStart === null);
  const alternate = sectionsMeeting(selectedSections, (meeting) =>
    weeksUnknown(meeting) && !meeting.alternateWeeks?.campus,
  );
  const unconfirmed = sectionsMeeting(selectedSections, noConfirmedCampusDates);
  const tests = sectionsMeeting(selectedSections, (meeting) => !!meeting.reservedTest);
  const starts = sectionsMeeting(selectedSections, (meeting, term) =>
    firstWeekOnly(meeting) && !noConfirmedCampusDates(meeting, term),
  );
  const cutShort = sectionsMeeting(selectedSections, stopsAtReadingWeek);
  const notes: string[] = [];
  if (cancelled.length) notes.push(`Omitted cancelled sections: ${cancelled.join(", ")}`);
  for (const { course, section } of selectedSections) {
    for (const meeting of section.meetingTimes) {
      const date = meeting.alternateWeeks?.makeUpDate;
      if (date) notes.push(`Check the course for the time of the omitted make-up class on ${date} (${course.code} ${section.name})`);
    }
  }

  if (tests.length > 0) {
    notes.push(`Omitted reserved test times. Check the syllabus for dates: ${tests.join(", ")}`);
  }
  if (starts.length > 0) {
    notes.push(`Only the first biweekly meeting is confirmed. Check later dates: ${starts.join(", ")}`);
  }
  if (manual.length > 0) {
    notes.push(`Manual dates unavailable. Check ACORN for omitted meetings: ${manual.join(", ")}`);
  }
  if (weekly.length > 0) {
    notes.push(`Omitted meetings with unconfirmed start dates. Check the course notes: ${weekly.join(", ")}`);
  }
  if (alternate.length > 0) {
    notes.push(
      `Omitted because they meet every other week and the timetable does not say which: ${alternate.join(", ")}`,
    );
  }
  if (unconfirmed.length > 0) {
    notes.push(
      `Omitted because biweekly dates could not be confirmed. Check the syllabus: ${unconfirmed.join(", ")}`,
    );
  }
  if (cutShort.length > 0) {
    notes.push(
      `Included only up to reading week because the timetable does not give the later dates: ${cutShort.join(", ")}`,
    );
  }

  return notes;
}

function sectionsMeeting(
  selectedSections: readonly SelectedTimetableSection[],
  matches: (meeting: MeetingTime, term: Term) => boolean,
): string[] {
  return selectedSections.flatMap(({ course, section }) =>
    TERMS.filter(
      (term) =>
        courseAppliesToTerm(course.sectionCode, term) &&
        meetingsForTerm(section, term).some((meeting) => matches(meeting, term)),
    ).map((term) => `${course.code} ${section.name} (${term})`),
  );
}

function weeksUnknown(meeting: MeetingTime): boolean {
  return meeting.alternateWeeks?.start === null;
}

// A group's first date alone does not establish its rotation after a break.
export function firstWeekOnly(meeting: MeetingTime): boolean {
  const weeks = meeting.alternateWeeks;
  return !!weeks?.campus && !!weeks.start && !weeks.weeks;
}

export function noConfirmedCampusDates(meeting: MeetingTime, term: Term): boolean {
  const weeks = meeting.alternateWeeks;
  return !!weeks?.campus && (!weeks.start || meetingSeries(meeting, term).length === 0);
}

/**
 * A note that gives only the first week, such as "bi-weekly starting the week
 * of Sept 14", leaves open whether reading week counts as one of the two.
 */
function stopsAtReadingWeek(meeting: MeetingTime, term: Term): boolean {
  const alternate = meeting.alternateWeeks;
  return Boolean(
    !firstWeekOnly(meeting) &&
      alternate?.start &&
      !alternate.weeks &&
      alternate.start < TERM_DATE_BOUNDS[term].readingWeek,
  );
}

function eventLines({
  selection,
  term,
  meeting,
  meetingIndex,
  dtstamp,
}: {
  selection: SelectedTimetableSection;
  term: Term;
  meeting: MeetingTime;
  meetingIndex: number;
  dtstamp: string;
}): string[] {
  const location = meetingLocationLabel(meeting.building, selection.section, " ");
  const summary = `${selection.course.code} ${selection.section.name}`;
  const description = `${selection.course.name}\n${selection.teachMethod} ${selection.section.name}\nSection code: ${selection.course.sectionCode}${
    meeting.alternateWeeks
      ? "\nEvery other week, from the course note. Confirm the dates with the course."
      : ""
  }${
    firstWeekOnly(meeting)
      ? "\nOnly the first meeting is included. Check the syllabus for later dates."
      : stopsAtReadingWeek(meeting, term)
      ? "\nStops at reading week because the note does not give the later dates."
      : ""
  }`;

  return meetingSeries(meeting, term).flatMap(({ firstDate, rule }, seriesIndex) => [
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(uidFor(selection, term, meetingIndex, seriesIndex))}`,
    `DTSTAMP:${dtstamp}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DTSTART;TZID=${CALENDAR_TIME_ZONE}:${dateTimeForMeeting(firstDate, meeting.start.millisofday)}`,
    `DTEND;TZID=${CALENDAR_TIME_ZONE}:${dateTimeForMeeting(firstDate, meeting.end.millisofday)}`,
    ...(firstWeekOnly(meeting) ? [] : [`RRULE:FREQ=WEEKLY${rule}`]),
    ...campusExceptions(selection.course.faculty.code, meeting, term, firstDate),
    "END:VEVENT",
  ]);
}

// https://www.utm.utoronto.ca/registrar/dates
// https://www.utsc.utoronto.ca/registrar/fall-2026-winter-2027-academic-dates
const CAMPUS_DATES = {
  fall: { session: FALL_2026, holiday: "2026-10-12", makeUp: "2026-12-08" },
  winter: { session: WINTER_2027, holiday: "2027-03-26", makeUp: "2027-04-12" },
};

function campusExceptions(faculty: string, meeting: MeetingTime, term: Term, firstDate: string): string[] {
  const { session, holiday, makeUp } = CAMPUS_DATES[term];
  if ((faculty !== "ERIN" && faculty !== "SCAR") || meeting.sessionCode !== session ||
      meeting.alternateWeeks || meeting.repetitionTime !== "ONCE_A_WEEK") return [];

  const { readingWeek, end } = TERM_DATE_BOUNDS[term];
  const { day, millisofday } = meeting.start;
  const lines: string[] = [];
  const at = (date: string) => `TZID=${CALENDAR_TIME_ZONE}:${dateTimeForMeeting(date, millisofday)}`;
  const occurs = (date: string) =>
    date >= firstDate && date <= end && new Date(date).getUTCDay() === day % 7;

  // UTSC's winter break also includes the preceding weekend.
  if (day <= 5 || (faculty === "SCAR" && term === "winter")) {
    const monday = day <= 5 ? readingWeek : addDays(readingWeek, -7);
    const skipped = addDays(monday, day - 1);
    if (occurs(skipped)) lines.push(`EXDATE;${at(skipped)}`);
  }
  // A make-up day follows the missed weekday's schedule instead of its own.
  if (occurs(makeUp)) lines.push(`EXDATE;${at(makeUp)}`);
  if (occurs(holiday)) lines.push(`EXDATE;${at(holiday)}`, `RDATE;${at(makeUp)}`);
  return lines;
}

/** The repeating events one meeting needs: a single one unless its weeks skip a break. */
function meetingSeries(
  meeting: MeetingTime,
  term: Term,
): Array<{ firstDate: string; rule: string }> {
  const { start, end } = TERM_DATE_BOUNDS[term];
  const alternate = meeting.alternateWeeks;

  if (!alternate?.start) {
    const interval = isAlternatingMeeting(meeting) ? ";INTERVAL=2" : "";
    const firstDate = firstMeetingDate(term, meeting);
    return [{ firstDate, rule: `${interval};UNTIL=${compactDate(end)}T235959Z` }];
  }

  const weeks = confirmedWeeks(meeting, term);
  const dates = weeks
    .map((monday) => addDays(monday, meeting.start.day - 1))
    // The first Monday of fall is Labour Day, before classes start.
    .filter((date) => date >= start && date <= end);
  const series: Array<{ firstDate: string; count: number }> = [];

  for (const date of dates) {
    const current = series.at(-1);

    if (current && date === addDays(current.firstDate, 14 * current.count)) {
      current.count += 1;
    } else {
      series.push({ firstDate: date, count: 1 });
    }
  }

  return series.map(({ firstDate, count }) => ({ firstDate, rule: `;INTERVAL=2;COUNT=${count}` }));
}

function dateTimeForMeeting(isoDate: string, millisofday: number): string {
  const totalMinutes = Math.floor(millisofday / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${compactDate(isoDate)}T${hours.toString().padStart(2, "0")}${minutes
    .toString()
    .padStart(2, "0")}00`;
}

function isAlternatingMeeting(meeting: MeetingTime): boolean {
  return (
    meeting.repetitionTime === "FIRST_AND_THIRD_WEEK" ||
    meeting.repetitionTime === "SECOND_AND_FOURTH_WEEK"
  );
}

function uidFor(
  selection: SelectedTimetableSection,
  term: Term,
  meetingIndex: number,
  seriesIndex: number,
): string {
  const series = seriesIndex > 0 ? `-${seriesIndex}` : "";
  return `${selection.course.code}-${selection.section.name}-${term}-${meetingIndex}${series}@better-ttb`;
}

function vtimezoneLines(): string[] {
  return [
    "BEGIN:VTIMEZONE",
    `TZID:${CALENDAR_TIME_ZONE}`,
    "BEGIN:DAYLIGHT",
    "TZOFFSETFROM:-0500",
    "TZOFFSETTO:-0400",
    "TZNAME:EDT",
    "DTSTART:19700308T020000",
    "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
    "END:DAYLIGHT",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:-0400",
    "TZOFFSETTO:-0500",
    "TZNAME:EST",
    "DTSTART:19701101T020000",
    "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];
}

function formatUtcDateTime(date: Date): string {
  return `${date.getUTCFullYear().toString().padStart(4, "0")}${(date.getUTCMonth() + 1)
    .toString()
    .padStart(2, "0")}${date.getUTCDate().toString().padStart(2, "0")}T${date
    .getUTCHours()
    .toString()
    .padStart(2, "0")}${date.getUTCMinutes().toString().padStart(2, "0")}${date
    .getUTCSeconds()
    .toString()
    .padStart(2, "0")}Z`;
}

function compactDate(isoDate: string): string {
  return isoDate.replaceAll("-", "");
}
