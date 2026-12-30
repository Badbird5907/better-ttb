import { detectConflicts, type CandidateTimetable } from "@better-ttb/generator";
import {
  formatDay,
  isSectionFull,
  meetingLocationLabel,
  millisofdayToHHMM,
  selectionSatisfiesLinkage,
  sortedMeetingTimes,
  type Course,
  type Section,
} from "@better-ttb/shared";

import { formatMinutes, longestGapMinutes } from "@/lib/candidate-metrics";
import { sectionTopic } from "@/lib/meeting-notes";
import { DELIVERY_MODE_LABELS } from "@/lib/search";
import { isSectionWaitlisted } from "@/lib/section-status";
import { TERM_LABELS, otherTerm } from "@/lib/term";
import {
  activeMeetingsForTerm,
  buildTermBlocks,
  courseAppliesToTerm,
  meetingRecurrenceLabel,
  pinnedKey,
  selectedSectionsFromCandidate,
  sessionAppliesToTerm,
  type SelectedTimetableSection,
  type Term,
} from "@/lib/timetable";
import type { Plan } from "@/stores/plan";

export function candidateKey(candidate: CandidateTimetable): string {
  return candidate.selections
    .map(({ courseCode, sectionCode, teachMethod, sectionName }) =>
      [courseCode, sectionCode, teachMethod, sectionName].filter(Boolean).join(":"),
    )
    .join("|");
}

/** A candidate with its sections looked up, keyed by course and activity. */
export interface CandidateView {
  key: string;
  candidate: CandidateTimetable;
  slots: ReadonlyMap<string, SelectedTimetableSection>;
}

export function viewCandidate(
  plan: Plan,
  coursesByKey: Map<string, Course>,
  candidate: CandidateTimetable,
): CandidateView {
  return {
    key: candidateKey(candidate),
    candidate,
    slots: new Map(
      selectedSectionsFromCandidate(plan, coursesByKey, candidate).map((entry) => [
        `${entry.courseKey}:${entry.teachMethod}`,
        entry,
      ]),
    ),
  };
}

/** Every exact combination behind an option, the representative first. */
export function combinationsOf(candidate: CandidateTimetable): CandidateTimetable[] {
  return [candidate, ...(candidate.variants ?? [])];
}

export interface CandidateFigures {
  days: number;
  walk: number;
  /** Null when nothing meets at a set time this term. */
  start: number | null;
  end: number | null;
  gap: number;
  waitlisted: number;
  clashes: number;
}

export function candidateFigures(view: CandidateView, term: Term): CandidateFigures {
  const entries = [...view.slots.values()];
  const { blocks } = buildTermBlocks(entries, term, { preview: true });
  const { extras } = view.candidate;

  return {
    // The same figures the options are sorted by, so the two always agree.
    days: extras.daysOnCampus[term].length,
    walk: Math.round(extras.walkMinutesByTerm[term]),
    start: extras.earliestStartByTerm[term],
    end: blocks.length ? Math.max(...blocks.map((block) => block.endMillis)) : null,
    gap: longestGapMinutes(blocks),
    waitlisted: entries.filter(({ section }) => isSectionWaitlisted(section)).length,
    clashes: view.candidate.conflicts?.length ?? 0,
  };
}

/** The figures of an option in words, for screen readers. */
export function describeFigures(figures: CandidateFigures): string[] {
  return [
    figures.days > 0 && `${plural(figures.days, "day")} on campus`,
    figures.start !== null && `starts ${millisofdayToHHMM(figures.start)}`,
    figures.walk > 0 && `${formatMinutes(figures.walk)} walking`,
    figures.gap > 0 && `longest gap ${formatMinutes(figures.gap)}`,
    figures.waitlisted > 0 && `${figures.waitlisted} waitlisted`,
  ].filter((part) => part !== false);
}

/** What the student gains or gives up by taking `to` over `from`. */
export function describeTradeoffs(from: CandidateFigures, to: CandidateFigures): string[] {
  const count = (difference: number, noun: string) =>
    difference !== 0 &&
    `${Math.abs(difference)} ${difference > 0 ? "more" : "fewer"} ${pluralNoun(Math.abs(difference), noun)}`;
  const walk = to.walk - from.walk;
  const gap = to.gap - from.gap;
  const start = from.start !== null && to.start !== null ? (to.start - from.start) / 60_000 : 0;

  return [
    count(to.clashes - from.clashes, "clash"),
    count(to.days - from.days, "day on campus"),
    start !== 0 && `starts ${formatMinutes(Math.abs(start))} ${start > 0 ? "later" : "earlier"}`,
    walk !== 0 && `${formatMinutes(Math.abs(walk))} ${walk > 0 ? "more" : "less"} walking`,
    gap !== 0 && `longest gap ${formatMinutes(Math.abs(gap))} ${gap > 0 ? "longer" : "shorter"}`,
    count(to.waitlisted - from.waitlisted, "waitlisted section"),
  ].filter((part) => part !== false);
}

/** One option's section in a row of a side-by-side comparison. */
export interface ComparedSection {
  sectionName: string;
  times: string[];
  /** Only what sets this section apart from the others in the row. */
  details: string[];
}

export interface SectionComparison {
  slot: string;
  label: string;
  /** In the order of the options given. Null when an option has no such section. */
  sections: (ComparedSection | null)[];
}

/** The sections that are not the same in every option. */
export function compareSections(
  views: readonly CandidateView[],
  term: Term,
): SectionComparison[] {
  const slots = new Map(views.flatMap((view) => [...view.slots]));

  return [...slots].flatMap(([slot, { course, teachMethod }]) => {
    const entries = views.map((view) => view.slots.get(slot));
    if (new Set(entries.map((entry) => entry?.section.name)).size < 2) return [];

    const traits = entries.map((entry) => entry && sectionTraits(entry, term));
    const differs = (trait: keyof ReturnType<typeof sectionTraits>) =>
      new Set(traits.flatMap((values) => (values ? [values[trait]] : []))).size > 1;
    const shown = (["instructor", "topic", "delivery", "room", "weeks", "otherTerm"] as const).filter(
      // A new time nearly always means a new room, which only adds noise.
      (trait) => differs(trait) && !(trait === "room" && differs("time")),
    );

    return [
      {
        slot,
        label: `${course.code} ${teachMethod}`,
        sections: entries.map((entry, index) =>
          entry
            ? {
                sectionName: entry.section.name,
                times: meetingTimesList(entry.section, term),
                details: shown.map((trait) => traits[index]![trait]).filter(Boolean),
              }
            : null,
        ),
      },
    ];
  });
}

function meetingTimesList(section: Section, term: Term): string[] {
  const times = sortedMeetingTimes({
    meetingTimes: activeMeetingsForTerm(section, term),
  } as Section).map(
    ({ start, end }) =>
      `${formatDay(start.day)} ${millisofdayToHHMM(start.millisofday)}–${millisofdayToHHMM(end.millisofday)}`,
  );
  return times.length ? [...new Set(times)] : ["No set time"];
}

function meetingTimesLabel(section: Section, term: Term): string {
  return meetingTimesList(section, term).join(", ");
}

export interface SlotChoice {
  sectionName: string;
  /** The exact combination this choice previews. */
  candidate: CandidateTimetable;
  current: boolean;
  /** Only what sets this section apart from the others in the list. */
  details: string[];
  /** Other sections that have to change with this one. */
  moves: string[];
}

export interface SlotChoices {
  slot: string;
  label: string;
  current: string;
  choices: SlotChoice[];
}

/**
 * The sections that can be swapped without changing the week on screen. Each
 * choice leads to a combination the generator checked, as close as possible to
 * the current one, and says so when another section has to move with it.
 */
export function swappableSections(
  combinations: readonly CandidateView[],
  current: CandidateView,
  term: Term,
): SlotChoices[] {
  return [...current.slots].flatMap(([slot, entry]) => {
    const nearest = new Map<string, CandidateView>();

    for (const view of combinations) {
      const name = view.slots.get(slot)?.section.name;
      if (!name) continue;
      const best = nearest.get(name);
      if (!best || closeness(view, current) > closeness(best, current)) nearest.set(name, view);
    }
    if (nearest.size < 2) return [];

    const views = [...nearest].sort(([left], [right]) => left.localeCompare(right));
    const traits = views.map(([, view]) => sectionTraits(view.slots.get(slot)!, term));
    const distinct = (["topic", "time", "instructor", "delivery", "room", "seats", "weeks", "otherTerm"] as const).filter(
      (trait) => new Set(traits.map((values) => values[trait])).size > 1,
    );

    return [
      {
        slot,
        label: entry.course.code,
        current: entry.section.name,
        choices: views.map(([sectionName, view], index) => {
          const walk = Math.round(
            view.candidate.extras.walkMinutesByTerm[term] -
              current.candidate.extras.walkMinutesByTerm[term],
          );

          return {
            sectionName,
            candidate: view.candidate,
            current: view.key === current.key,
            details: [
              ...distinct.map((trait) => traits[index]![trait]),
              walk !== 0 &&
                `${formatMinutes(Math.abs(walk))} ${walk > 0 ? "more" : "less"} walking`,
            ].filter((detail): detail is string => Boolean(detail)),
            moves: movesWith(slot, entry, current, view),
          };
        }),
      },
    ];
  });
}

function closeness(view: CandidateView, current: CandidateView): number {
  let shared = 0;
  for (const [slot, entry] of current.slots) {
    if (view.slots.get(slot)?.section.name === entry.section.name) shared += 1;
  }
  return shared;
}

function movesWith(
  slot: string,
  entry: SelectedTimetableSection,
  current: CandidateView,
  view: CandidateView,
): string[] {
  return [...view.slots].flatMap(([otherSlot, other]) => {
    const now = current.slots.get(otherSlot)?.section.name;
    if (otherSlot === slot || other.section.name === now) return [];
    return [
      other.courseKey === entry.courseKey
        ? `Also switches to ${other.section.name}`
        : `Also switches ${other.course.code} to ${other.section.name}`,
    ];
  });
}

function sectionTraits({ course, section }: SelectedTimetableSection, term: Term) {
  const meetings = activeMeetingsForTerm(section, term);
  const other = otherTerm(term);
  const unique = (values: string[]) => [...new Set(values)].join(" / ");
  const delivery = (when: Term) => unique(section.deliveryModes
    .filter(({ session }) => sessionAppliesToTerm(session, when))
    .map(({ mode }) => DELIVERY_MODE_LABELS[mode] ?? mode));

  return {
    topic: sectionTopic(section) || "No topic listed",
    time: meetingTimesLabel(section, term),
    delivery: delivery(term) || "Delivery TBA",
    instructor:
      section.instructors
        .map(({ firstName, lastName }) => `${firstName} ${lastName}`.trim())
        .filter(Boolean)
        .join(", ") || "Instructor TBA",
    room: unique(meetings.map(({ building }) => meetingLocationLabel(building, section, " "))) || "Room TBA",
    seats: seatsLabel(section),
    weeks: unique(meetings.map((meeting) => meetingRecurrenceLabel(meeting))),
    // The grid only shows one term, so a full-year section can hide a change.
    otherTerm: courseAppliesToTerm(course.sectionCode, other)
      ? [TERM_LABELS[other], meetingTimesLabel(section, other), delivery(other)].filter(Boolean).join(" ")
      : "",
  };
}

function seatsLabel(section: Section): string {
  if (section.maxEnrolment <= 0) return "Seats unknown";
  if (isSectionWaitlisted(section)) return `Full, ${section.currentWaitlist} on waitlist`;
  if (isSectionFull(section)) return "Full";
  return `${plural(section.maxEnrolment - section.currentEnrolment, "seat")} left`;
}

export interface ClashNote {
  sections: string;
  when: string;
  suggestion: string;
}

/** Each clash in a fallback option, with something the student can do about it. */
export function describeClashes(
  view: CandidateView,
  plan: Plan,
  term: Term,
): ClashNote[] {
  const entries = [...view.slots.values()];
  const find = (label: string) =>
    entries.find(
      ({ course, section }) => label.includes(course.code) && label.endsWith(section.name),
    );
  const notes = new Map<string, ClashNote>();

  for (const conflict of view.candidate.conflicts ?? []) {
    const first = find(conflict.first);
    const second = find(conflict.second);
    const outside = conflict.term && conflict.term !== term;
    const sections = `${name(first, conflict.first)} and ${name(second, conflict.second)}`;
    const when = `${formatDay(conflict.day)} ${millisofdayToHHMM(conflict.startMillis)}–${millisofdayToHHMM(
      conflict.endMillis,
    )}${outside ? ` in ${TERM_LABELS[otherTerm(term)].toLowerCase()}` : ""}`;
    const key = `${sections} ${when}`;

    if (!notes.has(key)) {
      const suggestion = outside
        ? `Choose a different full-year section or change the conflicting class in ${TERM_LABELS[otherTerm(term)]}.`
        : suggestFix(first, second, entries, plan);
      notes.set(key, { sections, when, suggestion });
    }
  }

  return [...notes.values()];
}

function name(entry: SelectedTimetableSection | undefined, fallback: string): string {
  return entry ? `${entry.course.code} ${entry.section.name}` : fallback;
}

function suggestFix(
  first: SelectedTimetableSection | undefined,
  second: SelectedTimetableSection | undefined,
  entries: readonly SelectedTimetableSection[],
  plan: Plan,
): string {
  if (!first || !second) return "Change one of these sections, or drop one of the courses.";

  const sides = [first, second].map((entry) => ({
    entry,
    label: `${entry.course.code} ${entry.teachMethod}`,
    locked:
      plan.pinned.find((pinned) => pinnedKey(pinned) === entry.courseKey)?.chosen[
        entry.teachMethod
      ] === entry.section.name,
    alternative: clashFreeAlternative(entry, entries),
  }));
  const unlock =
    sides.find((side) => side.locked && side.alternative) ?? sides.find((side) => side.locked);

  if (unlock) {
    return unlock.alternative
      ? `Set ${unlock.label} to Auto. ${unlock.alternative} avoids this clash.`
      : `Set ${unlock.label} to Auto so the generator can try other sections.`;
  }

  const swap = sides.find((side) => side.alternative);
  if (swap) {
    return `${swap.entry.course.code} ${swap.alternative} avoids this clash, unless a required rule or your other term rules it out.`;
  }

  return first.courseKey === second.courseKey
    ? `No other open section of ${first.course.code} fits here. Try easing a rule or moving another course.`
    : `No single section swap fixes this. Try taking ${first.course.code} or ${second.course.code} in another term.`;
}

/** An open section that fits around everything else in the option. */
function clashFreeAlternative(
  entry: SelectedTimetableSection,
  entries: readonly SelectedTimetableSection[],
): string | null {
  const others = entries.filter((other) => other !== entry);
  const siblings = others
    .filter((other) => other.courseKey === entry.courseKey)
    .map((other) => other.section);
  // Section names repeat across courses, so mark the one being tried.
  const trial = "trial";

  return (
    entry.course.sections.find(
      (section) =>
        section.teachMethod === entry.teachMethod &&
        section.name !== entry.section.name &&
        section.cancelInd !== "Y" &&
        section.openLimitInd !== "C" &&
        selectionSatisfiesLinkage([...siblings, section]) &&
        !detectConflicts([
          ...others.map((other) => other.section),
          { ...section, name: trial },
        ]).some((conflict) => conflict.first === trial || conflict.second === trial),
    )?.name ?? null
  );
}

export interface ScoreLine {
  id: string;
  ruleId: string;
  detail: string;
  /** Points this rule took off 100, or null when that can't be worked out. */
  lost: number | null;
  required: boolean;
}

/**
 * Splits a score into what each rule cost. The rules can be edited after
 * generating, so the points are only given when they still add up to the score.
 */
export function scoreBreakdown(candidate: CandidateTimetable, plan: Plan): ScoreLine[] {
  const rules = new Map((plan.prefs.generator?.rules ?? []).map((rule) => [rule.id, rule]));
  const weightOf = (ruleId: string) => {
    const rule = rules.get(ruleId);
    return rule?.mode === "soft" ? Math.max(0, rule.weight) : 0;
  };
  const total = candidate.metrics.reduce((sum, metric) => sum + weightOf(metric.ruleId), 0);
  const lost = candidate.metrics.map((metric) =>
    total > 0 ? (100 * weightOf(metric.ruleId) * metric.penalty) / total : 0,
  );
  const addsUp =
    candidate.metrics.every((metric) => rules.has(metric.ruleId)) &&
    Math.abs(100 - lost.reduce((sum, points) => sum + points, 0) - candidate.score) < 0.5;

  return candidate.metrics.map((metric, index) => ({
    id: `${metric.ruleId}:${index}`,
    ruleId: metric.ruleId,
    detail: metric.detail,
    lost: addsUp ? lost[index]! : null,
    required: rules.get(metric.ruleId)?.mode === "hard",
  }));
}

export function plural(count: number, noun: string): string {
  return `${count} ${pluralNoun(count, noun)}`;
}

function pluralNoun(count: number, noun: string): string {
  if (count === 1) return noun;
  if (noun.endsWith("sh")) return `${noun}es`;
  return noun.startsWith("day ") ? noun.replace("day", "days") : `${noun}s`;
}
