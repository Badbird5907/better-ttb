import { courseAppliesToTerm, type Term, type TimetableBlock } from "@/lib/timetable";
import type { Plan } from "@/stores/plan";
import { millisofdayToHHMM, visitWalks } from "@better-ttb/shared";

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
  blocks: readonly Pick<TimetableBlock, "day" | "startMillis" | "endMillis" | "alternateWeeks">[],
): number {
  let longest = 0;
  for (const day of new Set(blocks.map(block => block.day))) {
    const stops = blocks.filter(block => block.day === day).sort((a, b) => a.startMillis - b.startMillis);
    visitWalks(stops, block => block.alternateWeeks, (from, to) => {
      longest = Math.max(longest, to.startMillis - from.endMillis);
      return 0;
    }, block => block.endMillis);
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

/** "6 fall, 4 winter courses". Full-year courses count in both. */
export function describeCourseCount(plan: Pick<Plan, "pinned">): string {
  const count = (term: Term) =>
    plan.pinned.filter((pinned) => courseAppliesToTerm(pinned.sectionCode, term)).length;

  return plan.pinned.length === 0
    ? "No courses yet"
    : `${count("fall")} fall, ${count("winter")} winter courses`;
}

/** The figures under a plan's timetable, from its classes in one term. */
export function describeBlocks(
  blocks: readonly Pick<TimetableBlock, "day" | "startMillis" | "endMillis" | "alternateWeeks" | "conflict">[],
): string[] {
  if (blocks.length === 0) {
    return ["no classes scheduled"];
  }

  const days = new Set(blocks.map((block) => block.day)).size;
  const gap = longestGapMinutes(blocks);

  return [
    `${days} ${days === 1 ? "day" : "days"} on campus`,
    `earliest start ${millisofdayToHHMM(Math.min(...blocks.map((block) => block.startMillis)))}`,
    gap > 0 && `longest gap ${formatMinutes(gap)}`,
    blocks.some((block) => block.conflict) && "classes overlap",
  ].filter((part) => part !== false);
}
