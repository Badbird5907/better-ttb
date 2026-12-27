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

export function waitlistComparison(samples: DemandSample[], demand: number, position: number) {
  if (!Number.isSafeInteger(position) || position < 1 || demand <= 0) return null;
  const comparable = samples.filter((s) => Math.abs(s.initial - demand) <= demand * 0.25);
  const winters = new Set(comparable.map((s) => s.session)).size;
  if (winters < 2 || comparable.length < 3) return null;
  const hits = comparable.filter((s) => s.decline >= position).length;
  return { hits, total: comparable.length, winters };
}

export function daysToClose(today: string) {
  return dayNumber(winter.waitlistEnd) - dayNumber(today);
}
