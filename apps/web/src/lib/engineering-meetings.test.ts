import { meetingLocationLabel, type Course, type MeetingTime } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";

import { normalizeEngineeringMeetings } from "./engineering-meetings";
import { buildIcsCalendar } from "./ics";
import { buildDayItinerary } from "./itinerary";
import { buildTermBlocks, type SelectedTimetableSection } from "./timetable";

const baseSection = csc108Course.sections[0]!;
const wb: MeetingTime = {
  ...baseSection.meetingTimes[0]!,
  building: {
    buildingCode: "WB",
    buildingRoomNumber: "101",
    buildingRoomSuffix: "A",
    buildingName: "Wallberg",
    buildingUrl: "/WB",
  },
};
const mb: MeetingTime = {
  ...wb,
  building: {
    buildingCode: "MB",
    buildingRoomNumber: "202",
    buildingRoomSuffix: "",
    buildingName: "Mining",
    buildingUrl: "/MB",
  },
};
const buildings = {
  WB: { name: "Wallberg", lat: 43.66, lng: -79.4 },
  MB: { name: "Mining", lat: 43.66, lng: -79.39 },
};

function engineeringCourse(...meetingTimes: MeetingTime[]): Course {
  return {
    ...csc108Course,
    code: "AER210H1",
    faculty: { code: "APSC", name: "Applied Science and Engineering" },
    sections: [
      { ...baseSection, name: "PRA0102", teachMethod: "PRA", sectionNumber: "0102", meetingTimes },
    ],
  };
}

function selected(course: Course): SelectedTimetableSection {
  return {
    key: "AER210H1:F:PRA:PRA0102",
    courseKey: "AER210H1:F",
    course,
    section: course.sections[0]!,
    teachMethod: "PRA",
    pinned: { courseCode: course.code, sectionCode: "F", chosen: { PRA: "PRA0102" } },
  };
}

describe("normalizeEngineeringMeetings", () => {
  it("shows one AER210H1 practical and exports one event without choosing WB or MB", () => {
    const original = engineeringCourse(wb, mb, wb);
    const course = normalizeEngineeringMeetings(original);
    const selection = selected(course);
    const { section } = selection;
    expect(section.meetingTimes).toHaveLength(1);
    const { building } = section.meetingTimes[0]!;
    expect(building.roomOptions).toEqual([wb.building, mb.building]);
    expect(meetingLocationLabel(building, section)).toBe("WB101A / MB202");
    expect(buildTermBlocks([selection], "fall").blocks).toMatchObject([
      { room: "WB 101A / MB 202", buildingCode: "" },
    ]);
    expect(buildDayItinerary([selection], buildings, "fall", 1).markers).toEqual([]);
    const calendar = buildIcsCalendar({ calendarName: "Fall", selectedSections: [selection] });
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(calendar).toContain("LOCATION:WB 101A / MB 202\r\n");
    expect(original.sections[0]!.meetingTimes).toEqual([wb, mb, wb]);
    expect(normalizeEngineeringMeetings(course)).toBe(course);
  });

  it("keeps a definite walking stop for rooms in the same building", () => {
    const wbB = { ...wb, building: { ...wb.building, buildingRoomSuffix: "B" } };
    const course = normalizeEngineeringMeetings(engineeringCourse(wb, wbB));
    const selection = selected(course);
    expect(buildDayItinerary([selection], buildings, "fall", 1).markers).toMatchObject([
      { buildingCode: "WB", stops: [{ room: "WB 101A / 101B" }] },
    ]);
    expect(buildTermBlocks([selection], "fall").blocks).toMatchObject([
      { room: "WB 101A / WB 101B", buildingCode: "WB" },
    ]);
  });

  it("keeps different slots in source order and never merges across sections", () => {
    const later = { ...wb, end: { ...wb.end, millisofday: wb.end.millisofday + 60_000 } };
    const course = engineeringCourse(wb, later, mb);
    const other = { ...baseSection, meetingTimes: [mb] };
    course.sections.push(other);
    const sections = normalizeEngineeringMeetings(course).sections;
    expect(sections[0]!.meetingTimes).toHaveLength(2);
    expect(sections[0]!.meetingTimes[1]).toBe(later);
    expect(sections[1]).toBe(other);
  });

  it("requires the entire slot to match, including both repetition fields", () => {
    const course = engineeringCourse(
      wb,
      { ...mb, sessionCode: "20271" },
      { ...mb, start: { ...mb.start, day: 2 } },
      { ...mb, end: { ...mb.end, day: 2 } },
      { ...mb, start: { ...mb.start, millisofday: mb.start.millisofday + 1 } },
      { ...mb, end: { ...mb.end, millisofday: mb.end.millisofday + 1 } },
      { ...mb, repetition: "BIWEEKLY" },
      { ...mb, repetitionTime: "FIRST_AND_THIRD_WEEK" },
      { ...mb, repetitionTime: "SECOND_AND_FOURTH_WEEK" },
    );
    expect(normalizeEngineeringMeetings(course)).toBe(course);
  });

  it("deduplicates the same room while leaving other faculties and online or unknown rows alone", () => {
    const arts = { ...engineeringCourse(wb, mb), faculty: csc108Course.faculty };
    expect(normalizeEngineeringMeetings(arts)).toBe(arts);
    const course = engineeringCourse(
      wb,
      { ...wb, building: { ...wb.building, buildingUrl: "" } },
      { ...mb, building: { ...mb.building, buildingCode: "ON", buildingRoomNumber: "LINE" } },
      { ...mb, building: { ...mb.building, buildingCode: "", buildingRoomNumber: "" } },
    );
    const meetings = normalizeEngineeringMeetings(course).sections[0]!.meetingTimes;
    expect(meetings).toHaveLength(3);
    expect(meetings[0]).toBe(wb);
    expect(meetings[0]!.building.roomOptions).toBeUndefined();
  });
});
