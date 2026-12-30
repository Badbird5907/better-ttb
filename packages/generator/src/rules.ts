import type { DayNumber, MeetingTime } from "@better-ttb/shared";
import {
  crossesCampuses,
  isNonGeographicMeetingBuilding,
  isSectionWaitlisted,
  visitWalks,
  UOFT_TRANSFER_GRACE_MINUTES,
  walkSecondsFromMap,
} from "@better-ttb/shared";

import type {
  CandidateExtras,
  Coordinates,
  RuleConfig,
  RuleMetric,
  SelectedSection,
  Term,
  TightTransfer,
} from "./types";
import {
  activeMeetings,
  DAY_NUMBERS,
  formatClock,
  intervalsOverlap,
  isFullSection,
  makeDayRecord,
  meetingRunsInTerm,
  meetingEndMinutes,
  meetingStartMinutes,
  millisToMinutes,
  overlapMillis,
  roundMinutes,
  sectionDeliveryModes,
  sectionInstructorText,
  sortDays,
  termsForSectionCode,
  walkMinutes,
} from "./time";

interface ScheduledMeeting {
  term: Term;
  day: DayNumber;
  startMillis: number;
  endMillis: number;
  label: string;
  meeting: MeetingTime;
}

interface Transfer {
  alternating: boolean;
  term: Term;
  day: DayNumber;
  from: string;
  to: string;
  /** Listed-time gap: `next.start - prev.end`. Used for tight-transfer selection. */
  gapMin: number;
  /**
   * Walk-feasibility window: `gapMin + UOFT_TRANSFER_GRACE_MINUTES`, since UofT
   * classes start 10 min after their listed time. Used only for walkability.
   */
  feasibilityGapMin: number;
  walkMin: number | null;
}

export interface EvaluationContext {
  selectedSections: SelectedSection[];
  meetingsByTerm: Record<Term, ScheduledMeeting[]>;
  transfers: Transfer[];
  extras: CandidateExtras;
}

interface HardRuleOptions {
  partial: boolean;
}

const TERMS: Term[] = ["fall", "winter"];
const MAX_REASONABLE_DAY_SPAN_MINUTES = 14 * 60;

function earliestStartOf(meetings: readonly ScheduledMeeting[]): number | null {
  return meetings.length === 0
    ? null
    : Math.min(...meetings.map((meeting) => meeting.startMillis));
}

export function buildEvaluationContext(
  selectedSections: readonly SelectedSection[],
  buildings?: Record<string, Coordinates>,
  walkSeconds?: Record<string, number>,
): EvaluationContext {
  const meetingsByTerm: Record<Term, ScheduledMeeting[]> = {
    fall: [],
    winter: [],
  };

  for (const selectedSection of selectedSections) {
    const terms = termsForSectionCode(selectedSection.sectionCode);
    const sectionMeetings = activeMeetings(selectedSection.section);

    for (const meeting of sectionMeetings) {
      for (const term of terms) {
        if (terms.length > 1 && !meetingRunsInTerm(meeting, term)) {
          continue;
        }

        meetingsByTerm[term].push({
          term,
          day: meeting.start.day,
          startMillis: meeting.start.millisofday,
          endMillis: meeting.end.millisofday,
          label: `${selectedSection.courseCode} ${selectedSection.section.name}`,
          meeting,
        });
      }
    }
  }

  for (const term of TERMS) {
    meetingsByTerm[term].sort(compareScheduledMeetings);
  }

  const daysOnCampus = {
    fall: daysForMeetings(meetingsByTerm.fall),
    winter: daysForMeetings(meetingsByTerm.winter),
  };
  const allMeetings = [...meetingsByTerm.fall, ...meetingsByTerm.winter];
  const earliestStart = earliestStartOf(allMeetings);
  const latestEnd =
    allMeetings.length === 0 ? null : Math.max(...allMeetings.map((meeting) => meeting.endMillis));
  const { transfers, alternateDays } = buildTransfers(meetingsByTerm, buildings, walkSeconds);
  const totalWalkMinutesPerDay = makeDayRecord(0);
  const walkMinutesByTerm: Record<Term, number> = { fall: 0, winter: 0 };
  const tightTransfers: TightTransfer[] = [];

  function addWalk(term: Term, day: DayNumber, minutes: number) {
    totalWalkMinutesPerDay[day] = roundMinutes(totalWalkMinutesPerDay[day] + minutes);
    walkMinutesByTerm[term] = roundMinutes(walkMinutesByTerm[term] + minutes);
  }

  for (const { term, day, minutes } of alternateDays) addWalk(term, day, minutes);
  for (const transfer of transfers) {
    if (transfer.walkMin === null) {
      continue;
    }

    // Count every possible transfer for hard rules, but never add two
    // mutually exclusive routes to the same day's walking total.
    if (!transfer.alternating) addWalk(transfer.term, transfer.day, transfer.walkMin);
    if (transfer.gapMin <= 30) {
      tightTransfers.push({
        day: transfer.day,
        from: transfer.from,
        to: transfer.to,
        gapMin: roundMinutes(transfer.gapMin),
        walkMin: roundMinutes(transfer.walkMin),
      });
    }
  }

  return {
    selectedSections: [...selectedSections],
    meetingsByTerm,
    transfers,
    extras: {
      totalWalkMinutesPerDay,
      walkMinutesByTerm,
      tightTransfers: tightTransfers.sort(compareTightTransfers),
      daysOnCampus,
      earliestStart,
      earliestStartByTerm: {
        fall: earliestStartOf(meetingsByTerm.fall),
        winter: earliestStartOf(meetingsByTerm.winter),
      },
      latestEnd,
    },
  };
}

export function evaluateRules(
  rules: readonly RuleConfig[],
  context: EvaluationContext,
): RuleMetric[] {
  return rules.map((rule) => evaluateRule(rule, context));
}

export function violatesHardRules(
  rules: readonly RuleConfig[],
  context: EvaluationContext,
  options: HardRuleOptions,
): boolean {
  for (const rule of rules) {
    if (rule.mode !== "hard" || shouldSkipHardRule(rule, options)) {
      continue;
    }

    if (evaluateRule(rule, context).penalty > 0) {
      return true;
    }
  }

  return false;
}

export function scoreMetrics(rules: readonly RuleConfig[], metrics: readonly RuleMetric[]): number {
  let totalWeight = 0;
  let weightedPenalty = 0;

  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index];
    const metric = metrics[index];

    if (!rule || !metric || rule.mode !== "soft" || rule.weight <= 0) {
      continue;
    }

    totalWeight += rule.weight;
    weightedPenalty += rule.weight * clamp01(metric.penalty);
  }

  if (totalWeight <= 0) {
    return 100;
  }

  return Number((100 * (1 - weightedPenalty / totalWeight)).toFixed(6));
}

function evaluateRule(rule: RuleConfig, context: EvaluationContext): RuleMetric {
  switch (rule.kind) {
    case "max-gap":
      return evaluateMaxGap(rule, context);
    case "max-walk":
      return evaluateMaxWalk(rule, context);
    case "blocked-times":
      return evaluateBlockedTimes(rule, context);
    case "earliest-start":
      return evaluateEarliestStart(rule, context);
    case "latest-end":
      return evaluateLatestEnd(rule, context);
    case "days-off":
      return evaluateDaysOff(rule, context);
    case "compactness":
      return evaluateCompactness(rule, context);
    case "lunch-break":
      return evaluateLunchBreak(rule, context);
    case "avoid-full-sections":
      return evaluateAvoidFullSections(rule, context);
    case "avoid-waitlist":
      return evaluateAvoidWaitlist(rule, context);
    case "prefer-delivery":
      return evaluatePreferDelivery(rule, context);
    case "prefer-instructor":
      return evaluatePreferInstructor(rule, context);
  }
}

function evaluateMaxGap(
  rule: Extract<RuleConfig, { kind: "max-gap" }>,
  context: EvaluationContext,
): RuleMetric {
  const threshold = Math.max(0, rule.maxGapMinutes);
  const gaps: number[] = [];

  for (const term of TERMS) {
    // Nested meetings are possible even in strict mode (official overlaps).
    // A break only starts when the last occupied block has ended.
    let day = 0;
    let occupiedUntil = 0;
    for (const meeting of context.meetingsByTerm[term]) {
      if (day !== meeting.day) {
        day = meeting.day;
        occupiedUntil = meeting.endMillis;
        continue;
      }
      const gap = millisToMinutes(meeting.startMillis - occupiedUntil);
      if (gap > threshold) gaps.push(gap);
      occupiedUntil = Math.max(occupiedUntil, meeting.endMillis);
    }
  }

  if (gaps.length === 0) {
    return metric(rule.id, 0, `0 gaps > ${threshold}min`);
  }

  const worstGap = Math.max(...gaps);
  const worstExcess = worstGap - threshold;
  const penalty = threshold === 0 ? 1 : clamp01(worstExcess / threshold);

  return metric(
    rule.id,
    penalty,
    `${gaps.length} gaps > ${threshold}min (worst ${Math.round(worstGap)}min)`,
  );
}

function evaluateMaxWalk(
  rule: Extract<RuleConfig, { kind: "max-walk" }>,
  context: EvaluationContext,
): RuleMetric {
  const threshold = Math.max(0, rule.maxWalkMinutes);
  const tightTransfers = context.transfers.filter((transfer) => transfer.gapMin <= 30);
  let overLimit = 0;
  let impossible = 0;
  let worstPenalty = 0;

  for (const transfer of tightTransfers) {
    if (transfer.walkMin === null) {
      continue;
    }

    if (transfer.walkMin > threshold) {
      overLimit += 1;
      worstPenalty = Math.max(
        worstPenalty,
        threshold === 0 ? 1 : (transfer.walkMin - threshold) / threshold,
      );
    }

    // Feasibility uses the graced window (listed gap + 10 min UofT start delay),
    // not the listed gap, since classes start 10 minutes late.
    if (transfer.walkMin > transfer.feasibilityGapMin) {
      impossible += 1;
      worstPenalty = Math.max(
        worstPenalty,
        transfer.feasibilityGapMin <= 0
          ? 1
          : (transfer.walkMin - transfer.feasibilityGapMin) / transfer.feasibilityGapMin,
      );
    }
  }

  if (tightTransfers.length === 0) {
    return metric(rule.id, 0, `0 back-to-back transfers > ${threshold}min`);
  }

  return metric(
    rule.id,
    clamp01(worstPenalty),
    `${overLimit} walks > ${threshold}min, ${impossible} impossible transfers`,
  );
}

function evaluateBlockedTimes(
  rule: Extract<RuleConfig, { kind: "blocked-times" }>,
  context: EvaluationContext,
): RuleMetric {
  let overlapMinutes = 0;
  let overlapCount = 0;
  const windowMinutes = rule.windows.reduce(
    (sum, window) => sum + Math.max(0, millisToMinutes(window.endMillis - window.startMillis)),
    0,
  );

  for (const term of TERMS) {
    for (const meeting of context.meetingsByTerm[term]) {
      for (const window of rule.windows) {
        if (meeting.day !== window.day) {
          continue;
        }

        const overlap = overlapMillis(
          meeting.startMillis,
          meeting.endMillis,
          window.startMillis,
          window.endMillis,
        );

        if (overlap > 0) {
          overlapCount += 1;
          overlapMinutes += millisToMinutes(overlap);
        }
      }
    }
  }

  const penalty = overlapMinutes === 0 ? 0 : windowMinutes === 0 ? 1 : overlapMinutes / windowMinutes;

  return metric(
    rule.id,
    clamp01(penalty),
    `${overlapCount} blocked overlaps (${Math.round(overlapMinutes)}min)`,
  );
}

function evaluateEarliestStart(
  rule: Extract<RuleConfig, { kind: "earliest-start" }>,
  context: EvaluationContext,
): RuleMetric {
  const starts = TERMS.flatMap((term) =>
    context.meetingsByTerm[term].map((meeting) => meeting.startMillis),
  );
  const earlyStarts = starts.filter((start) => start < rule.millisofday);

  if (earlyStarts.length === 0) {
    return metric(rule.id, 0, `no starts before ${formatClock(rule.millisofday)}`);
  }

  const earliest = Math.min(...earlyStarts);
  const excess = millisToMinutes(rule.millisofday - earliest);

  return metric(
    rule.id,
    clamp01(excess / 180),
    `earliest ${formatClock(earliest)} before ${formatClock(rule.millisofday)} by ${Math.round(
      excess,
    )}min`,
  );
}

function evaluateLatestEnd(
  rule: Extract<RuleConfig, { kind: "latest-end" }>,
  context: EvaluationContext,
): RuleMetric {
  const ends = TERMS.flatMap((term) => context.meetingsByTerm[term].map((meeting) => meeting.endMillis));
  const lateEnds = ends.filter((end) => end > rule.millisofday);

  if (lateEnds.length === 0) {
    return metric(rule.id, 0, `no ends after ${formatClock(rule.millisofday)}`);
  }

  const latest = Math.max(...lateEnds);
  const excess = millisToMinutes(latest - rule.millisofday);

  return metric(
    rule.id,
    clamp01(excess / 180),
    `latest ${formatClock(latest)} after ${formatClock(rule.millisofday)} by ${Math.round(
      excess,
    )}min`,
  );
}

function evaluateDaysOff(
  rule: Extract<RuleConfig, { kind: "days-off" }>,
  context: EvaluationContext,
): RuleMetric {
  if (rule.days && rule.days.length > 0) {
    const preferredDays = new Set(rule.days);
    const occupied = TERMS.flatMap((term) =>
      context.extras.daysOnCampus[term].filter((day) => preferredDays.has(day)),
    );
    const uniqueOccupied = sortDays(new Set(occupied));
    const penalty = uniqueOccupied.length / preferredDays.size;

    return metric(
      rule.id,
      clamp01(penalty),
      uniqueOccupied.length === 0
        ? `preferred days free: ${rule.days.join(",")}`
        : `occupied preferred days: ${uniqueOccupied.join(",")}`,
    );
  }

  const target = Math.max(0, rule.count ?? 1);
  const fallFree = DAY_NUMBERS.length - context.extras.daysOnCampus.fall.length;
  const winterFree = DAY_NUMBERS.length - context.extras.daysOnCampus.winter.length;
  const worstShortfall = Math.max(0, target - fallFree, target - winterFree);

  return metric(
    rule.id,
    target === 0 ? 0 : clamp01(worstShortfall / target),
    `fall ${fallFree} free days, winter ${winterFree} free days (target ${target})`,
  );
}

function evaluateCompactness(
  rule: Extract<RuleConfig, { kind: "compactness" }>,
  context: EvaluationContext,
): RuleMetric {
  let totalSpan = 0;

  for (const term of TERMS) {
    for (const day of DAY_NUMBERS) {
      const meetings = context.meetingsByTerm[term].filter((meeting) => meeting.day === day);
      if (meetings.length === 0) {
        continue;
      }

      const firstStart = Math.min(...meetings.map((meeting) => meeting.startMillis));
      const lastEnd = Math.max(...meetings.map((meeting) => meeting.endMillis));
      totalSpan += millisToMinutes(lastEnd - firstStart);
    }
  }

  const maxSpan = TERMS.length * DAY_NUMBERS.length * MAX_REASONABLE_DAY_SPAN_MINUTES;
  const compactPenalty = maxSpan === 0 ? 0 : clamp01(totalSpan / maxSpan);
  const penalty = rule.preference === "compact" ? compactPenalty : clamp01(1 - compactPenalty);

  return metric(
    rule.id,
    penalty,
    `${rule.preference} span ${Math.round(totalSpan)}min`,
  );
}

function evaluateLunchBreak(
  rule: Extract<RuleConfig, { kind: "lunch-break" }>,
  context: EvaluationContext,
): RuleMetric {
  const target = Math.max(0, rule.minMinutes);
  const violations: Array<{ term: Term; day: DayNumber; best: number }> = [];

  for (const term of TERMS) {
    for (const day of DAY_NUMBERS) {
      const busy = context.meetingsByTerm[term]
        .filter(
          (meeting) =>
            meeting.day === day &&
            intervalsOverlap(
              meeting.startMillis,
              meeting.endMillis,
              rule.startMillis,
              rule.endMillis,
            ),
        )
        .map((meeting) => ({
          start: Math.max(meeting.startMillis, rule.startMillis),
          end: Math.min(meeting.endMillis, rule.endMillis),
        }))
        .sort((a, b) => a.start - b.start || a.end - b.end);

      const bestFree = largestFreeBlockMinutes(rule.startMillis, rule.endMillis, busy);
      if (bestFree < target) {
        violations.push({ term, day, best: bestFree });
      }
    }
  }

  if (violations.length === 0) {
    return metric(rule.id, 0, `lunch break >= ${target}min available`);
  }

  const worstShortfall = Math.max(...violations.map((violation) => target - violation.best));

  return metric(
    rule.id,
    target === 0 ? 0 : clamp01(worstShortfall / target),
    `${violations.length} days without ${target}min lunch (worst ${Math.round(
      target - worstShortfall,
    )}min)`,
  );
}

function evaluateAvoidFullSections(
  rule: Extract<RuleConfig, { kind: "avoid-full-sections" }>,
  context: EvaluationContext,
): RuleMetric {
  const fullSections = context.selectedSections.filter((selectedSection) =>
    isFullSection(selectedSection.section),
  );
  const penalty =
    context.selectedSections.length === 0 ? 0 : fullSections.length / context.selectedSections.length;

  return metric(
    rule.id,
    penalty,
    `${fullSections.length} full sections`,
  );
}

function evaluateAvoidWaitlist(
  rule: Extract<RuleConfig, { kind: "avoid-waitlist" }>,
  context: EvaluationContext,
): RuleMetric {
  const waitlisted = context.selectedSections.filter((selectedSection) =>
    isSectionWaitlisted(selectedSection.section),
  );
  const penalty =
    context.selectedSections.length === 0 ? 0 : waitlisted.length / context.selectedSections.length;

  return metric(rule.id, penalty, `${waitlisted.length} waitlisted sections`);
}

function evaluatePreferDelivery(
  rule: Extract<RuleConfig, { kind: "prefer-delivery" }>,
  context: EvaluationContext,
): RuleMetric {
  if (rule.modes.length === 0) {
    return metric(rule.id, 0, "no delivery preferences");
  }

  const preferred = new Set(rule.modes);
  const mismatches = context.selectedSections.filter((selectedSection) => {
    const modes = sectionDeliveryModes(selectedSection.section);
    return !modes.some((mode) => preferred.has(mode));
  });
  const penalty =
    context.selectedSections.length === 0 ? 0 : mismatches.length / context.selectedSections.length;

  return metric(rule.id, penalty, `${mismatches.length} sections outside preferred delivery`);
}

function evaluatePreferInstructor(
  rule: Extract<RuleConfig, { kind: "prefer-instructor" }>,
  context: EvaluationContext,
): RuleMetric {
  const needles = rule.names.map((name) => name.trim().toLowerCase()).filter(Boolean);

  if (needles.length === 0) {
    return metric(rule.id, 0, "no instructor preferences");
  }

  const mismatches = context.selectedSections.filter((selectedSection) => {
    const instructorText = sectionInstructorText(selectedSection.section);
    return !needles.some((needle) => instructorText.includes(needle));
  });
  const penalty =
    context.selectedSections.length === 0 ? 0 : mismatches.length / context.selectedSections.length;

  return metric(rule.id, penalty, `${mismatches.length} sections without preferred instructor`);
}

function buildTransfers(
  meetingsByTerm: Record<Term, ScheduledMeeting[]>,
  buildings?: Record<string, Coordinates>,
  walkSeconds?: Record<string, number>,
) {
  const transfers: Transfer[] = [];
  const alternateDays: { term: Term; day: DayNumber; minutes: number }[] = [];

  for (const term of TERMS) {
    for (const day of DAY_NUMBERS) {
      const meetings = meetingsByTerm[term].filter((meeting) => meeting.day === day);

      if (meetings.length < 2) continue;
      const alternating = meetings.some(({ meeting }) =>
        meeting.alternateWeeks?.campus || meeting.alternateWeeks?.weeks);
      const total = visitWalks(meetings, (stop) => stop.meeting.alternateWeeks, (current, next) => {
        if (!isOnCampusMeeting(current) || !isOnCampusMeeting(next)) return 0;
        const gapMin = meetingStartMinutes(next.meeting) - meetingEndMinutes(current.meeting);
        if (gapMin < 0) return 0;

        const walkMin = transferWalkMinutes(current, next, buildings, walkSeconds);
        transfers.push({
          alternating,
          term,
          day,
          from: current.label,
          to: next.label,
          gapMin,
          feasibilityGapMin: gapMin + UOFT_TRANSFER_GRACE_MINUTES,
          walkMin,
        });
        return roundMinutes(walkMin ?? 0);
      }, (stop) => stop.endMillis);
      if (alternating) alternateDays.push({ term, day, minutes: total });
    }
  }

  transfers.sort(
    (a, b) =>
      a.day - b.day ||
      a.gapMin - b.gapMin ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to) ||
      a.term.localeCompare(b.term),
  );
  return { transfers, alternateDays };
}

function transferWalkMinutes(
  current: ScheduledMeeting,
  next: ScheduledMeeting,
  buildings?: Record<string, Coordinates>,
  walkSeconds?: Record<string, number>,
): number | null {
  const currentCode = current.meeting.building.buildingCode;
  const nextCode = next.meeting.building.buildingCode;

  if (crossesCampuses(currentCode, nextCode)) return null;
  if (currentCode && nextCode && currentCode === nextCode) {
    return 0;
  }

  // Prefer real pedestrian durations from the walk matrix when both codes are
  // present and the pair is known; fall back to the haversine estimate.
  if (currentCode && nextCode) {
    const seconds = walkSecondsFromMap(walkSeconds, currentCode, nextCode);
    if (seconds !== null) {
      return seconds / 60;
    }
  }

  const currentCoordinates = currentCode ? buildings?.[currentCode] : undefined;
  const nextCoordinates = nextCode ? buildings?.[nextCode] : undefined;

  if (!currentCoordinates || !nextCoordinates) {
    return null;
  }

  return walkMinutes(currentCoordinates, nextCoordinates);
}

function largestFreeBlockMinutes(
  startMillis: number,
  endMillis: number,
  busy: Array<{ start: number; end: number }>,
): number {
  let cursor = startMillis;
  let largest = 0;

  for (const interval of busy) {
    if (interval.end <= cursor) {
      continue;
    }

    largest = Math.max(largest, millisToMinutes(interval.start - cursor));
    cursor = Math.max(cursor, interval.end);
  }

  largest = Math.max(largest, millisToMinutes(endMillis - cursor));
  return Math.max(0, largest);
}

function daysForMeetings(meetings: ScheduledMeeting[]): DayNumber[] {
  return sortDays(new Set(meetings.filter(isOnCampusMeeting).map((meeting) => meeting.day)));
}

function isOnCampusMeeting(meeting: ScheduledMeeting): boolean {
  return isCampusMeeting(meeting.meeting);
}

export function isCampusMeeting(meeting: MeetingTime): boolean {
  const { building } = meeting;
  // Multiple room assignments can imply campus attendance without a single
  // known destination for the walking-time calculation.
  const physical = (room: MeetingTime["building"]) =>
    room.buildingCode.trim().length > 0 && !isNonGeographicMeetingBuilding(room);
  return physical(building) || !!building.roomOptions?.some(physical);
}

function compareScheduledMeetings(first: ScheduledMeeting, second: ScheduledMeeting): number {
  return (
    first.day - second.day ||
    first.startMillis - second.startMillis ||
    first.endMillis - second.endMillis ||
    first.label.localeCompare(second.label)
  );
}

function compareTightTransfers(first: TightTransfer, second: TightTransfer): number {
  return (
    first.day - second.day ||
    first.gapMin - second.gapMin ||
    first.from.localeCompare(second.from) ||
    first.to.localeCompare(second.to)
  );
}

function shouldSkipHardRule(rule: RuleConfig, options: HardRuleOptions): boolean {
  if (rule.kind === "compactness") {
    return true;
  }

  // A later selection may fill a gap or replace a direct walk with two
  // feasible shorter ones. Only the final adjacency is conclusive.
  return options.partial && (rule.kind === "max-gap" || rule.kind === "max-walk");
}

function metric(ruleId: string, penalty: number, detail: string): RuleMetric {
  return {
    ruleId,
    penalty: clamp01(penalty),
    detail,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }

  return Math.max(0, Math.min(1, value));
}
