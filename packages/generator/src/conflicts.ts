import { oppositeWeeks, type MeetingTime, type Section } from "@better-ttb/shared";

import type { SelectedSection, Term, TimetableConflict } from "./types";
import { activeMeetings, meetingRunsInTerm, meetingsShareTerm, sharedWeeks } from "./time";

type Selection = readonly { section: Section }[];

export function detectConflicts(sections: readonly Section[]): TimetableConflict[] {
  const conflicts: TimetableConflict[] = [];
  const selection = sections.map((section) => ({ section }));

  for (let firstIndex = 0; firstIndex < sections.length; firstIndex += 1) {
    const first = sections[firstIndex];
    if (!first) {
      continue;
    }

    for (let secondIndex = firstIndex + 1; secondIndex < sections.length; secondIndex += 1) {
      const second = sections[secondIndex];
      if (!second) {
        continue;
      }

      conflicts.push(...conflictsBetweenSections(first, second, selection));
    }
  }

  return conflicts;
}

export function conflictsBetweenSections(
  first: Section,
  second: Section,
  selection?: Selection,
  displayedTerm?: Term,
): TimetableConflict[] {
  const conflicts: TimetableConflict[] = [];

  for (const firstMeeting of activeMeetings(first)) {
    for (const secondMeeting of activeMeetings(second)) {
      const overlap = meetingConflictOverlap(firstMeeting, secondMeeting, "certain", selection, selection);
      if (overlap === null) {
        continue;
      }

      const outside = displayedTerm &&
        (!meetingRunsInTerm(firstMeeting, displayedTerm) || !meetingRunsInTerm(secondMeeting, displayedTerm));
      conflicts.push({
        ...(outside && { term: displayedTerm === "fall" ? "winter" : "fall" }),
        day: firstMeeting.start.day,
        first: first.name,
        second: second.name,
        startMillis: overlap.startMillis,
        endMillis: overlap.endMillis,
      });
    }
  }

  return conflicts;
}

export function meetingsConflict(
  first: MeetingTime,
  second: MeetingTime,
  firstSelection?: Selection,
  secondSelection?: Selection,
): boolean {
  return meetingConflictOverlap(first, second, "certain", firstSelection, secondSelection) !== null;
}

export function meetingsMayConflict(
  first: MeetingTime,
  second: MeetingTime,
  firstSelection?: Selection,
  secondSelection?: Selection,
): boolean {
  return meetingConflictOverlap(first, second, "possible", firstSelection, secondSelection) !== null;
}

interface Overlap {
  startMillis: number;
  endMillis: number;
}

/** Opposite phases fill their shared interval, even across different courses. */
function weeklyPart(meeting: MeetingTime, overlap: Overlap, selection?: Selection): Overlap | null {
  const weeks = meeting.alternateWeeks;
  if (!selection || !(weeks?.rotation || weeks?.start)) return null;
  for (const { section } of selection) {
    for (const other of section.meetingTimes) {
      if (other.reservedTest || other.start.day !== meeting.start.day ||
          other.sessionCode !== meeting.sessionCode || !oppositeWeeks(weeks, other.alternateWeeks)) continue;
      const startMillis = Math.max(overlap.startMillis, other.start.millisofday);
      const endMillis = Math.min(overlap.endMillis, other.end.millisofday);
      if (startMillis < endMillis) return { startMillis, endMillis };
    }
  }
  return null;
}

function meetingConflictOverlap(
  first: MeetingTime,
  second: MeetingTime,
  certainty: "possible" | "certain",
  firstSelection?: Selection,
  secondSelection?: Selection,
): Overlap | null {
  if (first.start.day !== second.start.day) return null;

  const startMillis = Math.max(first.start.millisofday, second.start.millisofday);
  const endMillis = Math.min(first.end.millisofday, second.end.millisofday);
  if (endMillis <= startMillis || !meetingsShareTerm(first, second)) return null;

  const weeks = sharedWeeks(first, second);
  const overlap = { startMillis, endMillis };
  if (weeks === "possible" && !first.reservedTest && !second.reservedTest) {
    // The newly added meeting can complete a pair with one already in the plan.
    const selection = firstSelection && secondSelection && firstSelection !== secondSelection
      ? [...firstSelection, ...secondSelection]
      : firstSelection ?? secondSelection;
    const busy = weeklyPart(first, overlap, selection) ?? weeklyPart(second, overlap, selection);
    if (busy) return certainty === "certain" ? busy : null;
  }
  return weeks === certainty ? overlap : null;
}

/** Warnings for plausible overlaps that must not eliminate a timetable. */
export function possibleConflicts(
  entries: readonly { courseCode: string; section: Section; sectionCode?: string }[],
  fixed: readonly SelectedSection[] = [],
): string[] {
  const warnings: string[] = [];
  const all = fixed.length ? [...entries, ...fixed] : entries;
  for (const [index, left] of entries.entries()) {
    const end = left.sectionCode === "Y" ? all.length : entries.length;
    for (let i = index + 1; i < end; i++) {
      const right = all[i]!;
      const context = i >= entries.length || (left.sectionCode === "Y" && right.sectionCode === "Y") ? all : entries;
      const possible = left.section.meetingTimes.some((a) =>
        right.section.meetingTimes.some((b) =>
          !(left.courseCode === right.courseCode && (a.reservedTest || b.reservedTest)) &&
          meetingsMayConflict(a, b, context, context),
        ),
      );
      if (possible) {
        warnings.push(`${left.courseCode} ${left.section.name} and ${right.courseCode} ${right.section.name}`);
      }
    }
  }
  return warnings;
}
