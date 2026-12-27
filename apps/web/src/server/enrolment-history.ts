import type { Course } from "@better-ttb/shared";

const toronto = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function torontoDay(seconds: number): string {
  return toronto.format(seconds * 1000);
}

function cycle(course: Course): string | null {
  const first = course.sessions.slice().sort()[0];
  if (!first || !/^\d{4}[159]$/.test(first)) return null;
  return first.endsWith("1") ? `${Number(first.slice(0, 4)) - 1}9` : first;
}

function count(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function snapshotRows(courses: Course[]) {
  return courses.flatMap((course) => {
    const session = cycle(course);
    if (!session || course.cancelInd === "Y") return [];
    const sections: Record<string, [number, number | null, number | null]> = {};
    for (const section of course.sections) {
      if (section.teachMethod !== course.primaryTeachMethod || section.cancelInd === "Y") {
        continue;
      }
      const enrolled = count(section.currentEnrolment);
      // A partial roster would create a spurious drop.
      if (enrolled === null || !section.name || Object.hasOwn(sections, section.name)) {
        return [];
      }
      sections[section.name] = [enrolled, count(section.currentWaitlist), count(section.maxEnrolment)];
    }
    if (!Object.keys(sections).length) return [];
    return [{ code: course.code, session, term: course.sectionCode, sections }];
  });
}

// First observation per Toronto day. One statement per page, in the same
// transaction and guarded by the same lease as the catalog and cursor writes.
export const insertSnapshots = `
  INSERT INTO enrolment_snapshots (code, session, section_code, day, observed_at, sections_json)
  SELECT value ->> 'code', value ->> 'session', value ->> 'term', ?, ?, value -> 'sections'
  FROM json_each(?)
  WHERE EXISTS (
    SELECT 1 FROM scrape_runs WHERE id = ? AND status = 'running' AND lease_expires_at = ?
  )
  ON CONFLICT(code, session, section_code, day) DO NOTHING
`;

export interface DailyEnrolment {
  roster: string;
  day: string;
  observed_at: number;
  source: "archive" | "ttb";
  enrolled: number | null;
  waitlist: number | null;
  capacity: number | null;
  combined_count: number | null;
}

// Group before paginating so a page never splits a course's lectures.
export async function readEnrolmentPage(
  db: D1Database,
  offering: { code: string; session: string; sectionCode: Course["sectionCode"] },
  afterDay = "",
) {
  const limit = 100;
  const { results } = await db.prepare(`
    SELECT day, observed_at, source, SUM(enrolled) AS enrolled,
           GROUP_CONCAT(section_name, ',' ORDER BY section_name) AS roster,
           CASE WHEN COUNT(waitlist) = COUNT(*) THEN SUM(waitlist) END AS waitlist,
           CASE WHEN COUNT(capacity) = COUNT(*) THEN SUM(capacity) END AS capacity,
           SUM(combined_count) AS combined_count
    FROM enrolment_history
    WHERE code = ? AND session = ? AND section_code = ? AND day > ?
    GROUP BY day, observed_at, source ORDER BY day LIMIT ?
  `).bind(offering.code, offering.session, offering.sectionCode, afterDay, limit + 1)
    .all<DailyEnrolment>();
  const days = results.slice(0, limit);
  return { days, nextDay: results.length > limit ? days[limit - 1]!.day : null };
}
