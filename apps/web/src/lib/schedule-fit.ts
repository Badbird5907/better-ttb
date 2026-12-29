import { countClashes, meetingsConflict, unavoidableClashes } from "@better-ttb/generator";
import {
  selectionSatisfiesLinkage,
  weekPhase,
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
  sessionAppliesToTerm,
  type PlanSelectedSection,
  type Term,
} from "./timetable";

const TERMS = ["fall", "winter"] as const;
type MeetingsByDay = Map<DayNumber, { key: string; meeting: MeetingTime }[]>;

interface Choice {
  section: Section;
  fall: MeetingTime[];
  winter: MeetingTime[];
  /** How many of the sections already picked from its course it overlaps. */
  clashes: number;
}

function choiceFor(section: Section, code: SectionCode): Choice {
  return {
    section,
    fall: courseAppliesToTerm(code, "fall") ? activeMeetingsForTerm(section, "fall") : [],
    winter: courseAppliesToTerm(code, "winter") ? activeMeetingsForTerm(section, "winter") : [],
    clashes: 0,
  };
}

function hasKnownSchedule(choice: Choice, code: SectionCode): boolean {
  const { section, fall, winter } = choice;
  if (section.meetingTimes.every((meeting) => meeting.reservedTest)) {
    return (
      section.deliveryModes.every(({ mode }) => mode === "ASYNC") &&
      section.deliveryModes.some(({ session }) =>
        TERMS.some((term) => courseAppliesToTerm(code, term) && sessionAppliesToTerm(session, term)),
      )
    );
  }

  // A full-year course can have single-term activities. Only require a time
  // in the other term if the section declares non-asynchronous delivery there.
  for (const term of TERMS) {
    if (!courseAppliesToTerm(code, term) || choice[term].length) continue;
    if (section.deliveryModes.some(({ session, mode }) =>
      mode !== "ASYNC" && sessionAppliesToTerm(session, term),
    )) return false;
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

/** What a choice becomes once `picked` is taken: null when the two cannot go together. */
function besides(picked: Choice, choice: Choice, allowedClashes: number): Choice | null {
  if (!selectionSatisfiesLinkage([picked.section, choice.section])) return null;
  const clash = overlaps(picked.fall, choice.fall) || overlaps(picked.winter, choice.winter);
  const clashes = choice.clashes + Number(clash);
  if (clashes > allowedClashes) return null;
  return clash ? { ...choice, clashes } : choice;
}

function* combinations(
  groups: Choice[][],
  chosen: Section[],
  allowedClashes: number,
): Generator<Section[]> {
  // Try the most constrained method first. Only explore as far as the
  // caller needs (one match for course search, more for section previews).
  groups.sort((a, b) => a.length - b.length);
  const [first, ...rest] = groups;
  if (!first?.length) return;

  nextChoice: for (const choice of first) {
    const sections = [...chosen, choice.section];
    if (!rest.length) {
      if (selectionSatisfiesLinkage(sections)) yield sections;
      continue;
    }

    const clashesLeft = allowedClashes - choice.clashes;
    const remaining: Choice[][] = [];
    for (const group of rest) {
      const options = group.flatMap((other) => besides(choice, other, clashesLeft) ?? []);
      if (!options.length) continue nextChoice;
      remaining.push(options);
    }
    yield* combinations(remaining, sections, clashesLeft);
  }
}

/** Why a course that overlaps itself is offered anyway. */
export function unavoidableOverlapNote(courseCodes: readonly string[]): string {
  return `In the official timetable, sections of ${courseCodes.join(" and ")} always overlap each other, so every option includes that overlap.`;
}

/** Test for a complete course schedule without moving any existing choices. */
export function createScheduleFitFilter(
  selected: readonly PlanSelectedSection[],
): (course: Course) => boolean {
  const find = createScheduleFitFinder(selected);
  return (course) => !find(course).next().done;
}

/** Each result contains exactly one compatible section for every method. */
export function createScheduleFitFinder(
  selected: readonly PlanSelectedSection[],
): (course: Course) => Generator<Section[]> {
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

  function clashesWithPlan(choice: Choice, key: string, group?: Choice[]): boolean {
    for (const term of TERMS) {
      for (const meeting of choice[term]) {
        const slots = busy[term].get(meeting.start.day);
        if (!slots) continue;
        for (const other of slots) {
          if (other.key !== key && meetingsConflict(meeting, other.meeting, group, selected)) return true;
        }
      }
    }
    return false;
  }

  return function* (course) {
    if (course.cancelInd === "Y" || course.sections.length === 0) return;

    const key = courseKey(course);
    const locked = locks.get(key);
    const groups = new Map<string, Choice[]>();
    let rotating: Map<Section, Choice> | undefined;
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
      if (section.cancelInd === "Y") continue;
      if (section.openLimitInd === "C" && required !== section.name) continue;

      const choice = choiceFor(section, course.sectionCode);
      if (!hasKnownSchedule(choice, course.sectionCode) || clashesWithPlan(choice, key)) continue;
      if (section.meetingTimes.some((meeting) => weekPhase(meeting.alternateWeeks))) {
        (rotating ??= new Map()).set(section, choice);
      }
      group.push(choice);
    }

    if (course.primaryTeachMethod && !groups.has(course.primaryTeachMethod)) return;
    if (locked) {
      for (const method of locked.keys()) {
        if (!groups.has(method)) return;
      }
    }
    // A course that only runs with an overlap still fits, as it does in the generator.
    const allowedClashes = unavoidableClashes(course);
    const options = combinations([...groups.values()], [], allowedClashes);
    if (!rotating || rotating.size < 2) {
      yield* options;
      return;
    }
    // Only a complete combination tells us which two activities take turns.
    for (const sections of options) {
      if (countClashes(sections) > allowedClashes) continue;
      const rotation = sections.flatMap((section) => rotating.get(section) ?? []);
      if (!rotation.some((choice) => clashesWithPlan(choice, key, rotation))) yield sections;
    }
  };
}
