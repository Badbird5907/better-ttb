import type { MeetingBuilding, Section } from "./ttb-api";

export const ONLINE_LOCATION_LABEL = "Online";
export const UNKNOWN_LOCATION_LABEL = "TBA";

type MeetingBuildingLocation = Pick<
  MeetingBuilding,
  "buildingCode" | "buildingRoomNumber" | "buildingRoomSuffix" | "roomOptions"
> &
  Partial<Pick<MeetingBuilding, "buildingUrl">>;

/**
 * Whether a TTB building/room tuple represents a non-geographic meeting.
 *
 * TTB encodes an online location as building code `ON` plus room number `LINE`,
 * but often publishes every room number blank, leaving a bare `ON`. A room or a
 * campus map link still marks a real building, should one ever use that code.
 */
export function isNonGeographicMeetingBuilding(building: MeetingBuildingLocation): boolean {
  const location = `${building.buildingCode}${building.buildingRoomNumber}${building.buildingRoomSuffix}`
    .replace(/[^a-z0-9]/gi, "")
    .toUpperCase();

  return location === "ONLINE" || (location === "ON" && !building.buildingUrl);
}

/**
 * A meeting's room, such as "301" or "101A". TTB can publish the suffix alone,
 * which names no room and would read as part of the building code ("WEC").
 */
export function meetingRoomNumber(
  building: Pick<MeetingBuilding, "buildingRoomNumber" | "buildingRoomSuffix">,
): string {
  const number = building.buildingRoomNumber.trim();
  return number ? `${number}${building.buildingRoomSuffix}`.trim() : "";
}

/**
 * Whether every session of `section` is delivered remotely.
 *
 * TTB leaves the building tuple blank on most online sections instead of
 * filling in its `ON`/`LINE` placeholder, so an empty room only means "not
 * scheduled yet" when the section is actually meant to meet somewhere. A
 * hybrid section keeps its physical sessions and is therefore not online-only.
 */
export function isOnlineOnlySection(
  section: Pick<Section, "deliveryModes">,
): boolean {
  return (
    section.deliveryModes.length > 0 &&
    section.deliveryModes.every(
      (deliveryMode) =>
        deliveryMode.mode === "SYNC" || deliveryMode.mode === "ASYNC",
    )
  );
}

/**
 * The place a meeting happens, as shown to a student: a building/room label
 * when TTB assigned one, "Online" when the section only ever meets remotely,
 * and "TBA" when a room is genuinely still outstanding.
 *
 * `separator` sits between the building code and the room number so callers can
 * keep their existing spacing ("BY301" vs "BY 301").
 */
export function meetingLocationLabel(
  building: MeetingBuildingLocation,
  section: Pick<Section, "deliveryModes">,
  separator = "",
): string {
  if (building.roomOptions?.length) {
    return building.roomOptions
      .map((room) => meetingLocationLabel(room, section, separator))
      .join(" / ");
  }

  if (isNonGeographicMeetingBuilding(building)) {
    return ONLINE_LOCATION_LABEL;
  }

  const code = building.buildingCode.trim();
  if (code === "UTM-SH") return "Sheridan College";
  if (code === "UTSC-ZO") return "Toronto Zoo";
  const room = meetingRoomNumber(building);

  if (code || room) {
    return `${code}${code && room ? separator : ""}${room}`;
  }

  return isOnlineOnlySection(section)
    ? ONLINE_LOCATION_LABEL
    : UNKNOWN_LOCATION_LABEL;
}

// St. George retains its historical keys so its door and routing tables stay valid.
export function buildingCampus(code: string) {
  // Keep the scoped keys for cached schedules, but these sites require transit.
  if (code === "UTM-SH") return "Sheridan";
  if (code === "UTSC-ZO") return "Toronto Zoo";
  return code.startsWith("UTM-") ? "UTM" : code.startsWith("UTSC-") ? "UTSC" : "UTSG";
}

export function crossesCampuses(from: string, to: string) {
  return Boolean(from && to && buildingCampus(from) !== buildingCampus(to));
}
