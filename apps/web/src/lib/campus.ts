import {
  isNonGeographicMeetingBuilding,
  type Course,
  type MeetingBuilding,
} from "@better-ttb/shared";

// TTB reuses short codes across campuses. Scope them once at the catalog
// boundary, including on individual refreshes and old IndexedDB snapshots.
export function scopeBuildings(course: Course): Course {
  const campus = course.faculty?.code === "ERIN" ? "UTM" : course.faculty?.code === "SCAR" ? "UTSC" : null;
  if (!campus) return course;

  function scope(building: MeetingBuilding): MeetingBuilding {
    const code = building.buildingCode.trim();
    if (campus === "UTM" && (code === "ZZ" || code === "UTM-ZZ")) {
      const { roomOptions: _rooms, ...rest } = building;
      return {
        ...rest,
        buildingCode: "",
        buildingRoomNumber: "",
        buildingRoomSuffix: "",
        buildingName: null,
        buildingUrl: "",
      };
    }

    const rooms = building.roomOptions?.map(scope);
    const scoped = !code || /^UTM-|^UTSC-/.test(code) || isNonGeographicMeetingBuilding(building)
      ? code
      : campus + "-" + code;
    if (scoped === code && !rooms?.some((room, i) => room !== building.roomOptions![i])) {
      return building;
    }
    return { ...building, buildingCode: scoped, ...(rooms && { roomOptions: rooms }) };
  }

  let changed = false;
  const sections = course.sections.map(section => ({
    ...section,
    meetingTimes: section.meetingTimes.map(meeting => {
      const building = scope(meeting.building);
      if (building === meeting.building) return meeting;
      changed = true;
      return { ...meeting, building };
    }),
  }));
  return changed ? { ...course, sections } : course;
}
