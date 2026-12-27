import { dayNumber, offeringKey, type CourseHistory, type Offering } from "@/lib/course-history";
import { readEnrolmentPage, torontoDay, type DailyEnrolment } from "./enrolment-history";

// ARTSC AAtcconstants.json from ICPRplshelp/Enrollment-Data. Each pair is
// [first day after enrolment closes, last late-withdrawal day]. Summer uses
// the first/second half in place of fall/winter. Never infer dates for a new cycle.
const windows: Record<string, [[string, string], [string, string]]> = {
  "20229": [
    ["2022-09-22", "2022-12-06"],
    ["2023-01-23", "2023-04-05"],
  ],
  "20235": [
    ["2023-05-15", "2023-06-19"],
    ["2023-07-11", "2023-08-14"],
  ],
  "20239": [
    ["2023-09-21", "2023-12-07"],
    ["2024-01-22", "2024-04-08"],
  ],
  "20245": [
    ["2024-05-13", "2024-06-17"],
    ["2024-07-09", "2024-08-12"],
  ],
  "20249": [
    ["2024-09-17", "2024-12-03"],
    ["2025-01-20", "2025-04-04"],
  ],
  "20255": [
    ["2025-05-12", "2025-06-16"],
    ["2025-07-09", "2025-08-12"],
  ],
  "20259": [
    ["2025-09-16", "2025-12-02"],
    ["2026-01-19", "2026-04-02"],
  ],
  "20265": [
    ["2026-05-11", "2026-06-15"],
    ["2026-07-09", "2026-08-12"],
  ],
  "20269": [
    ["2026-09-22", "2026-12-08"],
    ["2027-01-25", "2027-04-12"],
  ],
};

function period({ session, sectionCode }: Offering) {
  const dates = windows[session];
  if (!dates) return null;
  return {
    start: dates[sectionCode === "S" ? 1 : 0][0],
    end: dates[sectionCode === "F" ? 0 : 1][1],
  };
}

export function dropEstimate(
  days: DailyEnrolment[],
  offering: Offering,
  today: string,
  enrolledAfter: number | null,
): Pick<CourseHistory, "estimate" | "unavailable"> {
  const missing = (unavailable: string) => ({ estimate: null, unavailable });
  const dates = period(offering);
  if (!dates) return missing("Term deadlines are unavailable.");
  if (today < dates.start) return missing("Enrolment is still open.");
  const provisional = today <= dates.end;
  const through = provisional ? today : dates.end;
  const samples = days.filter(
    (point) =>
      point.day >= dates.start &&
      point.day <= through &&
      point.enrolled !== null &&
      (enrolledAfter === null || point.observed_at >= enrolledAfter),
  );
  const first = samples[0];
  const last = samples.at(-1);
  if (!first?.enrolled || dayNumber(first.day) - dayNumber(dates.start) > 7) {
    return missing("No reliable count near the enrolment deadline.");
  }
  if (
    !last ||
    last.enrolled === null ||
    first.day === last.day ||
    dayNumber(through) - dayNumber(last.day) > 7
  ) {
    return missing("Not enough recent observations to estimate drops.");
  }
  if (samples.some((day) => day.roster !== first.roster)) {
    return missing("The set of lecture sections changed during this term.");
  }
  if (last.enrolled > first.enrolled) return missing("Enrolment grew during this period.");
  return {
    estimate: {
      start: first.day,
      end: last.day,
      initial: first.enrolled,
      final: last.enrolled,
      provisional,
    },
    unavailable: null,
  };
}

interface OfferingRow {
  session: string;
  sectionCode: Offering["sectionCode"];
  deadline: number | null;
}

export async function courseHistory(
  db: D1Database,
  code: string,
  preferred: Offering["sectionCode"],
  requested: string | null,
  today = torontoDay(Date.now() / 1000),
): Promise<CourseHistory | null> {
  const { results } = await db
    .prepare(
      `
    SELECT session, section_code AS sectionCode, MAX(deadline) AS deadline FROM (
      SELECT session, section_code, enrolment_end_at AS deadline
      FROM enrolment_archive WHERE code = ?1
      UNION ALL
      SELECT DISTINCT session, section_code, NULL FROM enrolment_snapshots WHERE code = ?1
    )
    GROUP BY session, section_code ORDER BY session DESC, section_code DESC LIMIT 60
  `,
    )
    .bind(code)
    .all<OfferingRow>();
  const selected = requested
    ? results.find((row) => offeringKey(row) === requested)
    : (results.find(
        (row) =>
          row.sectionCode === preferred &&
          row.session.endsWith("9") &&
          (period(row)?.start ?? "") <= today,
      ) ??
      results.find((row) => row.sectionCode === preferred) ??
      results[0]);
  if (!selected) return null;

  const days: DailyEnrolment[] = [];
  let cursor: string | null = "";
  do {
    const page = await readEnrolmentPage(db, { code, ...selected }, cursor);
    days.push(...page.days);
    cursor = page.nextDay;
  } while (cursor !== null);

  const dates = period(selected);
  return {
    offerings: results.map(({ session, sectionCode }) => ({ session, sectionCode })),
    selected: { session: selected.session, sectionCode: selected.sectionCode },
    points: days
      .filter((d) => !dates || d.day <= dates.end)
      .map((d) => ({
        day: d.day,
        enrolled: d.enrolled,
        combined: d.combined_count,
        waitlist: d.waitlist,
      })),
    ...dropEstimate(days, selected, today, selected.deadline),
  };
}
