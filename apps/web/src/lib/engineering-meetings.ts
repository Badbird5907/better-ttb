import {
  isNonGeographicMeetingBuilding,
  meetingRoomNumber,
  type Course,
  type MeetingBuilding,
  type MeetingTime,
  type Section,
} from "@better-ttb/shared";

/** Engineering and UTM can list one row per room for a single section meeting. */
export function normalizeEngineeringMeetings(course: Course): Course {
  const utm = course.faculty?.code === "ERIN";
  if (!utm && course.faculty?.code !== "APSC") return course;

  const sections = course.sections.map((section) => normalizeSection(section, utm));
  return sections.some((section, index) => section !== course.sections[index])
    ? { ...course, sections }
    : course;
}

function normalizeSection(section: Section, utm: boolean): Section {
  if (section.meetingTimes.length < 2) return section;

  const slots = new Map<string, { firstIndex: number; rooms: Map<string, MeetingBuilding> }>();
  const groups = section.meetingTimes.map((meeting, index) => {
    const building = meeting.building;
    const code = building.buildingCode.trim();
    if (!code || isNonGeographicMeetingBuilding(building)) return;

    const key = slotKey(meeting);
    let slot = slots.get(key);
    if (!slot) {
      slot = { firstIndex: index, rooms: new Map() };
      slots.set(key, slot);
    }
    // UTM sometimes distinguishes simultaneous rooms only by suffix (DV B / DV C).
    const room = meetingRoomNumber(building) || (utm ? building.buildingRoomSuffix.trim() : "");
    slot.rooms.set(JSON.stringify([code, room]), building);
    return slot;
  });

  const meetingTimes = section.meetingTimes.flatMap((meeting, index) => {
    const slot = groups[index];
    if (!slot) return meeting;
    if (index !== slot.firstIndex) return [];
    if (slot.rooms.size === 1) return meeting;
    return { ...meeting, building: combinedLocation([...slot.rooms.values()], utm) };
  });

  return meetingTimes.length === section.meetingTimes.length
    ? section
    : { ...section, meetingTimes };
}

function slotKey({ sessionCode, start, end, repetition, repetitionTime }: MeetingTime): string {
  return JSON.stringify([
    sessionCode,
    start.day,
    start.millisofday,
    end.day,
    end.millisofday,
    repetition,
    repetitionTime,
  ]);
}

function combinedLocation(rooms: MeetingBuilding[], utm: boolean): MeetingBuilding {
  // Keep standalone suffixes hidden on single-room rows as before.
  if (utm) {
    rooms = rooms.map((room) =>
      !meetingRoomNumber(room) && room.buildingRoomSuffix.trim()
        ? { ...room, buildingRoomNumber: room.buildingRoomSuffix.trim(), buildingRoomSuffix: "" }
        : room,
    );
  }
  const first = rooms[0]!;
  const code = first.buildingCode.trim();
  const numbers = rooms.map(meetingRoomNumber);
  const sameBuilding = rooms.every((room) => room.buildingCode.trim() === code);

  // Walk calculations use buildingCode directly. Only provide a definite destination.
  return {
    buildingCode: sameBuilding ? code : "",
    buildingName: sameBuilding ? first.buildingName : null,
    buildingUrl: sameBuilding ? first.buildingUrl : "",
    buildingRoomNumber: sameBuilding ? (utm ? numbers.filter(Boolean) : numbers).join(" / ") : "",
    buildingRoomSuffix: "",
    roomOptions: rooms,
  };
}
