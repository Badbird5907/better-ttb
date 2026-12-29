import { meetingLocationLabel, type DayNumber, type MeetingTime } from "@better-ttb/shared";

import { CALENDAR_TIME_ZONE, TERM_DATE_BOUNDS } from "@/lib/term-dates";
import {
  activeMeetingsForTerm,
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
    TERMS.forEach((term) => {
      if (!courseAppliesToTerm(selection.course.sectionCode, term)) {
        return;
      }

      activeMeetingsForTerm(selection.section, term).forEach((meeting, index) => {
        if (isManualMeeting(meeting) || weeksUnknown(meeting)) {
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

/** Says which classes the export leaves out, because their dates are not known. */
export function calendarOmissions(
  selectedSections: readonly SelectedTimetableSection[],
): string[] {
  // Manual slots have a weekday and time but no dates, even for the first event.
  const manual = sectionsMeeting(selectedSections, isManualMeeting);
  const alternate = sectionsMeeting(selectedSections, weeksUnknown);
  const notes: string[] = [];

  if (manual.length > 0) {
    notes.push(`Manual dates unavailable. Check ACORN for omitted meetings: ${manual.join(", ")}`);
  }
  if (alternate.length > 0) {
    notes.push(
      `Omitted because they meet every other week and the timetable does not say which: ${alternate.join(", ")}`,
    );
  }

  return notes;
}

function sectionsMeeting(
  selectedSections: readonly SelectedTimetableSection[],
  matches: (meeting: MeetingTime) => boolean,
): string[] {
  return selectedSections.flatMap(({ course, section }) =>
    TERMS.filter(
      (term) =>
        courseAppliesToTerm(course.sectionCode, term) &&
        activeMeetingsForTerm(section, term).some(matches),
    ).map((term) => `${course.code} ${section.name} (${term})`),
  );
}

function weeksUnknown(meeting: MeetingTime): boolean {
  return meeting.alternateWeeks?.start === null;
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
    `RRULE:FREQ=WEEKLY${rule}`,
    "END:VEVENT",
  ]);
}

/** The repeating events one meeting needs: a single one unless its weeks skip a break. */
function meetingSeries(
  meeting: MeetingTime,
  term: Term,
): Array<{ firstDate: string; rule: string }> {
  const { start, end } = TERM_DATE_BOUNDS[term];
  const until = `;UNTIL=${compactDate(end)}T235959Z`;
  const alternate = meeting.alternateWeeks;

  if (!alternate?.start) {
    const interval = isAlternatingMeeting(meeting) ? ";INTERVAL=2" : "";
    const firstDate = firstMeetingDate(term, meeting.start.day, meeting.repetitionTime);
    return [{ firstDate, rule: `${interval}${until}` }];
  }

  const dateIn = (monday: string) => addDays(monday, meeting.start.day - 1);

  if (!alternate.weeks) {
    const first = dateIn(alternate.start);
    // The first Monday of fall is Labour Day, before classes start.
    return [{ firstDate: first < start ? addDays(first, 14) : first, rule: `;INTERVAL=2${until}` }];
  }

  const series: Array<{ firstDate: string; count: number }> = [];

  for (const date of alternate.weeks.map(dateIn).filter((date) => date >= start && date <= end)) {
    const current = series.at(-1);

    if (current && date === addDays(current.firstDate, 14 * current.count)) {
      current.count += 1;
    } else {
      series.push({ firstDate: date, count: 1 });
    }
  }

  return series.map(({ firstDate, count }) => ({ firstDate, rule: `;INTERVAL=2;COUNT=${count}` }));
}

function firstMeetingDate(
  term: Term,
  day: DayNumber,
  repetitionTime: MeetingTime["repetitionTime"],
): string {
  const first = firstDateOnOrAfter(TERM_DATE_BOUNDS[term].start, day);

  if (repetitionTime === "SECOND_AND_FOURTH_WEEK") {
    return addDays(first, 7);
  }

  return first;
}

function firstDateOnOrAfter(startIsoDate: string, day: DayNumber): string {
  let date = parseIsoDate(startIsoDate);

  while (dayNumberForDate(date) !== day) {
    date = addUtcDays(date, 1);
  }

  return formatIsoDate(date);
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

function addDays(isoDate: string, days: number): string {
  return formatIsoDate(addUtcDays(parseIsoDate(isoDate), days));
}

function parseIsoDate(isoDate: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);

  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dayNumberForDate(date: Date): DayNumber {
  const day = date.getUTCDay();
  return (day === 0 ? 7 : day) as DayNumber;
}

function formatIsoDate(date: Date): string {
  return `${date.getUTCFullYear().toString().padStart(4, "0")}-${(date.getUTCMonth() + 1)
    .toString()
    .padStart(2, "0")}-${date.getUTCDate().toString().padStart(2, "0")}`;
}
