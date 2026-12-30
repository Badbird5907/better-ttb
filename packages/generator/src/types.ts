import type {
  Course,
  DayNumber,
  DeliveryMode,
  Section,
  TeachMethod,
} from "@better-ttb/shared";

export type RuleMode = "hard" | "soft";
export type Term = "fall" | "winter";

export interface Coordinates {
  lat: number;
  lng: number;
}

interface RuleBase<TKind extends string> {
  id: string;
  kind: TKind;
  mode: RuleMode;
  weight: number;
}

export interface MaxGapRuleConfig extends RuleBase<"max-gap"> {
  maxGapMinutes: number;
}

export interface MaxWalkRuleConfig extends RuleBase<"max-walk"> {
  maxWalkMinutes: number;
}

export interface BlockedTimesRuleConfig extends RuleBase<"blocked-times"> {
  windows: Array<{
    day: DayNumber;
    startMillis: number;
    endMillis: number;
  }>;
}

export interface EarliestStartRuleConfig extends RuleBase<"earliest-start"> {
  millisofday: number;
}

export interface LatestEndRuleConfig extends RuleBase<"latest-end"> {
  millisofday: number;
}

export interface DaysOffRuleConfig extends RuleBase<"days-off"> {
  count?: number;
  days?: DayNumber[];
}

export interface CompactnessRuleConfig extends RuleBase<"compactness"> {
  preference: "compact" | "spread";
}

export interface LunchBreakRuleConfig extends RuleBase<"lunch-break"> {
  startMillis: number;
  endMillis: number;
  minMinutes: number;
}

export interface AvoidFullSectionsRuleConfig
  extends RuleBase<"avoid-full-sections"> {}

export interface AvoidWaitlistRuleConfig extends RuleBase<"avoid-waitlist"> {}

export interface PreferDeliveryRuleConfig extends RuleBase<"prefer-delivery"> {
  modes: DeliveryMode[];
}

export interface PreferInstructorRuleConfig extends RuleBase<"prefer-instructor"> {
  names: string[];
}

export type RuleConfig =
  | MaxGapRuleConfig
  | MaxWalkRuleConfig
  | BlockedTimesRuleConfig
  | EarliestStartRuleConfig
  | LatestEndRuleConfig
  | DaysOffRuleConfig
  | CompactnessRuleConfig
  | LunchBreakRuleConfig
  | AvoidFullSectionsRuleConfig
  | AvoidWaitlistRuleConfig
  | PreferDeliveryRuleConfig
  | PreferInstructorRuleConfig;

export interface CourseInput {
  course: Course;
  locked?: Partial<Record<TeachMethod, string>>;
  excludedSections?: string[];
}

export interface GeneratorConfig {
  /** Group and compare the visible week in this term. Rules still check both terms. */
  term?: Term;
  /** Saved half-course sections in the other term. Checked only against full-year choices. */
  fixedSections?: SelectedSection[];
  /** Explicitly permit time clashes, keeping all other hard constraints. */
  allowConflicts?: boolean;
  rules: RuleConfig[];
  maxResults?: number;
  maxCombinations?: number;
  buildings?: Record<string, Coordinates>;
  /**
   * Real pedestrian walking durations between buildings as a flat
   * `"FROM|TO" -> seconds` map (see `WalkSecondsMap` in `@better-ttb/shared`).
   * When present, back-to-back walk feasibility prefers these durations and
   * falls back to the haversine `walkMinutes` estimate for unknown pairs.
   */
  walkSeconds?: Record<string, number>;
}

export interface Selection {
  /** Included on generated selections to distinguish F, S and Y offerings. */
  sectionCode?: Course["sectionCode"];
  courseCode: string;
  teachMethod: TeachMethod;
  sectionName: string;
}

export interface RuleMetric {
  ruleId: string;
  penalty: number;
  detail: string;
}

export interface TightTransfer {
  day: DayNumber;
  from: string;
  to: string;
  gapMin: number;
  walkMin: number;
}

export interface CandidateExtras {
  totalWalkMinutesPerDay: Record<DayNumber, number>;
  /** The same walking, split by term: a full-year course is walked to in both. */
  walkMinutesByTerm: Record<Term, number>;
  tightTransfers: TightTransfer[];
  daysOnCampus: {
    fall: DayNumber[];
    winter: DayNumber[];
  };
  earliestStart: number | null;
  earliestStartByTerm: Record<Term, number | null>;
  latestEnd: number | null;
}

export interface CandidateTimetable {
  /** Other complete, validated selections for the same visible week. */
  variants?: CandidateTimetable[];
  /** Total combinations found in this layout, including the representative.
   * At most 64 are materialized, including the representative. */
  variantCount?: number;
  /** Definite clashes in an opt-in fallback, labelled by course and section. */
  conflicts?: TimetableConflict[];
  selections: Selection[];
  score: number;
  metrics: RuleMetric[];
  extras: CandidateExtras;
  /** Section pairs that could overlap depending on the unpublished dates. */
  possibleConflicts?: string[];
  /** Advice for named tutorial/practical combinations outside the recommended pairs. */
  pairingAdvice?: string[];
}

export interface GenerationStats {
  /** Number of section extensions checked after combining interchangeable choices. */
  enumerated: number;
  pruned: number;
  /** Whole valid combinations found, including equivalent section numbers. */
  feasible: number;
  /** False if the budget ran out, even when some results were found. */
  exhaustive: boolean;
}

export interface GenerationResult {
  candidates: CandidateTimetable[];
  stats: GenerationStats;
  /**
   * Courses whose own sections overlap in every official combination. Their
   * timetables still show that overlap, so callers should explain it.
   */
  unavoidableOverlaps?: string[];
  /** Present only when no valid combination exists after an exhaustive search. */
  infeasible?: {
    reason: string;
    conflictingCourses?: string[];
  };
}

export interface TimetableConflict {
  /** The other term, for clashes outside the displayed week. */
  term?: Term;
  day: DayNumber;
  first: string;
  second: string;
  startMillis: number;
  endMillis: number;
}

export interface SelectedSection {
  inputIndex: number;
  courseCode: string;
  sectionCode: Course["sectionCode"];
  teachMethod: TeachMethod;
  section: Section;
}

