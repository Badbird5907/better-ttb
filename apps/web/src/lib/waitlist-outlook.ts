import { dayNumber } from "./course-history";

// Winter 2027 ARTSC. The queue stops four days before enrolment ends.
export const winter = {
  session: "20271",
  cycle: "20269",
  waitlistEnd: "2027-01-20",
  enrolmentEnd: "2027-01-24",
};

export interface DemandSample {
  session: string;
  initial: number;
  decline: number;
}

export type OutlookLevel = "high" | "medium" | "low" | "limited";

export interface WaitlistComparison {
  hits: number;
  total: number;
  winters: number;
  level: OutlookLevel;
}

/**
 * Rates how often net demand fell by at least the student's position.
 * High needs 3 in 4 sections and low is 1 in 4 or fewer, so anything near an
 * even split stays medium. Below five sections one result moves the share by
 * 25 points or more, which is too coarse to rate.
 */
export function outlookLevel(hits: number, total: number): OutlookLevel {
  if (total < 5) return "limited";
  if (hits * 4 >= total * 3) return "high";
  if (hits * 4 <= total) return "low";
  return "medium";
}

export function waitlistComparison(
  samples: DemandSample[],
  demand: number,
  position: number,
): WaitlistComparison | null {
  if (!Number.isSafeInteger(position) || position < 1 || demand <= 0) return null;
  const comparable = samples.filter((s) => Math.abs(s.initial - demand) <= demand * 0.25);
  const winters = new Set(comparable.map((s) => s.session)).size;
  if (winters < 2 || comparable.length < 3) return null;
  const hits = comparable.filter((s) => s.decline >= position).length;
  const total = comparable.length;
  return { hits, total, winters, level: outlookLevel(hits, total) };
}

export function daysToClose(today: string) {
  return dayNumber(winter.waitlistEnd) - dayNumber(today);
}
