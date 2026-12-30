import {
  detectConflicts,
  meetingsConflict,
  meetingsMayConflict,
  possibleConflicts,
  type CandidateTimetable,
  type CourseInput,
} from "@better-ttb/generator";
import type {
  Course,
  DayNumber,
  MeetingTime,
  Section,
  SectionCode,
  TeachMethod,
} from "@better-ttb/shared";
import {
  buildingCampus,
  isNonGeographicMeetingBuilding,
  meetingLocationLabel,
  parseSessionCode,
  sectionAllowedByLinkage,
  selectionSatisfiesLinkage,
  visitWalks,
} from "@better-ttb/shared";

import { isSectionWaitlisted } from "@/lib/section-status";
import { stripHtml } from "@/lib/sanitize";
import type { PinnedCourse, Plan } from "@/stores/plan";

export type Term = "fall" | "winter";

export interface SelectedTimetableSection {
  key: string;
  courseKey: string;
  course: Course;
  pinned: PinnedCourse;
  teachMethod: TeachMethod;
  section: Section;
}

export interface TimetableBlock {
  id: string;
  sectionKey: string;
  courseKey: string;
  courseCode: string;
  courseName: string;
  teachMethod: TeachMethod;
  sectionName: string;
  room: string;
  alternateWeeks?: MeetingTime["alternateWeeks"];
  buildingCode: string;
  /** Room options can share a campus even when no single walking destination is known. */
  roomCampus?: ReturnType<typeof buildingCampus>;
  day: DayNumber;
  startMillis: number;
  endMillis: number;
  color: string;
  conflict: boolean;
  disallowed: boolean;
  preview: boolean;
  waitlisted: boolean;
  draft?: boolean;
  draftOptions?: string[];
  draftInvalidatesSectionKeys?: string[];
}

export interface UnscheduledSection {
  key: string;
  courseCode: string;
  courseName: string;
  teachMethod: TeachMethod;
  sectionName: string;
  reason: string;
}

export interface CreditTotals {
  fall: number;
  winter: number;
}

// One lightness and a low chroma across the hue circle, so a full week reads as
// calm blocks. Red is left out because the grid uses it for conflicts. Every
// entry keeps white text above 5.5:1.
const COURSE_PALETTE = [
  "#3463a6",
  "#236d51",
  "#7c467f",
  "#815b1f",
  "#1b6f80",
  "#6652a6",
  "#476933",
  "#90502a",
  "#156864",
  "#505674",
  "#90466c",
  "#606127",
];

export function pinnedKey(pinned: Pick<PinnedCourse, "courseCode" | "sectionCode">): string {
  return `${pinned.courseCode}:${pinned.sectionCode}`;
}

export function courseKey(course: Pick<Course, "code" | "sectionCode">): string {
  return `${course.code}:${course.sectionCode}`;
}

export interface PlanSelectionIssue {
  kind: "missing-course" | "missing-section";
  courseCode: string;
  sectionCode: SectionCode;
  teachMethod?: TeachMethod;
  sectionName?: string;
}

export function findPlanSelectionIssues(
  plan: Plan,
  coursesByKey: Map<string, Course>,
): PlanSelectionIssue[] {
  return plan.pinned.flatMap((pinned) => {
    const course = coursesByKey.get(pinnedKey(pinned));

    if (!course) {
      return [
        {
          kind: "missing-course" as const,
          courseCode: pinned.courseCode,
          sectionCode: pinned.sectionCode,
        },
      ];
    }

    return Object.entries(pinned.chosen).flatMap(
      ([teachMethod, sectionName]): PlanSelectionIssue[] => {
        if (!sectionName) {
          return [];
        }

        const exists = course.sections.some(
          (section) =>
            section.teachMethod === teachMethod && section.name === sectionName,
        );

        return exists
          ? []
          : [
              {
                kind: "missing-section",
                courseCode: pinned.courseCode,
                sectionCode: pinned.sectionCode,
                teachMethod,
                sectionName,
              },
            ];
      },
    );
  });
}

export function getActivePlanCourses(
  plan: Plan,
  coursesByKey: Map<string, Course>,
): Course[] {
  return plan.pinned
    .map((pinned) => coursesByKey.get(pinnedKey(pinned)))
    .filter((course): course is Course => Boolean(course));
}

export function selectedSectionsFromPlan(
  plan: Plan,
  coursesByKey: Map<string, Course>,
): SelectedTimetableSection[] {
  return plan.pinned.flatMap((pinned) => {
    const course = coursesByKey.get(pinnedKey(pinned));

    if (!course) {
      return [];
    }

    return Object.entries(pinned.chosen).flatMap(([teachMethod, sectionName]) => {
      if (!sectionName) {
        return [];
      }

      const section = course.sections.find(
        (candidate) =>
          candidate.teachMethod === teachMethod && candidate.name === sectionName,
      );

      if (!section) {
        return [];
      }

      return [
        {
          key: selectedSectionKey(pinned, teachMethod, section.name),
          courseKey: pinnedKey(pinned),
          course,
          pinned,
          teachMethod,
          section,
        },
      ];
    });
  });
}

export function selectedSectionsFromCandidate(
  plan: Plan,
  coursesByKey: Map<string, Course>,
  candidate: CandidateTimetable,
): SelectedTimetableSection[] {
  return candidate.selections.flatMap((selection) => {
    const matchingPinned = plan.pinned.find((pinned) => {
      if (pinned.courseCode !== selection.courseCode ||
        (selection.sectionCode && pinned.sectionCode !== selection.sectionCode)) {
        return false;
      }

      const course = coursesByKey.get(pinnedKey(pinned));
      return Boolean(
        course?.sections.some(
          (section) =>
            section.teachMethod === selection.teachMethod &&
            section.name === selection.sectionName,
        ),
      );
    });

    if (!matchingPinned) {
      return [];
    }

    const course = coursesByKey.get(pinnedKey(matchingPinned));
    const section = course?.sections.find(
      (candidateSection) =>
        candidateSection.teachMethod === selection.teachMethod &&
        candidateSection.name === selection.sectionName,
    );

    if (!course || !section) {
      return [];
    }

    return [
      {
        key: selectedSectionKey(matchingPinned, selection.teachMethod, selection.sectionName),
        courseKey: pinnedKey(matchingPinned),
        course,
        pinned: matchingPinned,
        teachMethod: selection.teachMethod,
        section,
      },
    ];
  });
}

function commonRoomCampus(rooms: MeetingTime["building"]["roomOptions"]) {
  let campus: ReturnType<typeof buildingCampus> | undefined;
  for (const room of rooms ?? []) {
    const code = room.buildingCode.trim();
    if (!code || isNonGeographicMeetingBuilding(room)) return;
    const next = buildingCampus(code);
    if (campus && campus !== next) return;
    campus = next;
  }
  return campus;
}

export function buildTermBlocks(
  selectedSections: readonly SelectedTimetableSection[],
  term: Term,
  options: { preview?: boolean; disallowedSectionKeys?: ReadonlySet<string> } = {},
): { blocks: TimetableBlock[]; unscheduled: UnscheduledSection[]; possibleConflicts: string[] } {
  const entries = selectedSections
    .filter(({ course }) => courseAppliesToTerm(course.sectionCode, term))
    .map(({ course, section, key }) => ({
      key,
      courseCode: course.code,
      section: { ...section, meetingTimes: meetingsForTerm(section, term) },
    }));
  const conflictSectionKeys = detectTermConflictSectionKeys(entries);
  const disallowedSectionKeys = options.disallowedSectionKeys ?? new Set<string>();
  const blocks: TimetableBlock[] = [];
  const unscheduled: UnscheduledSection[] = [];

  selectedSections.forEach((selectedSection) => {
    if (!courseAppliesToTerm(selectedSection.course.sectionCode, term)) {
      return;
    }

    const meetings = activeMeetingsForTerm(selectedSection.section, term);

    if (meetings.length === 0) {
      unscheduled.push({
        key: selectedSection.key,
        courseCode: selectedSection.course.code,
        courseName: selectedSection.course.name,
        teachMethod: selectedSection.teachMethod,
        sectionName: selectedSection.section.name,
        reason: unscheduledReason(selectedSection.section, term),
      });
      return;
    }

    meetings.forEach((meeting, index) => {
      const location = meetingLocationLabel(meeting.building, selectedSection.section, " ");
      const recurrence = meetingRecurrenceLabel(meeting, true);
      const buildingCode = isNonGeographicMeetingBuilding(meeting.building) ? "" : meeting.building.buildingCode.trim();
      const roomCampus = !buildingCode && commonRoomCampus(meeting.building.roomOptions);
      blocks.push({
        id: `${selectedSection.key}:${index}`,
        sectionKey: selectedSection.key,
        courseKey: selectedSection.courseKey,
        courseCode: selectedSection.course.code,
        courseName: selectedSection.course.name,
        teachMethod: selectedSection.teachMethod,
        sectionName: selectedSection.section.name,
        // The grid uses this display line for both the block and its tooltip.
        room: recurrence ? `${recurrence} · ${location}` : location,
        ...(meeting.alternateWeeks && { alternateWeeks: meeting.alternateWeeks }),
        buildingCode,
        ...(roomCampus && { roomCampus }),
        day: meeting.start.day,
        startMillis: meeting.start.millisofday,
        endMillis: meeting.end.millisofday,
        color: colorForCourse(selectedSection.course.code),
        conflict: conflictSectionKeys.has(selectedSection.key),
        disallowed: disallowedSectionKeys.has(selectedSection.key),
        preview: options.preview ?? false,
        waitlisted: isSectionWaitlisted(selectedSection.section),
      });
    });
  });

  return { blocks, unscheduled, possibleConflicts: possibleConflicts(entries) };
}

export function hasInterCampusCommute(blocks: readonly TimetableBlock[]): boolean {
  // Count campus changes only between classes that can meet in the same week.
  const campus = (block: TimetableBlock) =>
    block.buildingCode ? buildingCampus(block.buildingCode) : block.roomCampus;
  for (const day of new Set(blocks.map(block => block.day))) {
    const stops = blocks.filter(block => block.day === day && campus(block));
    const changes = visitWalks(stops, block => block.alternateWeeks, (from, to) =>
      Number(campus(from) !== campus(to)),
    );
    if (changes > 0) return true;
  }
  return false;
}

export function computeCreditTotals(
  plan: Plan,
  coursesByKey: Map<string, Course>,
): CreditTotals {
  return plan.pinned.reduce<CreditTotals>(
    (totals, pinned) => {
      const course = coursesByKey.get(pinnedKey(pinned));

      if (!course) {
        return totals;
      }

      if (course.sectionCode === "F") {
        return { ...totals, fall: totals.fall + course.maxCredit };
      }

      if (course.sectionCode === "S") {
        return { ...totals, winter: totals.winter + course.maxCredit };
      }

      return {
        fall: totals.fall + course.maxCredit / 2,
        winter: totals.winter + course.maxCredit / 2,
      };
    },
    { fall: 0, winter: 0 },
  );
}

/** The plan narrowed to the courses that run in `term`, full-year ones included. */
export function planForTerm(plan: Plan, term: Term): Plan {
  return {
    ...plan,
    pinned: plan.pinned.filter((pinned) =>
      courseAppliesToTerm(pinned.sectionCode, term),
    ),
  };
}

// A note about optional *attendance*, or an extracurricular trip, does not
// make an enrolment component optional. Require a statement about the whole
// activity, an actual section of that type and no links in either direction.
export function optionalActivities(course: Course, pin: PinnedCourse): string[] {
  if (!course.notes?.length || !course.primaryTeachMethod) return [];
  const notes = course.notes.map(({ content }) => stripHtml(content)).join(" ");
  const options: string[] = [];
  for (const [method, label] of [["TUT", "tutorials"], ["PRA", "practicals"]] as const) {
    if (method === course.primaryTeachMethod || pin.chosen[method]) continue;
    if (!new RegExp("\\b(?:optional (?:weekly )?" + label + " are offered|" + label + " are optional)\\b", "i").test(notes)) continue;
    if (/\b(?:mandatory|required|must|except|only)\b/i.test(notes)) continue;
    const activities = course.sections.filter(s => s.teachMethod === method);
    if (!activities.length || activities.some(s => s.linkedMeetingSections?.length || s.notes?.length)) continue;
    if (course.sections.some(s => s.requiredPractical || s.recommendedPartner ||
      s.linkedMeetingSections?.some(link => link.teachMethod === method))) continue;
    options.push(method);
  }
  return options;
}

/** Other-term half courses constrain full-year choices without becoming
 * candidates themselves. Their locks stay in the plan, including on fallback. */
export function fixedSectionsForTerm(plan: Plan, coursesByKey: Map<string, Course>, term: Term) {
  if (!plan.pinned.some(pin => pin.sectionCode === "Y")) return [];
  return selectedSectionsFromPlan(plan, coursesByKey)
    .filter(({ course }) => !courseAppliesToTerm(course.sectionCode, term))
    .map(({ course, teachMethod, section }, index) => ({
      inputIndex: -1 - index,
      courseCode: course.code,
      sectionCode: course.sectionCode,
      teachMethod,
      section,
    }));
}

export function buildGeneratorCourseInputs(
  plan: Plan,
  coursesByKey: Map<string, Course>,
  term: Term,
  omittedActivities?: ReadonlySet<string>,
): CourseInput[] {
  return planForTerm(plan, term).pinned.flatMap((pinned) => {
    const course = coursesByKey.get(pinnedKey(pinned));

    if (!course) {
      return [];
    }

    const input: CourseInput = { course };
    if (omittedActivities?.size) {
      const skip = optionalActivities(course, pinned).filter(method =>
        omittedActivities.has(pinnedKey(pinned) + ":" + method),
      );
      if (skip.length) {
        input.course = { ...course, sections: course.sections.filter(s => !skip.includes(s.teachMethod)) };
      }
    }

    // Any section the user explicitly chose is locked automatically; clearing a
    // choice (setting it to Auto) removes it here and lets the generator optimize.
    const lockedChoices = Object.fromEntries(
      Object.entries(pinned.chosen).filter((entry): entry is [TeachMethod, string] =>
        typeof entry[1] === "string" && entry[1].length > 0,
      ),
    );

    if (Object.keys(lockedChoices).length > 0) {
      input.locked = lockedChoices;
    }

    return [input];
  });
}

export function applyCandidateSelections(
  plan: Plan,
  coursesByKey: Map<string, Course>,
  candidate: CandidateTimetable,
): Array<{
  courseCode: string;
  sectionCode: Course["sectionCode"];
  teachMethod: TeachMethod;
  sectionName: string;
}> {
  return selectedSectionsFromCandidate(plan, coursesByKey, candidate).map((selection) => ({
    courseCode: selection.course.code,
    sectionCode: selection.course.sectionCode,
    teachMethod: selection.teachMethod,
    sectionName: selection.section.name,
  }));
}

export function courseAppliesToTerm(sectionCode: Course["sectionCode"], term: Term): boolean {
  return (
    sectionCode === "Y" ||
    (sectionCode === "F" && term === "fall") ||
    (sectionCode === "S" && term === "winter")
  );
}

export function unscheduledReason(section: Section, term: Term): string {
  const modes = section.deliveryModes.filter(({ session }) => sessionAppliesToTerm(session, term));
  return modes.length > 0 && modes.every(({ mode }) => mode === "ASYNC")
    ? "Asynchronous"
    : "TBA";
}

const SHORT_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

export function isManualMeeting(meeting: MeetingTime): boolean {
  return meeting.repetition === "MANUAL" || meeting.repetitionTime === "MANUAL";
}

export function meetingRecurrenceLabel(meeting: MeetingTime, compact = false): string {
  if (meeting.reservedTest) return "Reserved for tests on select dates";
  if (isManualMeeting(meeting)) return "Manual dates";
  if (meeting.weeklyStart === null) return "Dates unconfirmed";
  if (meeting.alternateWeeks) {
    const { start, teachingWeek } = meeting.alternateWeeks;
    if (teachingWeek) return `Biweekly from teaching week ${teachingWeek}`;
    if (!start) return meeting.alternateWeeks.campus ? "Biweekly (weeks unknown)" : "Biweekly";
    return `Biweekly from ${compact ? "" : "the week of "}${SHORT_DATE.format(new Date(start))}`;
  }
  if (meeting.repetitionTime === "FIRST_AND_THIRD_WEEK") {
    return compact ? "Weeks 1 & 3" : "Biweekly (weeks 1 & 3)";
  }
  if (meeting.repetitionTime === "SECOND_AND_FOURTH_WEEK") {
    return compact ? "Weeks 2 & 4" : "Biweekly (weeks 2 & 4)";
  }
  return compact ? "" : "Weekly";
}

export function activeMeetingsForTerm(section: Section, term: Term): MeetingTime[] {
  return meetingsForTerm(section, term).filter((meeting) => !meeting.reservedTest);
}

/** Course details and possible conflicts also need the occasional test slots. */
export function meetingsForTerm(section: Section, term: Term): MeetingTime[] {
  return section.meetingTimes.filter(
    (meeting) =>
      meeting.end.millisofday > meeting.start.millisofday &&
      sessionAppliesToTerm(meeting.sessionCode, term),
  );
}

/**
 * A single chosen section belonging to the current plan, expressed with just
 * the fields the conflict helper needs. `courseKey` identifies the owning
 * pinned course so callers can skip comparing a section against its own course.
 */
export interface PlanSelectedSection {
  courseKey: string;
  courseCode: string;
  sectionCode: SectionCode;
  teachMethod: TeachMethod;
  section: Section;
}

/**
 * Pure conflict check for a single section against the rest of the plan.
 *
 * Returns the first already-selected section (from a course other than
 * `courseKeyToSkip`) whose meeting times overlap `candidate` in a shared term,
 * or `null` when there is no conflict. Term logic mirrors the generator: an F
 * course and an S course never conflict, while a Y course is compared in both
 * terms.
 */
export function sectionConflictsWithPlan(
  candidate: Section,
  sectionCode: SectionCode,
  courseKeyToSkip: string,
  selected: readonly PlanSelectedSection[],
  certainty: "certain" | "possible" = "certain",
): PlanSelectedSection | null {
  const overlapsAt = certainty === "certain" ? meetingsConflict : meetingsMayConflict;
  // A switch replaces the old section and can clear a linked partner. Only
  // activities that remain selected can fill the candidate's opposite weeks.
  const chosen = selected.some((entry) =>
    entry.courseKey === courseKeyToSkip && entry.section.name === candidate.name,
  );
  const retained = chosen ? selected : selected.filter((entry) =>
    entry.courseKey !== courseKeyToSkip ||
    (entry.teachMethod !== candidate.teachMethod && selectionSatisfiesLinkage([candidate, entry.section])),
  );
  for (const other of retained) {
    if (other.courseKey === courseKeyToSkip) {
      continue;
    }

    for (const term of ["fall", "winter"] as const) {
      if (
        !courseAppliesToTerm(sectionCode, term) ||
        !courseAppliesToTerm(other.sectionCode, term)
      ) {
        continue;
      }

      const candidateMeetings = meetingsForTerm(candidate, term);
      const otherMeetings = meetingsForTerm(other.section, term);

      const overlaps = candidateMeetings.some((left) =>
        otherMeetings.some((right) => overlapsAt(left, right, retained, retained)),
      );

      if (overlaps) {
        return other;
      }
    }
  }

  return null;
}

export function selectedSectionKey(
  pinned: Pick<PinnedCourse, "courseCode" | "sectionCode">,
  teachMethod: TeachMethod,
  sectionName: string,
): string {
  return `${pinnedKey(pinned)}:${teachMethod}:${sectionName}`;
}

/**
 * Projects the richer `SelectedTimetableSection` shape (used by the timetable
 * rendering pipeline) down to the `PlanSelectedSection` fields the linkage and
 * conflict helpers need.
 */
export function planSelectedFromTimetableSections(
  selectedSections: readonly SelectedTimetableSection[],
): PlanSelectedSection[] {
  return selectedSections.map((selectedSection) => ({
    courseKey: selectedSection.courseKey,
    courseCode: selectedSection.course.code,
    sectionCode: selectedSection.course.sectionCode,
    teachMethod: selectedSection.teachMethod,
    section: selectedSection.section,
  }));
}

/**
 * Returns the composite keys of selected sections that violate UofT section
 * linkage (e.g. a tutorial that must be taken with a different lecture than the
 * one currently chosen). Sections are grouped by `courseKey`, and each is
 * checked against the other selected sections of the SAME course that belong to
 * a DIFFERENT teach method via `sectionAllowedByLinkage`.
 *
 * Keys use the same composite format as conflict keys (`selectedSectionKey`) so
 * callers can pass the result straight into `buildTermBlocks`.
 */
export function detectLinkageViolationSectionKeys(
  selected: readonly PlanSelectedSection[],
): Set<string> {
  const byCourse = new Map<string, PlanSelectedSection[]>();

  for (const entry of selected) {
    const group = byCourse.get(entry.courseKey);

    if (group) {
      group.push(entry);
    } else {
      byCourse.set(entry.courseKey, [entry]);
    }
  }

  const keys = new Set<string>();

  for (const group of byCourse.values()) {
    for (const entry of group) {
      const selectedOthers = group
        .filter((other) => other.teachMethod !== entry.teachMethod)
        .map((other) => other.section);

      if (!sectionAllowedByLinkage(entry.section, selectedOthers)) {
        keys.add(
          selectedSectionKey(
            { courseCode: entry.courseCode, sectionCode: entry.sectionCode },
            entry.teachMethod,
            entry.section.name,
          ),
        );
      }
    }
  }

  return keys;
}

export function colorForCourse(courseCode: string): string {
  let hash = 0;

  for (let index = 0; index < courseCode.length; index += 1) {
    hash = (hash * 31 + courseCode.charCodeAt(index)) >>> 0;
  }

  return COURSE_PALETTE[hash % COURSE_PALETTE.length] ?? COURSE_PALETTE[0]!;
}

function detectTermConflictSectionKeys(
  entries: readonly { key: string; section: Section }[],
): Set<string> {
  const conflicts = detectConflicts(entries.map(({ key, section }) => ({ ...section, name: key })));
  const keys = new Set<string>();

  conflicts.forEach((conflict) => {
    keys.add(conflict.first);
    keys.add(conflict.second);
  });

  return keys;
}

export function sessionAppliesToTerm(sessionCode: string, term: Term): boolean {
  try {
    const parsed = parseSessionCode(sessionCode);
    return parsed.term === "year" || parsed.term === term;
  } catch {
    return true;
  }
}

