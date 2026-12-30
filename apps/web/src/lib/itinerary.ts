import { walkMinutes, type Coordinates } from "@better-ttb/generator";
import type { DayNumber, MeetingTime } from "@better-ttb/shared";
import {
  crossesCampuses,
  isNonGeographicMeetingBuilding,
  meetingRoomNumber,
  meetingLocationLabel,
  visitWalks,
  UOFT_TRANSFER_GRACE_MINUTES,
} from "@better-ttb/shared";

import { formatMinutes } from "@/lib/candidate-metrics";
import { lookupWalkSeconds } from "@/lib/walk-matrix";

import {
  activeMeetingsForTerm,
  colorForCourse,
  courseAppliesToTerm,
  type SelectedTimetableSection,
  type Term,
} from "@/lib/timetable";

/** How a transfer's timing compares against the walk it requires. */
export type TransferSeverity = "ok" | "warn" | "tight";

export interface BuildingLookup {
  /** Full building name, e.g. "Bahen Centre". */
  name: string;
  lat: number;
  lng: number;
}

/** Coordinates keyed by building code, plus display names. */
export type BuildingIndex = Record<string, BuildingLookup>;

/** A single in-person class meeting on the selected day, in chronological order. */
export interface ItineraryStop {
  key: string;
  courseCode: string;
  sectionName: string;
  teachMethod: string;
  color: string;
  buildingCode: string;
  buildingName: string | null;
  room: string;
  alternateWeeks?: MeetingTime["alternateWeeks"];
  startMillis: number;
  endMillis: number;
  coordinates: Coordinates;
}

/**
 * A marker on the map. Consecutive stops in the same building collapse into a
 * single marker carrying every stop that occurs there.
 */
export interface ItineraryMarker {
  /** 1-based chronological index used for the numbered pin label. */
  index: number;
  buildingCode: string;
  buildingName: string | null;
  coordinates: Coordinates;
  stops: ItineraryStop[];
}

/** A walk between two consecutive class buildings. */
export interface ItineraryTransfer {
  from: ItineraryStop;
  to: ItineraryStop;
  /** Free minutes between the listed end of `from` and listed start of `to`. */
  gapMin: number;
  /**
   * Effective walking window: `gapMin + UOFT_TRANSFER_GRACE_MINUTES`, since UofT
   * classes start 10 minutes after their listed time. Severity is judged against
   * this, not the raw listed gap.
   */
  graceGapMin: number;
  /** Estimated walking minutes (walk matrix preferred, haversine fallback). */
  walkMin: number | null;
  severity: TransferSeverity;
}

export function formatTransfer({ gapMin, graceGapMin, walkMin, severity }: ItineraryTransfer): string {
  if (gapMin < 0) {
    return walkMin === null
      ? "These classes overlap on different campuses"
      : "These classes overlap";
  }

  // Back-to-back listed times still leave the 10-min UofT grace window.
  const pause = Math.round(gapMin) === 0
    ? `${formatMinutes(graceGapMin)} break (UofT time)`
    : `${formatMinutes(gapMin)} break`;
  if (walkMin === null) return `Campus change, ${pause} · check transit`;
  const suffix = severity === "tight" ? " · won't make it" : severity === "warn" ? " · tight" : "";
  return `${Math.round(walkMin)} min walk, ${pause}${suffix}`;
}

/** "3 stops · up to 12 min on foot · campus change". The minutes never include campus travel. */
export function describeDay({ markers, transfers, totalWalkMinutes }: DayItinerary): string {
  const alternates = markers.some((marker) => marker.stops.some((stop) => stop.alternateWeeks));
  return [
    `${markers.length} ${markers.length === 1 ? "stop" : "stops"}`,
    transfers.some((transfer) => transfer.walkMin !== null) &&
      `${alternates ? "up to " : ""}${Math.round(totalWalkMinutes)} min on foot`,
    transfers.some((transfer) => transfer.walkMin === null) && "campus change",
  ].filter(Boolean).join(" · ");
}

/** A meeting whose building code is not present in the buildings dataset. */
export interface UnknownLocation {
  buildingCode: string;
  courseCode: string;
  sectionName: string;
}

export interface DayItinerary {
  term: Term;
  day: DayNumber;
  markers: ItineraryMarker[];
  transfers: ItineraryTransfer[];
  unknownLocations: UnknownLocation[];
  /** Longest walk total for any one week of this day. */
  totalWalkMinutes: number;
}

const MILLIS_PER_MINUTE = 60_000;
/** A transfer is "tight" when the required walk exceeds the available gap. */
const WARN_RATIO = 0.75;

/**
 * Builds the ordered, fully-resolved itinerary for a single term + weekday from
 * the plan's chosen sections. Pure and leaflet-free so it can be unit tested and
 * reused by the map component.
 */
export function buildDayItinerary(
  selectedSections: readonly SelectedTimetableSection[],
  buildings: BuildingIndex,
  term: Term,
  day: DayNumber,
): DayItinerary {
  const stops: ItineraryStop[] = [];
  const unknownLocations: UnknownLocation[] = [];

  selectedSections.forEach((selected) => {
    if (!courseAppliesToTerm(selected.course.sectionCode, term)) {
      return;
    }

    activeMeetingsForTerm(selected.section, term).forEach((meeting, index) => {
      if (meeting.start.day !== day) {
        return;
      }

      const buildingCode = meeting.building.buildingCode.trim();

      if (!buildingCode || isNonGeographicMeetingBuilding(meeting.building)) {
        // Fully online / no assigned room: nothing to place on the map.
        return;
      }

      const lookup = buildings[buildingCode];

      if (!lookup) {
        unknownLocations.push({
          buildingCode,
          courseCode: selected.course.code,
          sectionName: selected.section.name,
        });
        return;
      }

      stops.push({
        key: `${selected.key}:${index}`,
        courseCode: selected.course.code,
        sectionName: selected.section.name,
        teachMethod: selected.teachMethod,
        color: colorForCourse(selected.course.code),
        buildingCode,
        buildingName: lookup.name,
        room: meeting.building.roomOptions && buildingCode.startsWith("UTM-")
          ? meetingLocationLabel(meeting.building, selected.section, " ")
          : formatRoom(meeting),
        ...(meeting.alternateWeeks && { alternateWeeks: meeting.alternateWeeks }),
        startMillis: meeting.start.millisofday,
        endMillis: meeting.end.millisofday,
        coordinates: { lat: lookup.lat, lng: lookup.lng },
      });
    });
  });

  stops.sort(
    (left, right) =>
      left.startMillis - right.startMillis ||
      left.endMillis - right.endMillis ||
      left.key.localeCompare(right.key),
  );

  const markers = buildMarkers(stops);
  const { transfers, totalWalkMinutes } = buildTransfers(stops);

  return {
    term,
    day,
    markers,
    transfers,
    unknownLocations: dedupeUnknown(unknownLocations),
    totalWalkMinutes,
  };
}

/** Collapses runs of consecutive same-building stops into single numbered markers. */
function buildMarkers(stops: readonly ItineraryStop[]): ItineraryMarker[] {
  const markers: ItineraryMarker[] = [];

  stops.forEach((stop) => {
    const previous = markers[markers.length - 1];

    if (previous && previous.buildingCode === stop.buildingCode) {
      previous.stops.push(stop);
      return;
    }

    markers.push({
      index: markers.length + 1,
      buildingCode: stop.buildingCode,
      buildingName: stop.buildingName,
      coordinates: stop.coordinates,
      stops: [stop],
    });
  });

  return markers;
}

/** Transfer order can branch or skip pins when stops alternate weeks. */
export function transferMarkerIndices(markers: readonly ItineraryMarker[], transfer: ItineraryTransfer) {
  const indexOf = (stop: ItineraryStop) =>
    markers.findIndex((marker) => marker.stops.some((item) => item.key === stop.key));
  return { fromMarkerIdx: indexOf(transfer.from), toMarkerIdx: indexOf(transfer.to) };
}

/** Computes walks between consecutive stops in different buildings. */
function buildTransfers(stops: readonly ItineraryStop[]) {
  const transfers: ItineraryTransfer[] = [];
  const minutes = visitWalks(stops, (stop) => stop.alternateWeeks, (from, to) => {
    if (from.buildingCode === to.buildingCode) return 0;

    const gapMin = roundMinutes((to.startMillis - from.endMillis) / MILLIS_PER_MINUTE);
    const graceGapMin = roundMinutes(gapMin + UOFT_TRANSFER_GRACE_MINUTES);
    const walkMin = crossesCampuses(from.buildingCode, to.buildingCode)
      ? null : roundMinutes(transferWalkMinutes(from, to));

    transfers.push({
      from,
      to,
      gapMin,
      graceGapMin,
      walkMin,
      // Severity uses the graced window: classes start 10 min after listed time.
      severity: walkMin === null ? "warn" : classifyTransfer(graceGapMin, walkMin),
    });
    return walkMin ?? 0;
  }, (stop) => stop.endMillis);

  return { transfers, totalWalkMinutes: roundMinutes(minutes) };
}

/**
 * Walking minutes between two stops: real walk-matrix duration when the building
 * pair is known, otherwise the haversine estimate. Keeps map labels consistent
 * with the generator, which prefers the same matrix.
 */
function transferWalkMinutes(from: ItineraryStop, to: ItineraryStop): number {
  const seconds = lookupWalkSeconds(from.buildingCode, to.buildingCode);

  if (seconds !== null) {
    return seconds / 60;
  }

  return walkMinutes(from.coordinates, to.coordinates);
}

/**
 * Classifies a transfer:
 * - `tight` when the walk cannot be completed within the gap (walk > gap),
 * - `warn` when the walk eats into most of the gap (walk > gap * 0.75),
 * - `ok` otherwise.
 */
export function classifyTransfer(gapMin: number, walkMin: number): TransferSeverity {
  if (walkMin > gapMin) {
    return "tight";
  }

  if (walkMin > gapMin * WARN_RATIO) {
    return "warn";
  }

  return "ok";
}

/** The first day of the term with a tight transfer, or null when there is none. */
export function findTightTransferDay(
  selectedSections: readonly SelectedTimetableSection[],
  buildings: BuildingIndex,
  term: Term,
): DayNumber | null {
  return (
    ALL_DAYS.find((day) =>
      buildDayItinerary(selectedSections, buildings, term, day).transfers.some(
        (transfer) => transfer.severity === "tight",
      ),
    ) ?? null
  );
}

/** Include days when an in-person building hasn't been mapped yet. */
export function daysWithClasses(
  selectedSections: readonly SelectedTimetableSection[],
  buildings: BuildingIndex,
  term: Term,
): DayNumber[] {
  return ALL_DAYS.filter(day => {
    const { markers, unknownLocations } = buildDayItinerary(selectedSections, buildings, term, day);
    return markers.length > 0 || unknownLocations.length > 0;
  });
}

export const ALL_DAYS: readonly DayNumber[] = [1, 2, 3, 4, 5, 6, 7];

function dedupeUnknown(unknown: readonly UnknownLocation[]): UnknownLocation[] {
  const seen = new Set<string>();
  const result: UnknownLocation[] = [];

  unknown.forEach((entry) => {
    const key = `${entry.buildingCode}:${entry.courseCode}:${entry.sectionName}`;

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    result.push(entry);
  });

  return result;
}

function formatRoom(meeting: MeetingTime): string {
  const code = meeting.building.buildingCode;
  const room = meetingRoomNumber(meeting.building);

  if (!code && !room) {
    return "TBA";
  }

  return `${code}${room ? ` ${room}` : ""}`.trim();
}

function roundMinutes(minutes: number): number {
  return Number(minutes.toFixed(1));
}
