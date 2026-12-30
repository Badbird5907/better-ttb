import type { DayNumber, Section } from "@better-ttb/shared";
import { isSectionFull, isSectionWaitlisted, linkedSectionName } from "@better-ttb/shared";
import { isCampusMeeting } from "./rules";
import {
  activeMeetings,
  meetingRunsInTerm,
  sectionDeliveryModes,
  sectionInstructorText,
  termsForSectionCode,
} from "./time";
import type { CourseInput, GeneratorConfig, SelectedSection } from "./types";

export interface Choice extends SelectedSection {
  /** Every member is interchangeable during search, including for linkage. */
  alternatives: Section[];
}

/**
 * One step per course and activity, so their identities are implicit in the
 * path of group indices. Do not build a course-wide Cartesian product here.
 */
export interface Step {
  method: string;
  groups: Choice[][];
}

/** A location can affect walking only if two meetings can occur on that day.
 * Ignore terms and locks here to err on the side of checking more walks. */
export function possibleWalkDays(courses: readonly CourseInput[]): Set<DayNumber> {
  const first = new Map<DayNumber, string>();
  const days = new Set<DayNumber>();
  for (const [index, { course }] of courses.entries()) {
    for (const section of course.sections) {
      const activity = `${index}:${section.teachMethod}`;
      const seen = new Set<DayNumber>();
      for (const { start: { day } } of activeMeetings(section)) {
        if (seen.has(day) || (first.has(day) && first.get(day) !== activity)) days.add(day);
        first.set(day, activity);
        seen.add(day);
      }
    }
  }
  return days;
}

export function groupSections(
  input: CourseInput,
  inputIndex: number,
  method: string,
  sections: Section[],
  config: GeneratorConfig,
  walkDays: ReadonlySet<DayNumber>,
): Step {
  const { course } = input;
  const terms = termsForSectionCode(course.sectionCode).filter(term => !config.term || term === config.term);
  const groups = new Map<string, Map<string, Choice>>();
  const referenced = new Set<string>();
  for (const other of course.sections) {
    for (const link of other.linkedMeetingSections ?? []) referenced.add(linkedSectionName(link));
    if (other.requiredPractical) referenced.add(other.requiredPractical);
    if (other.recommendedPartner) referenced.add(other.recommendedPartner);
  }

  for (const section of sections) {
    const slots = new Set<string>();
    for (const meeting of activeMeetings(section)) {
      for (const term of terms) {
        if (course.sectionCode === "Y" && !meetingRunsInTerm(meeting, term)) continue;
        slots.add(`${term}:${meeting.start.day}:${meeting.start.millisofday}-${meeting.end.millisofday}`);
      }
    }
    const layout = [...slots].sort().join("|");
    let group = groups.get(layout);
    if (!group) {
      group = new Map();
      groups.set(layout, group);
    }

    // A named link (including an incoming one) can distinguish identical
    // sections. Otherwise combine only if every rule and conflict check agrees.
    const key = referenced.has(section.name) || section.linkedMeetingSections?.length ||
      section.requiredPractical || section.recommendedPartner
      ? section.name
      : evaluationKey(section, config, walkDays);
    const existing = group.get(key);
    if (existing) {
      existing.alternatives.push(section);
    } else {
      group.set(key, {
        inputIndex, courseCode: course.code, sectionCode: course.sectionCode,
        teachMethod: method, section, alternatives: [section],
      });
    }
  }

  return { method, groups: [...groups.values()].map(group => [...group.values()]) };
}

function evaluationKey(
  section: Section,
  config: GeneratorConfig,
  walkDays: ReadonlySet<DayNumber>,
): string {
  return JSON.stringify([
    section.meetingTimes.map(meeting => [
      meeting.sessionCode, meeting.start.day, meeting.start.millisofday, meeting.end.millisofday,
      meeting.reservedTest, meeting.repetitionTime, meeting.weeklyStart === undefined ? "unset" : meeting.weeklyStart,
      meeting.alternateWeeks, isCampusMeeting(meeting),
      walkDays.has(meeting.start.day) ? meeting.building.buildingCode : null,
    ]),
    config.rules.map(rule => {
      switch (rule.kind) {
        case "prefer-instructor":
          return rule.names.some(name => name.trim() &&
            sectionInstructorText(section).includes(name.trim().toLowerCase()));
        case "prefer-delivery":
          return sectionDeliveryModes(section).some(mode => rule.modes.includes(mode));
        case "avoid-full-sections": return isSectionFull(section);
        case "avoid-waitlist": return isSectionWaitlisted(section);
      }
    }),
  ]);
}
