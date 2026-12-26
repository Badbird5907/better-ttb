import type { CandidateTimetable } from "@better-ttb/generator";

import type { Term, TimetableBlock } from "@/lib/timetable";

export type ScoreTone = "good" | "warn" | "muted";

/**
 * Score buckets used to color the candidate score badge. Thresholds are shared
 * so the badge and any future summaries stay consistent.
 */
export function scoreTone(score: number): ScoreTone {
  if (score >= 80) {
    return "good";
  }

  if (score >= 60) {
    return "warn";
  }

  return "muted";
}

/** The longest wait between two classes on the same day, in minutes. */
export function longestGapMinutes(
  blocks: readonly Pick<TimetableBlock, "day" | "startMillis" | "endMillis">[],
): number {
  const ordered = [...blocks].sort(
    (left, right) => left.day - right.day || left.startMillis - right.startMillis,
  );
  let longest = 0;
  let day: number | null = null;
  let dayEnd = 0;

  for (const block of ordered) {
    if (block.day === day) {
      longest = Math.max(longest, block.startMillis - dayEnd);
      dayEnd = Math.max(dayEnd, block.endMillis);
    } else {
      day = block.day;
      dayEnd = block.endMillis;
    }
  }

  return Math.round(longest / 60_000);
}

/** "45 min", "2 h", "1 h 30 min". */
export function formatMinutes(value: number): string {
  const minutes = Math.round(value);
  const hours = Math.floor(minutes / 60);

  if (hours === 0) {
    return `${minutes} min`;
  }

  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

/**
 * Count of waitlisted sections reported by an avoid-waitlist metric. Detail
 * strings look like `3 waitlisted sections`. Returns 0 when the rule is absent.
 */
export function waitlistedCount(candidate: CandidateTimetable): number {
  for (const metric of candidate.metrics) {
    const match = /^(\d+) waitlisted/.exec(metric.detail);

    if (match) {
      return Number(match[1]);
    }
  }

  return 0;
}

/**
 * The figures under each generated option, for the term on screen. A full-year
 * course also meets in the other term, which must not count here.
 */
export function describeCandidate(
  candidate: CandidateTimetable,
  term: Term,
  blocks: readonly TimetableBlock[],
): string[] {
  const days = candidate.extras.daysOnCampus[term].length;
  const walk = candidate.extras.walkMinutesByTerm[term];
  const gap = longestGapMinutes(blocks);
  const waitlisted = waitlistedCount(candidate);

  return [
    days > 0 && `${days} ${days === 1 ? "day" : "days"} on campus`,
    walk >= 0.5 && `${formatMinutes(walk)} walking`,
    gap > 0 && `longest gap ${formatMinutes(gap)}`,
    waitlisted > 0 && `${waitlisted} waitlisted`,
  ].filter((part) => part !== false);
}
