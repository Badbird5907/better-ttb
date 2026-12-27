import { torontoDay } from "../apps/web/src/server/enrolment-history";

export interface ArchiveCourse {
  code: string;
  faculty: string;
  timeIntervals: number[];
  meetings: {
    meetingNumber: string;
    enrollmentLogs: number[];
    createdAt: number;
    isCancelled?: boolean;
  }[];
}

export interface Deadlines {
  fallWaitlistClosed: number;
  winterWaitlistClosed: number;
  fallEnrollmentEnd: number;
  winterEnrollmentEnd: number;
}

export interface ArchiveSeries {
  code: string;
  session: string;
  term: string;
  closed: number;
  end: number;
  days: Record<string, [number, Record<string, number>]>;
}

export function archiveSeries(
  course: ArchiveCourse,
  session: string,
  deadlines: Deadlines,
): ArchiveSeries | null {
  const code = course.code.slice(0, -1);
  const term = course.code.slice(-1);
  const closed = term === "S" ? deadlines.winterWaitlistClosed : deadlines.fallWaitlistClosed;
  const end = term === "S" ? deadlines.winterEnrollmentEnd : deadlines.fallEnrollmentEnd;
  if (!Number.isSafeInteger(closed) || !Number.isSafeInteger(end) || closed <= 0 || end < closed) {
    throw new Error(`Invalid ARTSC deadlines for ${session} ${term}`);
  }

  const times = course.timeIntervals;
  const lectures = course.meetings.filter(
    (m) => m.meetingNumber.startsWith("LEC") && !m.isCancelled,
  );
  // A short array can mean a section disappeared partway through the
  // session. We don't know which timestamps correspond to its counts.
  if (!lectures.length || new Set(lectures.map((m) => m.meetingNumber)).size !== lectures.length ||
      lectures.some((m) => m.enrollmentLogs.length !== times.length)) return null;

  const days: ArchiveSeries["days"] = {};
  for (const [index, time] of times.entries()) {
    if (!Number.isSafeInteger(time) || time <= 0) continue;
    const day = torontoDay(time);
    if (days[day] && days[day][0] <= time) continue;
    const counts: Record<string, number> = {};
    let valid = true;
    for (const lecture of lectures) {
      // The archive pads time before a meeting was created with zeros.
      if (time < lecture.createdAt) continue;
      const n = lecture.enrollmentLogs[index];
      if (n === undefined || !Number.isSafeInteger(n) || n < 0) {
        valid = false;
        break;
      }
      counts[lecture.meetingNumber] = n;
    }
    if (valid && Object.keys(counts).length) days[day] = [time, counts];
  }
  if (!Object.keys(days).length) return null;
  return { code, session, term, closed, end, days };
}

// Merge only unseen dates on a rerun. Never rewrite first-party observations.
export const importArchive = `
  INSERT INTO enrolment_archive
    (code, session, section_code, waitlist_closed_at, enrolment_end_at, days_json)
  SELECT value ->> 'code', value ->> 'session', value ->> 'term',
         value ->> 'closed', value ->> 'end', value -> 'days'
  FROM json_each(?) WHERE true
  ON CONFLICT(code, session, section_code) DO UPDATE SET
    days_json = json_patch(excluded.days_json, enrolment_archive.days_json)
  WHERE excluded.days_json <> enrolment_archive.days_json
`;
