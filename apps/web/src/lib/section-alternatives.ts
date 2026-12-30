import {
  ONLINE_LOCATION_LABEL,
  UNKNOWN_LOCATION_LABEL,
  isOnlineOnlySection,
  isSectionWaitlisted,
  meetingLocationLabel,
  sectionAllowedByLinkage,
  visitWalks,
  type Course,
  type DayNumber,
  type Section,
  type TeachMethod,
} from "@better-ttb/shared";

import { selectedOthersFor } from "@/lib/section-status";
import {
  activeMeetingsForTerm,
  colorForCourse,
  sectionConflictsWithPlan,
  selectedSectionKey,
  type PlanSelectedSection,
  type Term,
  type TimetableBlock,
} from "@/lib/timetable";
import { lookupWalkSeconds } from "@/lib/walk-matrix";

export interface SlotGroup {
  day: DayNumber;
  startMillis: number;
  endMillis: number;
  options: Section[];
}

export interface LinkageImpact {
  clears: TeachMethod[];
  autoPicks: Array<{ teachMethod: TeachMethod; sectionName: string }>;
  conflict: PlanSelectedSection | null;
}

export interface WalkFromPreviousBlock {
  fromCode: string;
  minutes: number;
}

const THIRTY_MINUTES = 30 * 60 * 1000;

export function listAlternativeSections(
  course: Course,
  teachMethod: TeachMethod,
  currentSectionName: string,
): Section[] {
  return course.sections.filter(
    (section) =>
      section.teachMethod === teachMethod &&
      section.name !== currentSectionName &&
      section.cancelInd !== "Y" &&
      section.openLimitInd !== "C",
  );
}

export function groupAlternativesBySlot(
  sections: readonly Section[],
  term: Term,
): SlotGroup[] {
  const groups = new Map<string, SlotGroup>();

  for (const section of sections) {
    for (const meeting of activeMeetingsForTerm(section, term)) {
      const key = [
        meeting.start.day,
        meeting.start.millisofday,
        meeting.end.millisofday,
      ].join(":");
      const group = groups.get(key);

      if (group) {
        if (!group.options.some((option) => option.name === section.name)) {
          group.options.push(section);
        }
      } else {
        groups.set(key, {
          day: meeting.start.day,
          startMillis: meeting.start.millisofday,
          endMillis: meeting.end.millisofday,
          options: [section],
        });
      }
    }
  }

  return [...groups.values()].sort(
    (left, right) =>
      left.day - right.day ||
      left.startMillis - right.startMillis ||
      left.endMillis - right.endMillis ||
      firstOptionName(left).localeCompare(firstOptionName(right)),
  );
}

export function linkageImpact(
  course: Course,
  courseKey: string,
  chosen: Record<string, string | null>,
  teachMethod: TeachMethod,
  candidate: Section,
  planSelectedSections: readonly PlanSelectedSection[],
): LinkageImpact {
  const selectedOthers = selectedOthersFor(course, chosen, teachMethod);
  const clears: TeachMethod[] = [];
  const replacements: Section[] = [];

  for (const selectedOther of selectedOthers) {
    if (sectionsAllowedTogether(candidate, selectedOther)) {
      continue;
    }

    const affectedTeachMethod = selectedOther.teachMethod;
    clears.push(affectedTeachMethod);

    const allowedAlternatives = course.sections.filter(
      (section) =>
        section.teachMethod === affectedTeachMethod &&
        section.cancelInd !== "Y" &&
        section.openLimitInd !== "C" &&
        sectionsAllowedTogether(candidate, section),
    );
    const replacement = bestReplacementSection(
      course,
      courseKey,
      candidate,
      allowedAlternatives,
      planSelectedSections,
    );

    if (replacement) {
      replacements.push(replacement);
    }
  }

  // A practical and its new tutorial can fill opposite weeks. Check both
  // against the plan the switch will leave, without the old pair.
  const picks = [candidate, ...replacements];
  const nextPlan = planSelectedSections.filter((entry) =>
    entry.courseKey !== courseKey ||
    (entry.teachMethod !== teachMethod && !clears.includes(entry.teachMethod)),
  );
  for (const section of picks) {
    nextPlan.push({
      courseKey, courseCode: course.code, sectionCode: course.sectionCode,
      teachMethod: section.teachMethod, section,
    });
  }
  const autoPicks = replacements.map(({ teachMethod, name }) => ({ teachMethod, sectionName: name }));
  for (const section of picks) {
    const conflict = sectionConflictsWithPlan(section, course.sectionCode, courseKey, nextPlan);
    if (conflict) return { clears, autoPicks, conflict };
  }
  return { clears, autoPicks, conflict: null };
}

/**
 * Picks the replacement to auto-enrol when a linked section gets cleared:
 * prefer sections that don't conflict with the rest of the plan (including the
 * section being switched to), then non-waitlisted ones, then name order.
 */
function bestReplacementSection(
  course: Course,
  courseKey: string,
  candidate: Section,
  alternatives: readonly Section[],
  planSelectedSections: readonly PlanSelectedSection[],
): Section | null {
  if (alternatives.length === 0) {
    return null;
  }

  // The plan still holds this course's OLD sections; compare against the other
  // courses plus the switch candidate under a distinct key so it isn't skipped.
  const hypotheticalPlan: PlanSelectedSection[] = [
    ...planSelectedSections.filter((entry) => entry.courseKey !== courseKey),
    {
      courseKey: `${courseKey}#switch-candidate`,
      courseCode: course.code,
      sectionCode: course.sectionCode,
      teachMethod: candidate.teachMethod,
      section: candidate,
    },
  ];

  function rank(section: Section): number {
    const conflicts =
      sectionConflictsWithPlan(
        section,
        course.sectionCode,
        courseKey,
        hypotheticalPlan,
      ) !== null;

    return (conflicts ? 2 : 0) + (isSectionWaitlisted(section) ? 1 : 0);
  }

  return [...alternatives].sort(
    (left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name),
  )[0]!;
}

export function walkFromPreviousBlock(
  enrolledDayBlocks: readonly TimetableBlock[],
  slot: Pick<SlotGroup, "day" | "startMillis">,
  targetBuildingCode: string,
  targetWeeks?: TimetableBlock["alternateWeeks"],
): WalkFromPreviousBlock | null {
  const toCode = targetBuildingCode.trim();

  if (!toCode) {
    return null;
  }

  const previous = enrolledDayBlocks
    .filter((block) => {
      const gap = slot.startMillis - block.endMillis;
      return block.day === slot.day && gap >= 0 && gap <= THIRTY_MINUTES;
    })
    .sort(
      (left, right) =>
        left.endMillis - right.endMillis ||
        left.startMillis - right.startMillis ||
        right.id.localeCompare(left.id),
    );

  // The picker has room for one estimate per option. Use the longer walk.
  const target = { buildingCode: toCode, alternateWeeks: targetWeeks };
  let longest: WalkFromPreviousBlock | null = null;
  visitWalks([...previous, target], (stop) => stop.alternateWeeks, (from, to) => {
    if (to !== target) return 0;
    const fromCode = from.buildingCode.trim();
    const seconds = fromCode ? lookupWalkSeconds(fromCode, toCode) : null;
    if (seconds === null) return 0;
    const minutes = Math.ceil(seconds / 60);
    if (!longest || minutes > longest.minutes) longest = { fromCode, minutes };
    return minutes;
  });
  return longest;
}

export function buildAlternativeDraftBlocks(
  course: Course,
  courseKey: string,
  teachMethod: TeachMethod,
  chosen: Record<string, string | null>,
  term: Term,
  planSelectedSections: readonly PlanSelectedSection[],
): TimetableBlock[] {
  const currentSectionName = chosen[teachMethod];

  if (!currentSectionName) {
    return [];
  }

  return groupAlternativesBySlot(
    listAlternativeSections(course, teachMethod, currentSectionName),
    term,
  ).map((group) => {
    const firstOption = group.options[0]!;
    const firstMeeting = activeMeetingsForTerm(firstOption, term).find(
      (meeting) =>
        meeting.start.day === group.day &&
        meeting.start.millisofday === group.startMillis &&
        meeting.end.millisofday === group.endMillis,
    );
    const draftOptions = group.options.map((option) => option.name);
    const invalidates = new Set<string>();
    let conflict = false;

    for (const option of group.options) {
      const impact = linkageImpact(
        course,
        courseKey,
        chosen,
        teachMethod,
        option,
        planSelectedSections,
      );
      if (impact.conflict) conflict = true;

      for (const clearTeachMethod of impact.clears) {
        const sectionName = chosen[clearTeachMethod];

        if (sectionName) {
          invalidates.add(
            selectedSectionKey(
              { courseCode: course.code, sectionCode: course.sectionCode },
              clearTeachMethod,
              sectionName,
            ),
          );
        }
      }
    }

    return {
      id: `draft:${courseKey}:${teachMethod}:${group.day}:${group.startMillis}`,
      sectionKey: `draft:${courseKey}:${teachMethod}:${group.day}:${group.startMillis}`,
      courseKey,
      courseCode: course.code,
      courseName: course.name,
      teachMethod,
      sectionName:
        group.options.length === 1 ? firstOption.name : `${group.options.length} options`,
      room: firstMeeting
        ? meetingLocationLabel(firstMeeting.building, firstOption, " ")
        : isOnlineOnlySection(firstOption)
          ? ONLINE_LOCATION_LABEL
          : UNKNOWN_LOCATION_LABEL,
      buildingCode: firstMeeting?.building.buildingCode.trim() ?? "",
      day: group.day,
      startMillis: group.startMillis,
      endMillis: group.endMillis,
      color: colorForCourse(course.code),
      conflict,
      disallowed: false,
      preview: false,
      waitlisted: group.options.every((option) => isSectionWaitlisted(option)),
      draft: true,
      draftOptions,
      draftInvalidatesSectionKeys: [...invalidates].sort(),
    };
  });
}

function sectionsAllowedTogether(left: Section, right: Section): boolean {
  return (
    sectionAllowedByLinkage(left, [right]) &&
    sectionAllowedByLinkage(right, [left])
  );
}

function firstOptionName(group: SlotGroup): string {
  return group.options[0]?.name ?? "";
}

