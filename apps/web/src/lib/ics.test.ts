import { describe, expect, it } from "vitest";
import type { Course, MeetingTime, Section } from "@better-ttb/shared";

import { buildIcsCalendar, escapeIcsText, foldIcsLine } from "./ics";
import type { SelectedTimetableSection } from "./timetable";

describe("ics generation", () => {
  it("uses CRLF, folds long lines, and escapes text", () => {
    const selected = selectedSection({
      courseName:
        "A very long course name, with commas; semicolons; backslashes \\ and a newline\nthat forces folding in the exported description",
    });
    const ics = buildIcsCalendar({
      calendarName: "Fall, Plan; One",
      selectedSections: [selected],
      now: new Date("2026-07-11T12:00:00Z"),
    });

    expect(ics).toContain("\r\n");
    expect(ics).toContain("X-WR-CALNAME:Fall\\, Plan\\; One");
    expect(ics).toContain("BEGIN:VTIMEZONE");
    expect(ics.replaceAll("\r\n ", "")).toContain("Section code: F");
    expect(ics).toContain("DTSTART;TZID=America/Toronto:20260908T090000");
    expect(ics).toContain("DESCRIPTION:A very long course name\\, with commas\\; semicolons\\;");
    expect(ics.split("\r\n").filter(Boolean).every((line) => line.length <= 75)).toBe(true);
  });

  it("exports alternating week meetings with interval 2 and adjusted second-week start", () => {
    const selected = selectedSection({
      meeting: makeMeeting("SECOND_AND_FOURTH_WEEK"),
    });
    const ics = buildIcsCalendar({
      calendarName: "Winter",
      selectedSections: [selected],
      now: new Date("2026-07-11T12:00:00Z"),
    });

    expect(ics).toContain("DTSTART;TZID=America/Toronto:20260915T090000");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261208T235959Z");
  });

  it("omits undated manual slots without losing weekly meetings or fabricating a first date", () => {
    const selected = selectedSection({ meeting: makeMeeting("MANUAL") });
    selected.course.code = "CME270H1";
    selected.section.name = "PRA0101";
    const exportPlan = () => buildIcsCalendar({ calendarName: "Fall", selectedSections: [selected] });
    const manual = exportPlan().replaceAll("\r\n ", "");
    expect(manual).not.toContain("BEGIN:VEVENT");
    expect(manual).not.toContain("FREQ=WEEKLY");
    expect(manual).toContain("X-WR-CALDESC:Manual dates unavailable");
    expect(manual).toContain("CME270H1 PRA0101 (fall)");
    selected.section.meetingTimes.push(makeMeeting("ONCE_A_WEEK"));
    expect(exportPlan().match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it.each(["ERIN", "SCAR"])("moves %s holiday classes without adding regular classes on make-up days", faculty => {
    const selected = selectedSection();
    selected.course.faculty = { code: faculty, name: "" };
    selected.course.sectionCode = "Y";
    const time = (sessionCode: string, day: 1 | 2 | 5, hour: number): MeetingTime => ({
      ...makeMeeting("ONCE_A_WEEK"), sessionCode,
      start: { day, millisofday: hour * 3_600_000 },
      end: { day, millisofday: (hour + 1) * 3_600_000 },
    });
    selected.section.meetingTimes = [
      time("20269", 1, 19), time("20269", 2, 10), time("20271", 5, 13), time("20271", 1, 11),
    ];
    const output = buildIcsCalendar({ calendarName: "Year", selectedSections: [selected] });
    const dates = (key: string) => output.split("\r\n")
      .filter(line => line.startsWith(`${key};TZID=America/Toronto:`)).map(line => line.split(":")[1]);
    expect(dates("RDATE")).toEqual(["20261208T190000", "20270412T130000"]);
    expect(dates("EXDATE").sort()).toEqual([
      "20261012T190000", "20261026T190000", "20261027T100000", "20261208T100000",
      "20270215T110000", "20270219T130000", "20270326T130000",
    ]);
  });

  it("does not move a class that starts after the holiday or a first-only lab", () => {
    const selected = selectedSection();
    selected.course.faculty = { code: "SCAR", name: "" };
    const meeting = selected.section.meetingTimes[0]!;
    meeting.start.day = meeting.end.day = 1;
    selected.section.meetingTimes.push({
      ...meeting,
      alternateWeeks: { start: "2026-09-14", weeks: null, campus: "UTSC" },
    });
    meeting.weeklyStart = "2026-11-02";
    const ics = buildIcsCalendar({ calendarName: "Fall", selectedSections: [selected] });
    expect(ics).not.toMatch(/(?:EXDATE|RDATE);/);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });

  it("exports only the confirmed winter time of a TBA full-year section", () => {
    const selected = selectedSection();
    selected.course.sectionCode = "Y";
    selected.section.tbaInd = "Y";
    selected.section.meetingTimes = [{
      ...makeMeeting("ONCE_A_WEEK"),
      sessionCode: "20271",
      start: { day: 5, millisofday: 15 * 3_600_000 },
      end: { day: 5, millisofday: 17 * 3_600_000 },
    }];
    const ics = buildIcsCalendar({ calendarName: "Year", selectedSections: [selected] });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("DTSTART;TZID=America/Toronto:20270115T150000");
    expect(ics).toContain("DTEND;TZID=America/Toronto:20270115T170000");
  });

  it("omits cancelled sections and explains the omission even if times were removed", () => {
    const selected = selectedSection();
    selected.section.cancelInd = "Y";
    const exportPlan = () => buildIcsCalendar({ calendarName: "Fall", selectedSections: [selected] });
    expect(exportPlan()).not.toContain("BEGIN:VEVENT");
    selected.section.meetingTimes = [];
    expect(exportPlan()).toContain("Omitted cancelled sections");
  });

  it("exposes compliant line folding and text escaping helpers", () => {
    expect(foldIcsLine(`SUMMARY:${"A".repeat(90)}`)).toContain("\r\n ");
    expect(escapeIcsText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });
});

function selectedSection({
  courseName = "Computer Programming",
  meeting = makeMeeting("ONCE_A_WEEK"),
}: {
  courseName?: string;
  meeting?: MeetingTime;
} = {}): SelectedTimetableSection {
  const section = makeSection([meeting]);
  const course = makeCourse(courseName, section);

  return {
    key: "CSC108H1:F:LEC:LEC0101",
    courseKey: "CSC108H1:F",
    course,
    pinned: {
      courseCode: "CSC108H1",
      sectionCode: "F",
      chosen: { LEC: "LEC0101" },
    },
    teachMethod: "LEC",
    section,
  };
}

function makeCourse(name: string, section: Section): Course {
  return {
    id: "CSC108H1-F",
    code: "CSC108H1",
    sectionCode: "F",
    name,
    campus: "UTSG",
    sessions: ["20269"],
    faculty: { code: "ARTSC", name: "Arts and Science" },
    department: { code: "CSC", name: "Computer Science" },
    maxCredit: 0.5,
    minCredit: 0.5,
    breadths: [],
    notes: [],
    cmCourseInfo: {
      description: null,
      prerequisitesText: null,
      corequisitesText: null,
      exclusionsText: null,
      recommendedPreparation: null,
      levelOfInstruction: "100",
      breadthRequirements: [],
      distributionRequirements: [],
      division: "ARTSC",
    },
    sections: [section],
    primaryTeachMethod: "LEC",
    fullyOnline: false,
    primaryWaitlistable: false,
    primaryFull: false,
    cancelInd: "N",
  };
}

function makeSection(meetings: MeetingTime[]): Section {
  return {
    name: "LEC0101",
    type: "LEC",
    teachMethod: "LEC",
    sectionNumber: "0101",
    meetingTimes: meetings,
    instructors: [],
    currentEnrolment: 10,
    maxEnrolment: 100,
    currentWaitlist: 0,
    waitlistInd: "N",
    cancelInd: "N",
    enrolmentInd: "Y",
    tbaInd: "N",
    openLimitInd: "N",
    deliveryModes: [{ session: "20269", mode: "INPER" }],
    subTitle: "",
    notes: [],
    enrolmentControls: [],
    linkedMeetingSections: null,
  };
}

function makeMeeting(repetitionTime: MeetingTime["repetitionTime"]): MeetingTime {
  return {
    start: { day: 2, millisofday: 9 * 60 * 60 * 1000 },
    end: { day: 2, millisofday: 10 * 60 * 60 * 1000 },
    building: {
      buildingCode: "BA",
      buildingRoomNumber: "1170",
      buildingRoomSuffix: "",
      buildingUrl: "",
      buildingName: "Bahen Centre",
    },
    sessionCode: "20269",
    repetition: "",
    repetitionTime,
  };
}
