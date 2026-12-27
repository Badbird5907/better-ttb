import { meetingsConflict } from "@better-ttb/generator";
import {
  sectionAllowedByLinkage,
  selectionSatisfiesLinkage,
  type Course,
  type DayNumber,
  type MeetingTime,
  type Section,
  type SectionCode,
} from "@better-ttb/shared";

import {
  activeMeetingsForTerm,
  courseAppliesToTerm,
  courseKey,
  type PlanSelectedSection,
  type Term,
} from "./timetable";

const TERMS = ["fall", "winter"] as const;
type MeetingsByDay = Map<DayNumber, { key: string; meeting: MeetingTime }[]>;

interface Choice {
  section: Section;
  fall: MeetingTime[];
  winter: MeetingTime[];
}

function choiceFor(section: Section, code: SectionCode): Choice {
  return {
    section,
    fall: courseAppliesToTerm(code, "fall") ? activeMeetingsForTerm(section, "fall") : [],
    winter: courseAppliesToTerm(code, "winter") ? activeMeetingsForTerm(section, "winter") : [],
  };
}

function hasKnownSchedule({ section, fall, winter }: Choice): boolean {
  if (section.meetingTimes.length === 0) {
    return (
      section.deliveryModes.length > 0 &&
      section.deliveryModes.every(({ mode }) => mode === "ASYNC")
    );
  }

  return (
    (fall.length > 0 || winter.length > 0) &&
    section.meetingTimes.every(
      ({ start, end }) =>
        start.day >= 1 &&
        start.day <= 7 &&
        start.day === end.day &&
        start.millisofday >= 0 &&
        start.millisofday < end.millisofday &&
        end.millisofday <= 86_400_000,
    )
  );
}

function overlaps(left: MeetingTime[], right: MeetingTime[]): boolean {
  for (const a of left) {
    for (const b of right) {
      if (meetingsConflict(a, b)) return true;
    }
  }
  return false;
}

// A section with [] can be ruled out as soon as another choice excludes it.
// A nonempty list may still be satisfied by a third method, so leave the full
// mutual linkage check until we have one choice for every method.
function compatible(a: Choice, b: Choice): boolean {
  if (overlaps(a.fall, b.fall) || overlaps(a.winter, b.winter)) return false;
  const left = a.section.linkedMeetingSections;
  const right = b.section.linkedMeetingSections;
  if (left?.length && right?.length === 0) {
    return sectionAllowedByLinkage(b.section, [a.section]);
  }
  if (right?.length && left?.length === 0) {
    return sectionAllowedByLinkage(a.section, [b.section]);
  }
  return true;
}

function canComplete(groups: Choice[][], chosen: Section[]): boolean {
  // Try the most constrained method first. Stop as soon as any remaining
  // method loses its last option, or we find one complete schedule.
  groups.sort((a, b) => a.length - b.length);
  const [first, ...rest] = groups;
  if (!first?.length) return false;
  if (!rest.length && !chosen.length) return true;

  return first.some((choice) => {
    if (!rest.length) return selectionSatisfiesLinkage([...chosen, choice.section]);

    const remaining: Choice[][] = [];
    for (const group of rest) {
      const options = group.filter((other) => compatible(choice, other));
      if (!options.length) return false;
      remaining.push(options);
    }
    return canComplete(remaining, [...chosen, choice.section]);
  });
}

/** Test for a complete course schedule without moving any existing choices. */
export function createScheduleFitFilter(
  selected: readonly PlanSelectedSection[],
): (course: Course) => boolean {
  const locks = new Map<string, Map<string, string>>();
  const busy: Record<Term, MeetingsByDay> = { fall: new Map(), winter: new Map() };
  for (const entry of selected) {
    const methods = locks.get(entry.courseKey) ?? new Map<string, string>();
    methods.set(entry.teachMethod, entry.section.name);
    locks.set(entry.courseKey, methods);

    const choice = choiceFor(entry.section, entry.sectionCode);
    for (const term of TERMS) {
      for (const meeting of choice[term]) {
        const day = meeting.start.day;
        const slots = busy[term].get(day) ?? [];
        slots.push({ key: entry.courseKey, meeting });
        busy[term].set(day, slots);
      }
    }
  }

  function clashesWithPlan(choice: Choice, key: string): boolean {
    for (const term of TERMS) {
      for (const meeting of choice[term]) {
        const slots = busy[term].get(meeting.start.day);
        if (!slots) continue;
        for (const other of slots) {
          if (other.key !== key && meetingsConflict(meeting, other.meeting)) return true;
        }
      }
    }
    return false;
  }

  return (course) => {
    if (course.cancelInd === "Y" || course.sections.length === 0) return false;

    const key = courseKey(course);
    const locked = locks.get(key);
    const groups = new Map<string, Choice[]>();
    for (const section of course.sections) {
      // Register methods before filtering so an unavailable required activity
      // cannot disappear and turn an incomplete schedule into a match.
      const method = section.teachMethod;
      let group = groups.get(method);
      if (!group) {
        group = [];
        groups.set(method, group);
      }
      const required = locked?.get(method);
      if (required && required !== section.name) continue;
      if (section.cancelInd === "Y" || section.openLimitInd === "C") continue;

      const choice = choiceFor(section, course.sectionCode);
      if (!hasKnownSchedule(choice) || clashesWithPlan(choice, key)) continue;
      group.push(choice);
    }

    if (course.primaryTeachMethod && !groups.has(course.primaryTeachMethod)) return false;
    if (locked) {
      for (const method of locked.keys()) {
        if (!groups.has(method)) return false;
      }
    }
    return canComplete([...groups.values()], []);
  };
}
