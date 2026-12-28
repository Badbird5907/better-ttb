import {
  isNonGeographicMeetingBuilding,
  type Course,
  type MeetingBuilding,
  type MeetingTime,
  type Section,
} from "@better-ttb/shared";

/** Engineering can list one row per room for a single section meeting. */
export function normalizeEngineeringMeetings(course: Course): Course {
  if (course.faculty?.code !== "APSC") return course;

  const sections = course.sections.map(normalizeSection);
  return sections.some((section, index) => section !== course.sections[index])
    ? { ...course, sections }
    : course;
}

function normalizeSection(section: Section): Section {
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
    slot.rooms.set(JSON.stringify([code, roomNumber(building)]), building);
    return slot;
  });

  const meetingTimes = section.meetingTimes.flatMap((meeting, index) => {
    const slot = groups[index];
    if (!slot) return meeting;
    if (index !== slot.firstIndex) return [];
    if (slot.rooms.size === 1) return meeting;
    return { ...meeting, building: combinedLocation([...slot.rooms.values()]) };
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

function roomNumber(building: MeetingBuilding): string {
  return `${building.buildingRoomNumber}${building.buildingRoomSuffix}`.trim();
}

function combinedLocation(rooms: MeetingBuilding[]): MeetingBuilding {
  const first = rooms[0]!;
  const code = first.buildingCode.trim();
  const sameBuilding = rooms.every((room) => room.buildingCode.trim() === code);

  // Walk calculations use buildingCode directly. Only provide a definite destination.
  return {
    buildingCode: sameBuilding ? code : "",
    buildingName: sameBuilding ? first.buildingName : null,
    buildingUrl: sameBuilding ? first.buildingUrl : "",
    buildingRoomNumber: sameBuilding ? rooms.map(roomNumber).join(" / ") : "",
    buildingRoomSuffix: "",
    roomOptions: rooms,
  };
}
