import { dayNumber } from "@/lib/course-history";
import { daysToClose, winter, type DemandSample } from "@/lib/waitlist-outlook";
import { torontoDay } from "./enrolment-history";

interface ArchivedWinter {
  session: string;
  waitlist_closed_at: number;
  days_json: string;
}

export function demandSamples(row: ArchivedWinter, remaining: number): DemandSample[] {
  if (remaining <= 0) return [];
  // The archive marks midnight *after* the last waitlist day. Its older
  // timestamps can be an hour off in winter, so use the UTC calendar date.
  const cutoff = row.waitlist_closed_at;
  const lastDay = Math.floor(cutoff / 86400) - 1;
  const days: Record<string, [number, Record<string, number>]> = JSON.parse(row.days_json);
  const snapshots = Object.entries(days)
    .map(([day, [time, counts]]) => ({ left: lastDay - dayNumber(day), time, counts }))
    .filter((s) => s.left >= 0 && s.time < cutoff)
    .sort((a, b) => a.left - b.left);
  const last = snapshots[0];
  // Exclude any drop caused by the waitlist itself being purged. Require
  // nearby observations at both ends and a distinct start/end pair.
  if (!last || last.left > 2) return [];
  const tolerance = Math.min(3, Math.floor(remaining / 4));
  const first = snapshots
    .filter((s) => s.left > last.left && Math.abs(s.left - remaining) <= tolerance)
    .sort((a, b) => Math.abs(a.left - remaining) - Math.abs(b.left - remaining))[0];
  if (!first) return [];
  return Object.entries(first.counts).flatMap(([name, initial]) => {
    const final = last.counts[name];
    if (!initial || final === undefined || final <= 0) return [];
    return [{ session: row.session, initial, decline: initial - final }];
  });
}

export async function waitlistSamples(
  db: D1Database,
  code: string,
  today = torontoDay(Date.now() / 1000),
) {
  const remaining = daysToClose(today);
  if (remaining <= 0) return [];
  const { results } = await db
    .prepare(
      `
    SELECT session, waitlist_closed_at, days_json FROM enrolment_archive
    WHERE code = ? AND section_code = 'S' AND session < ? AND session LIKE '%9'
    ORDER BY session DESC LIMIT 6
  `,
    )
    .bind(code, winter.cycle)
    .all<ArchivedWinter>();
  return results.flatMap((row) => demandSamples(row, remaining));
}
