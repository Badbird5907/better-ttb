import { generate, meetingsConflict } from "@better-ttb/generator";
import {
  FALL_2026,
  WINTER_2027,
  type Course,
  type DayNumber,
  type DeliveryMode,
  type MeetingBuilding,
  type MeetingTime,
  type RepetitionTime,
  type Section,
} from "@better-ttb/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CourseDetailBody } from "@/components/course/course-detail-sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { demoCatalog } from "@/lib/demo/catalog";
import { buildIcsCalendar } from "@/lib/ics";
import { buildDayItinerary } from "@/lib/itinerary";
import { applyAlternateWeekNotes } from "@/lib/meeting-notes";
import { createCourseSearch, DEFAULT_SEARCH_FILTERS, searchCourses } from "@/lib/search";
import {
  buildTermBlocks,
  meetingRecurrenceLabel,
  type SelectedTimetableSection,
} from "@/lib/timetable";

const [baseCourse] = demoCatalog([FALL_2026]).courses as [Course];
const [baseSection] = baseCourse.sections as [Section];

const NOWHERE: MeetingBuilding = {
  buildingCode: "",
  buildingRoomNumber: "",
  buildingRoomSuffix: "",
  buildingUrl: "",
  buildingName: null,
};

function meeting(
  day: DayNumber,
  from: number,
  to: number,
  sessionCode: string,
  overrides: { repetitionTime?: RepetitionTime; building?: Partial<MeetingBuilding> } = {},
): MeetingTime {
  return {
    start: { day, millisofday: from * 3_600_000 },
    end: { day, millisofday: to * 3_600_000 },
    building: { ...NOWHERE, ...overrides.building },
    sessionCode,
    repetition: "WEEKLY",
    repetitionTime: overrides.repetitionTime ?? "ONCE_A_WEEK",
  };
}

function section(name: string, meetingTimes: MeetingTime[], mode: DeliveryMode = "INPER"): Section {
  return {
    ...baseSection,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    meetingTimes,
    deliveryModes: [{ session: meetingTimes[0]?.sessionCode ?? FALL_2026, mode }],
  };
}

function course(
  code: string,
  sectionCode: "F" | "S",
  sections: Section[],
  note = "",
  faculty = "ARTSC",
): Course {
  return {
    ...baseCourse,
    id: `${code}-${sectionCode}`,
    code,
    name: code,
    sectionCode,
    faculty: { code: faculty, name: faculty },
    sections,
    notes: note ? [{ name: "Course Note", type: "COURSE", content: note }] : [],
  };
}

function selected(source: Course, name: string): SelectedTimetableSection {
  const found = source.sections.find((candidate) => candidate.name === name)!;
  return {
    key: `${source.code}:${name}`,
    courseKey: `${source.code}:${source.sectionCode}`,
    course: source,
    pinned: { courseCode: source.code, sectionCode: source.sectionCode, chosen: {} },
    teachMethod: found.teachMethod,
    section: found,
  };
}

function exported(...selections: SelectedTimetableSection[]): string {
  return buildIcsCalendar({ calendarName: "Plan", selectedSections: selections }).replaceAll(
    "\r\n ",
    "",
  );
}

function lines(ics: string, prefix: string): string[] {
  return ics.split("\r\n").filter((line) => line.startsWith(prefix));
}

const only = (source: Course, name: string) =>
  source.sections.find((candidate) => candidate.name === name)!.meetingTimes[0]!;

const BIO130 = applyAlternateWeekNotes(
  course(
    "BIO130H1",
    "S",
    [
      section("LEC0101", [meeting(1, 10, 11, WINTER_2027)]),
      section("PRA0301", [meeting(2, 13, 16, WINTER_2027)]),
      section("PRA0302", [meeting(2, 13, 16, WINTER_2027)]),
      section("PRA2000", [meeting(4, 13, 16, WINTER_2027)]),
    ],
    `<p>Laboratory sections (PRA) meet in-person on alternate weeks. There is no Lab or class during
     the Reading Week Feb 15 - Feb 19, please see Quercus course page for details.</p>
     <ul><li>PRA meeting section numbers ending in 1 (PRAxx01) will take place in the weeks of January
     18th, February 1st, February 22nd, March 8th and March 22nd.</li><li>PRA meeting section numbers
     ending in 2 (PRAxx02) will take place the weeks of January 25th, February 8th, March 1st and March
     15th and March 29th.</li></ul><p>If you plan to take CHM136H1S and any other course with labs on
     the same day in alternating weeks, please check the dates of all labs.</p>`,
  ),
);

const CHM136 = applyAlternateWeekNotes(
  course(
    "CHM136H1",
    "S",
    [
      section("LEC0101", [meeting(1, 9, 10, WINTER_2027)]),
      section("PRA0201", [meeting(2, 14, 17, WINTER_2027)]),
      section("PRA0501", [meeting(5, 14, 17, WINTER_2027)]),
      section("PRA0202", [meeting(2, 14, 17, WINTER_2027)]),
      section("TUT0101", [meeting(2, 17, 18, WINTER_2027)]),
    ],
    `<p>Enrolment for Practical (PRA) sections that end in 1 must be completed by Friday January 15th,
     and that for PRA sections that end in 2 must be completed by Friday January 22nd.</p>
     <p>Alternating laboratories:&nbsp;</p><p>• PRA section numbers that end in 1 will be taking place
     on the weeks of: January 18th, February 1st, February 22nd, March 8th, and March 22nd.&nbsp;</p>
     <p>• PRA section numbers that end in 2 will be taking place on the weeks of: January 25nd, February
     8th, March 1st, and March 15th and March 29th. *Please note that the session scheduled for Good
     Friday (Friday March 26, 2027) will be performed on the make-up class (Monday April 12, 2027).</p>
     <p>Laboratory sections (PRA) meet in-person on alternate weeks.&nbsp;</p>`,
  ),
);

const BIO120 = applyAlternateWeekNotes(
  course(
    "BIO120H1",
    "F",
    [
      section("PRA0201", [meeting(2, 13.5, 16.5, FALL_2026)]),
      section("PRA0202", [meeting(2, 13.5, 16.5, FALL_2026)]),
    ],
    `<p>Optional weekly tutorials are offered M4 p.m.to allow students the opportunity to ask their
     professors questions. Practical sections (labs) meet in alternate weeks: practical meeting section
     numbers that end with 1 start the week of September 14; practical meeting section numbers that end
     with 2 start the week of September 21. For your BIO120H1F laboratory, if you plan to take a CHM135F
     laboratory on the same day in alternating weeks, select P sections IN BOTH COURSES that end in the
     SAME digit e.g.: P0201 in BIO120H1F and P0201 in CHM135H1.</p>`,
  ),
);

const CHM135 = applyAlternateWeekNotes(
  course(
    "CHM135H1",
    "F",
    [
      section("PRA0201", [meeting(2, 14, 17, FALL_2026)]),
      section("PRA0202", [meeting(2, 14, 17, FALL_2026)]),
    ],
    `<p><i>PRA section numbers that end in 1</i>&nbsp;will take place in the weeks of: September 21st,
     October 5th, October 19th, November 9th&nbsp;and November 23rd.&nbsp;</p><p><i>PRA section numbers
     that end in 2</i>&nbsp;will take place in the weeks of: September 28th, October 12th, November 2nd,
     November 16th&nbsp;and November 30th.&nbsp;</p>`,
  ),
);

const PDC320 = applyAlternateWeekNotes(
  course(
    "PDC320H1",
    "F",
    [
      section("LEC0101", [meeting(2, 15, 16, FALL_2026)]),
      section("LEC5101", [meeting(1, 17, 18, FALL_2026)], "SYNC"),
    ],
    `<p>The course will include both synchronous and asynchronous components.&nbsp;</p><p><strong>The
     synchronous PDC320H1 LEC sections will be taking place bi-weekly starting the week of Sept 7,
     2026.&nbsp;</strong></p>`,
  ),
);

const BIOA11 = applyAlternateWeekNotes(
  course(
    "BIOA11H3",
    "F",
    [
      section("LEC01", [meeting(5, 13, 15, FALL_2026)]),
      section("TUT0001", [meeting(1, 9, 10, FALL_2026)]),
    ],
    "Students attend tutorials every other week.\r\n<br>\r\n(1) Students enrolled in Life Science degree posts may not use this course towards any program requirements.",
    "SCAR",
  ),
);

describe("classes that meet in alternate weeks only according to the course note", () => {
  it("lets labs that never share a week sit in the same slot", () => {
    // BIO130H1 S and CHM136H1 S, Tuesday afternoon.
    expect(meetingsConflict(only(BIO130, "PRA0301"), only(CHM136, "PRA0202"))).toBe(false);
    expect(meetingsConflict(only(BIO130, "PRA0301"), only(CHM136, "PRA0201"))).toBe(true);

    const plan = (lab: string) =>
      generate(
        [
          { course: BIO130, locked: { PRA: "PRA0301" } },
          { course: CHM136, locked: { PRA: lab } },
        ],
        { rules: [] },
      ).candidates.length;
    expect(plan("PRA0202")).toBe(1);
    expect(plan("PRA0201")).toBe(0);

    const { blocks } = buildTermBlocks(
      [selected(BIO130, "PRA0301"), selected(CHM136, "PRA0202")],
      "winter",
    );
    expect(blocks.map((block) => block.conflict)).toEqual([false, false]);
    expect(blocks[0]?.room).toBe("Biweekly from Jan 18 · TBA");
  });

  it("agrees with the BIO120H1 note that labs ending in the same digit alternate with CHM135H1", () => {
    expect(meetingsConflict(only(BIO120, "PRA0201"), only(CHM135, "PRA0201"))).toBe(false);
    expect(meetingsConflict(only(BIO120, "PRA0202"), only(CHM135, "PRA0202"))).toBe(false);
    expect(meetingsConflict(only(BIO120, "PRA0201"), only(CHM135, "PRA0202"))).toBe(true);
  });

  it("still clashes with a weekly class, and with a lab whose weeks are not stated", () => {
    expect(meetingsConflict(only(CHM136, "PRA0202"), meeting(2, 16, 18, WINTER_2027))).toBe(true);
    const sameSlot = applyAlternateWeekNotes(
      course(
        "CHM247H1",
        "S",
        [section("PRA0301", [meeting(4, 13, 16, WINTER_2027)])],
        "PRA section numbers that end in 1 will be taking place on the weeks of: January 18th, February 1st, February 22nd, March 8th, and March 22nd.",
      ),
    );
    // BIO130H1 PRA2000 alternates too, but ends in neither 1 nor 2.
    expect(meetingRecurrenceLabel(only(BIO130, "PRA2000"))).toBe("Biweekly");
    expect(meetingsConflict(only(BIO130, "PRA2000"), only(sameSlot, "PRA0301"))).toBe(true);
  });

  it("keeps both week groups selectable within the same visible layout", () => {
    const { candidates } = generate([{ course: BIO130, locked: { LEC: "LEC0101" } }], { rules: [] });
    const choices = candidates.flatMap((option) => [option, ...option.variants ?? []]);
    expect(choices.map((candidate) => candidate.selections[1]?.sectionName).sort()).toEqual([
      "PRA0301",
      "PRA0302",
      "PRA2000",
    ]);
  });

  it("omits only the moved CHM136H1 Friday lab and flags its unconfirmed make-up time", () => {
    const friday = exported(selected(CHM136, "PRA0501"));
    expect(lines(friday, "RRULE:FREQ=WEEKLY")).toEqual([
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=2",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=2",
    ]);
    expect(friday).toContain("DTSTART;TZID=America/Toronto:20270226T140000");
    expect(friday).toContain("omitted make-up class on April 12");
    expect(friday).toContain("CHM136H1 PRA0501");
    const tuesday = exported(selected(CHM136, "PRA0201"));
    expect(tuesday).toContain("RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3");
    expect(tuesday).not.toContain("omitted make-up");
  });

  it("exports the listed weeks around reading week, not every week", () => {
    const ics = exported(selected(BIO130, "PRA0301"));
    expect(lines(ics, "DTSTART;TZID")).toEqual([
      "DTSTART;TZID=America/Toronto:20270119T130000",
      "DTSTART;TZID=America/Toronto:20270223T130000",
    ]);
    expect(lines(ics, "RRULE:FREQ=WEEKLY")).toEqual([
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=2",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3",
    ]);
    expect(new Set(lines(ics, "UID:")).size).toBe(2);
    expect(ics).toContain("Confirm the dates with the course.");
  });

  it("takes a lone start week as written, skips Labour Day and stops at reading week", () => {
    // PDC320H1 F: nothing says whether reading week shifts the count, so no clash is ruled out
    // and the dates after it are not known.
    expect(only(PDC320, "LEC0101").alternateWeeks).toEqual({ start: "2026-09-07", weeks: null });
    expect(meetingRecurrenceLabel(only(PDC320, "LEC0101"))).toMatch(
      /^Biweekly from the week of Sept? 7$/,
    );
    expect(meetingsConflict(only(PDC320, "LEC0101"), only(CHM135, "PRA0201"))).toBe(true);

    const ics = exported(selected(PDC320, "LEC0101"), selected(PDC320, "LEC5101"));
    expect(lines(ics, "DTSTART;TZID")).toEqual([
      "DTSTART;TZID=America/Toronto:20260908T150000",
      "DTSTART;TZID=America/Toronto:20260921T170000",
    ]);
    // The last ones are October 20 and 19.
    expect(lines(ics, "RRULE:FREQ=WEEKLY")).toEqual([
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3",
    ]);
    expect(lines(ics, "X-WR-CALDESC:")[0]).toMatch(
      /only up to reading week.*PDC320H1 LEC0101 \(fall\)\\, PDC320H1 LEC5101 \(fall\)/,
    );
    expect(ics).toContain("Stops at reading week");
    expect(details(PDC320)).toContain("Calendar export stops at reading week.");
  });

  it("never exports a class in reading week", () => {
    // PDC220H1 F: counting every 14 days from September 14 lands on October 26, in reading week.
    const pdc220 = applyAlternateWeekNotes(
      course(
        "PDC220H1",
        "F",
        [section("LEC0101", [meeting(1, 14, 15, FALL_2026)])],
        "The synchronous PDC220H1 LEC sections will be taking place bi-weekly starting the week of Sept 14, 2026.",
      ),
    );
    const ics = exported(selected(pdc220, "LEC0101"));
    // September 14 and 28, October 12.
    expect(lines(ics, "DTSTART;TZID")).toEqual(["DTSTART;TZID=America/Toronto:20260914T140000"]);
    expect(lines(ics, "RRULE:FREQ=WEEKLY")).toEqual(["RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3"]);
  });

  it("does not call a lab with listed weeks incomplete", () => {
    expect(lines(exported(selected(BIO130, "PRA0301")), "X-WR-CALDESC:")).toEqual([]);
    expect(details(BIO130)).toContain("Biweekly from the week of Jan 18");
    expect(details(BIO130)).not.toContain("Calendar export stops");
  });

  it("omits a tutorial from the export when the note does not say which weeks", () => {
    // BIOA11H3 F
    const ics = exported(selected(BIOA11, "LEC01"), selected(BIOA11, "TUT0001"));
    expect(lines(ics, "SUMMARY:")).toEqual(["SUMMARY:BIOA11H3 LEC01"]);
    expect(lines(ics, "X-WR-CALDESC:")[0]).toContain("BIOA11H3 TUT0001 (fall)");

    const html = details(BIOA11);
    expect(html).toContain("Fall · Mon 09:00-10:00 · Biweekly");
    expect(html).toContain("The course note does not say which weeks.");
    expect(html).toContain("Fall · Fri 13:00-15:00 · Weekly");
  });

  it("leaves the course's other classes weekly", () => {
    for (const [source, name] of [
      [BIO130, "LEC0101"],
      [CHM136, "TUT0101"],
      [BIOA11, "LEC01"],
    ] as const) {
      expect(only(source, name).alternateWeeks).toBeUndefined();
      expect(meetingRecurrenceLabel(only(source, name))).toBe("Weekly");
    }
  });

  it.each([
    // CHMB41H3 F, whose practicals TTB codes as biweekly already.
    "Odd Labs and tutorials will start the week of Sept 7th and and even labs and tutorials will start the week of Sept 14th. The course includes weekly tutorials and a four-hour laboratory every other week.",
    // EESB04H3 F
    "Tutorials start the week of September 14th for all sections",
    // PHY131H1 F
    "Practicals: Students cannot alternate their Practical, on the same day, with any 100-level BIO or CHM course lab.",
    // The advice that several labs give about other courses.
    "If you plan to take CHM136H1S and any other course with tutorials on the same day in alternating weeks, please check the dates.",
  ])("does not read %j as an alternating tutorial", (note) => {
    const source = course("CHMB41H3", "F", [section("TUT0002", [meeting(2, 16, 17, FALL_2026)])], note);
    expect(applyAlternateWeekNotes(source)).toBe(source);
  });

  it("treats UTSC's code as biweekly and distrusts dates left over from another year", () => {
    const note =
      "Tutorials for this course are offered every other week, starting the week of January 22nd.";
    const coded = course(
      "ANTA01H3",
      "S",
      [section("TUT0001", [meeting(3, 9, 10, WINTER_2027, { repetitionTime: "SECOND_AND_FOURTH_WEEK" })])],
      note,
      "SCAR",
    );
    expect(only(applyAlternateWeekNotes(coded), "TUT0001").alternateWeeks).toMatchObject({
      start: null, weeks: null,
    });

    // January 22, 2027 is a Friday, so it cannot be the Monday of a week.
    const weekly = course("ANTA01H3", "S", [section("TUT0001", [meeting(3, 9, 10, WINTER_2027)])], note);
    expect(only(applyAlternateWeekNotes(weekly), "TUT0001").alternateWeeks).toEqual({
      start: null,
      weeks: null,
    });
  });

  it("can run again on a catalog that was already prepared", () => {
    expect(applyAlternateWeekNotes(BIO130)).toBe(BIO130);
  });

  it("reads the note again instead of trusting weeks saved by an older version", () => {
    const saved = (source: Course, name: string): Course => ({
      ...source,
      sections: source.sections.map((entry) =>
        entry.name === name
          ? {
              ...entry,
              meetingTimes: entry.meetingTimes.map((time) => ({
                ...time,
                alternateWeeks: { start: null, weeks: null },
              })),
            }
          : entry,
      ),
    });

    expect(applyAlternateWeekNotes(saved(BIO130, "PRA0301"))).toEqual(BIO130);
    // The lecture is weekly, and a course whose note was withdrawn is too.
    expect(applyAlternateWeekNotes(saved(BIO130, "LEC0101"))).toEqual(BIO130);
    const withdrawn = applyAlternateWeekNotes({ ...BIO130, notes: [] });
    expect(meetingRecurrenceLabel(only(withdrawn, "PRA0301"))).toBe("Weekly");
  });
});

describe("locations in the calendar export and on the map", () => {
  it("exports the same location the grid shows", () => {
    const source = course("FAS232H5", "F", [
      section("PRA0102", [meeting(2, 11, 13, FALL_2026)], "SYNC"),
      section("PRA0103", [meeting(3, 11, 13, FALL_2026)]),
      // IFP020Y1 LEC0803 and CHM110H5 PRA0101 carry a room suffix with no room.
      section("PRA0104", [
        meeting(4, 11, 13, FALL_2026, { building: { buildingCode: "WE", buildingRoomSuffix: "C" } }),
      ]),
      section("PRA0105", [
        meeting(5, 11, 13, FALL_2026, { building: { buildingCode: "BA", buildingRoomNumber: "1130" } }),
      ]),
    ]);
    const selections = source.sections.map(({ name }) => selected(source, name));
    const locations = lines(exported(...selections), "LOCATION:");

    expect(locations).toEqual(["LOCATION:Online", "LOCATION:TBA", "LOCATION:WE", "LOCATION:BA 1130"]);
    expect(buildTermBlocks(selections, "fall").blocks.map((block) => `LOCATION:${block.room}`)).toEqual(
      locations,
    );
  });

  // PHL245H1 S LEC0101: Monday is online, Wednesday is in person.
  it("keeps a bare ON off the map and off campus", () => {
    const source = course("PHL245H1", "S", [
      section(
        "LEC0101",
        [
          meeting(1, 15, 17, WINTER_2027, { building: { buildingCode: "ON" } }),
          meeting(3, 15, 16, WINTER_2027, { building: { buildingCode: "FE" } }),
        ],
        "HYBR",
      ),
    ]);
    const selections = [selected(source, "LEC0101")];

    expect(lines(exported(...selections), "LOCATION:")).toEqual(["LOCATION:Online", "LOCATION:FE"]);
    expect(buildDayItinerary(selections, {}, "winter", 1).unknownLocations).toEqual([]);
    expect(buildDayItinerary(selections, {}, "winter", 3).unknownLocations).toHaveLength(1);
    expect(
      generate([{ course: source }], { rules: [] }).candidates[0]?.extras.daysOnCampus.winter,
    ).toEqual([3]);
  });
});

describe("section topics and notes", () => {
  const topics = course("MAT488H5", "F", [
    {
      ...section("LEC0101", [meeting(2, 11, 13, FALL_2026)]),
      subTitle: "Modules and Representations",
      // CSC108H5 F LEC0101 carries this note.
      notes: [
        {
          name: "Section Note",
          type: "SECTION",
          content:
            "<ul><li>Thursday 19:00 to 21:00 is reserved for Tests/Quizzes for ALL sections on select dates.</li></ul>",
        },
      ],
    },
    {
      ...section("LEC0102", [meeting(2, 11, 13, FALL_2026)]),
      subTitle: "Elliptic Curves",
      notes: [{ name: "Section Note", type: "SECTION", content: "<p>&nbsp;</p>" }],
    },
    {
      ...section("LEC0103", [meeting(4, 11, 13, FALL_2026)]),
      subTitle: "Withdrawn Geometry",
      cancelInd: "Y",
    },
  ]);

  it("shows each section's topic and note, and nothing for a blank note", () => {
    const html = details(topics);
    expect(html).toContain("Modules and Representations");
    expect(html).toContain("Elliptic Curves");
    expect(html).toContain("<li>Thursday 19:00 to 21:00 is reserved for Tests/Quizzes");
    expect(html.match(/colSpan="5"|colspan="5"/g)).toHaveLength(1);
  });

  it("finds a course by the topic of a section that still runs", () => {
    const index = createCourseSearch([topics, course("MAT223H5", "F", [section("LEC0101", [])])]);
    const find = (query: string) =>
      searchCourses(index, query, DEFAULT_SEARCH_FILTERS).map(({ code }) => code);

    expect(find("Modules and Representations")[0]).toBe("MAT488H5");
    expect(find("elliptic curves")).toEqual(["MAT488H5"]);
    expect(find("withdrawn")).toEqual([]);
  });

  it("ranks a course above the topics of others when the search is its own name", () => {
    const named = (code: string, name: string, topic = ""): Course => ({
      ...course(code, "F", [{ ...section("LEC0101", []), subTitle: topic }]),
      name,
    });
    const economics = named("ECO369H1", "Health Economics");
    const special = named(
      "PHS307H1",
      "Special Topics in Public Health I",
      "Health Economics for Public Health",
    );
    const index = createCourseSearch([special, economics, named("MAT137Y1", "Calculus with Proofs")]);
    const find = (query: string) =>
      searchCourses(index, query, DEFAULT_SEARCH_FILTERS).map(({ code }) => code);

    expect(find("Health Economics")).toEqual(["ECO369H1", "PHS307H1"]);
    expect(find("health economics for public health")[0]).toBe("PHS307H1");
  });
});

function details(source: Course): string {
  return renderToStaticMarkup(
    createElement(TooltipProvider, {
      children: createElement(CourseDetailBody, {
        course: { ...source, cmCourseInfo: null },
        chosen: {},
        planSelectedSections: [],
        onChoose: () => {},
        onClearChoice: () => {},
      }),
    }),
  );
}
