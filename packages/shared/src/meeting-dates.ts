import type { MeetingTime } from "./ttb-api";
import { FALL_2026, WINTER_2027 } from "./time";

export const TERM_DATE_BOUNDS = {
  fall: {
    // TODO: Fetch real academic dates from the registrar instead of using phase constants.
    start: "2026-09-08",
    end: "2026-12-08",
    /** Monday of reading week. */
    readingWeek: "2026-10-26",
  },
  winter: {
    // TODO: Fetch real academic dates from the registrar instead of using phase constants.
    start: "2027-01-11",
    end: "2027-04-09", // Final regular class day. UTM and UTSC make up Good Friday on April 12.
    readingWeek: "2027-02-15",
  },
} as const;

type Term = keyof typeof TERM_DATE_BOUNDS;
const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

/** The feed counts from the first occurrence of this weekday, even after Labour Day. */
export function firstMeetingDate(term: Term, meeting: MeetingTime): string {
  const { start } = TERM_DATE_BOUNDS[term];
  const first = meeting.weeklyStart && meeting.weeklyStart > start ? meeting.weeklyStart : start;
  const day = new Date(first).getUTCDay() || 7;
  const offset = (meeting.start.day - day + 7) % 7;
  return addDays(first, offset + (meeting.repetitionTime === "SECOND_AND_FOURTH_WEEK" ? 7 : 0));
}

/** A start alone cannot establish what happens after a campus-specific break. */
export function confirmedWeeks(meeting: MeetingTime, term = sessionTerm(meeting)): string[] {
  const alternate = meeting.alternateWeeks;
  if (alternate?.weeks) return alternate.weeks;
  if (!term || alternate?.campus || (alternate && !alternate.start)) {
    return alternate?.start ? [alternate.start] : [];
  }

  const { end, readingWeek } = TERM_DATE_BOUNDS[term];
  const first = alternate?.start ?? addDays(firstMeetingDate(term, meeting), 1 - meeting.start.day);
  const last = alternate && first < readingWeek ? addDays(readingWeek, -7) : end;
  const weeks: string[] = [];
  for (let week = first; week <= last; week = addDays(week, 14)) weeks.push(week);
  return weeks;
}

function sessionTerm(meeting: MeetingTime): Term | undefined {
  if (meeting.sessionCode === FALL_2026) return "fall";
  if (meeting.sessionCode === WINTER_2027) return "winter";
}
