import type { Course, DayNumber, Section, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";

import { matchAcornTimetable } from "./acorn-import";

const SESSIONS = { F: "20269", S: "20271", Y: "20269-20271" };

/** `times` are "session day hour", so "20271 2 14" is Tuesday at 14:00 in winter. */
function section(name: string, times: string[] = [], cancelled = false): Section {
  return {
    ...csc108Course.sections[0]!,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    linkedMeetingSections: [],
    cancelInd: cancelled ? "Y" : "N",
    meetingTimes: times.map((time) => {
      const [sessionCode, day, hour] = time.split(" ");
      const at = (hours: number) => ({ day: Number(day) as DayNumber, millisofday: hours * 3_600_000 });
      return {
        ...csc108Course.sections[0]!.meetingTimes[0]!,
        sessionCode: sessionCode!,
        start: at(Number(hour)),
        end: at(Number(hour) + 2),
      };
    }),
  };
}

function course(
  code: string,
  sectionCode: SectionCode,
  name: string,
  ...sections: (Section | string)[]
): Course {
  return {
    ...csc108Course,
    code,
    name,
    sectionCode,
    sessions: [SESSIONS[sectionCode]],
    sections: (sections.length ? sections : ["LEC0101"]).map((value) =>
      typeof value === "string" ? section(value) : value,
    ),
  };
}

// Offerings from the 2026-27 timetable, with only the sections the tests need.
const CATALOG = [
  course("CSC108H1", "F", "Introduction to Computer Programming", "LEC0101", "LEC0201"),
  course("CSC108H1", "S", "Introduction to Computer Programming"),
  course("ANT100Y1", "Y", "Introduction to Anthropology", "LEC0101", "TUT0101"),
  course("ANT491Y1", "F", "Internship in Anthropology"),
  course("ANT491Y1", "Y", "Internship in Anthropology"),
  course("CSC148H1", "F", "Introduction to Computer Science", "LEC0101", "TUT0101"),
  course("ECO101H1", "F", "Principles of Microeconomics"),
  course("CDP1000H", "F", "Combined Degree Program Graduate Course 1"),
  course("MATA31H3", "F", "Calculus I for Mathematical Sciences", "LEC01", "LEC02", "TUT0003"),
  course("CSCA08H3", "F", "Introduction to Computer Science I", "LEC01", "LEC02"),
  course("APS064H1", "F", "Introduction to Chemistry from a Materials Perspective (APS164 Transfer)"),
  course("ENG373H1", "F", "Topics in Pre-1800 British Literature"),
  course("DRE420H5", "F", "Senior Seminar 1"),
  course("ABP106Y1", "S", "Introduction to Academic Studies", section("LEC0101", ["20271 2 14", "20271 4 14"])),
  course("ABP106Y1", "Y", "Introduction to Academic Studies", section("LEC5101", ["20269 3 18", "20271 3 18"])),
  course("APM306Y1", "S", "Mathematics and Law", section("LEC5101", ["20271 1 18", "20271 3 18"])),
  course("APM306Y1", "Y", "Mathematics and Law", section("LEC5101", [], true)),
];

const read = (text: string) => {
  const { entries, warnings } = matchAcornTimetable(text, CATALOG);
  return {
    found: entries.map(({ pin }) =>
      [pin.courseCode, pin.sectionCode, ...Object.values(pin.chosen)].join(" "),
    ),
    warnings,
  };
};

const event = (summary: string, start: string) =>
  ["BEGIN:VCALENDAR", "BEGIN:VEVENT", `DTSTART;TZID=America/Toronto:${start}`, `SUMMARY:${summary}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");

describe("pasted lines whose course isn't recognised", () => {
  it.each([
    ["ANT100Y1 Y LEC0101 TUT0101\nECO1O1H1 F LEC0101", ["ANT100Y1 Y LEC0101 TUT0101"]],
    ["CSC148H1 F LEC0101\nMAT13Y1 Y TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nMAT 13 TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nCSC2515H1 F TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nCS236 F TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 CS236 F", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 MAT 13", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 MAT13", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nMon 10:00 CS236 F TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 (cancelled)", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nCalculus TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 Tue 10-12 MAT13", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 MA137H F", ["CSC148H1 F LEC0101"]],
    // Another course's term, and one that isn't beside the section.
    ["CSC148H1 F LEC0101\nTUT0101 S", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nWinter TUT0101", ["CSC148H1 F LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 Calculus F", ["CSC148H1 F LEC0101"]],
    ["Winter 2027\nCSC108H1 LEC0101\nLEC0101 F", ["CSC108H1 S LEC0101"]],
    ["CSC148H1 F LEC0101\nTUT0101 MAT13 F", ["CSC148H1 F LEC0101"]],
    // Without a time in front of it, this can be a graduate course.
    ["CSC148H1 F LEC0101\nTUT0101 CSC2515", ["CSC148H1 F LEC0101"]],
    // Graduate stems from the Arts & Science calendar can follow a meeting.
    ["CSC148H1 F TUT0101\nTue 10-12 BA 1130 CSC2221 LEC0101", ["CSC148H1 F TUT0101"]],
    ["CSC148H1 F TUT0101\nLEC0101 Tue 10-12 BA1130 MGT2056", ["CSC148H1 F TUT0101"]],
    ["CSC148H1 F TUT0101\nLEC0101 Tue 10-12 CSC2414", ["CSC148H1 F TUT0101"]],
    ["CSC148H1 F TUT0101\nTue 10-12 BA 1130 CCT1140 LEC0101", ["CSC148H1 F TUT0101"]],
    // The section on the line after it belongs to the skipped course too.
    ["CSC148H1 F LEC0101\nMAT13Y1 Y\nTUT0101", ["CSC148H1 F LEC0101"]],
  ])("skips the line with a warning instead of giving its sections away: %s", (text, found) => {
    const result = read(text);
    expect(result.found).toEqual(found);
    expect(result.warnings.join(" ")).toMatch(/recognizable|did not match/);
  });

  it.each([
    "CSC148H1 F\nLEC0101\nTUT0101",
    "CSC148H1 F LEC 0101\nTUT 0101 Tuesday 10:00 AM - 12:00 PM BA 1130",
    "CSC148H1 F LEC 0101\nTUT 0101 Tue 10:00-12:00 in person, Room SW 319",
    // The timetable names the building without a room.
    "CSC148H1 F LEC0101 Monday 10:00 AM - 1:00 PM WW\nTUT0101 Tuesday 10:00 AM - 12:00 PM BA",
    "CSC148H1 F\nLEC0101\nTuesday 10:00 AM - 12:00 PM BA\nTUT0101",
    // Hours without minutes, letters for days, and the building against the room.
    "CSC148H1 F LEC0101\nTUT0101 Tue 10-12 BA1130",
    "CSC148H1 F\nLEC0101 MWF 10-11 SS1069\nTUT0101 T 10-12 BA1130",
    "CSC148H1 F\nLEC0101 BA1130 Mon 10-11, BA1130 Wed 10-11\nTUT0101 F 10-12, BA1130",
    "CSC148H1 F\nLEC0101\nTue 10-12 BA1130\nTUT0101 (2h) in BA1130",
    "CSC148H1 F\nLEC0101 MWF10 BA1130\nTUT0101 T10, R 11",
    "CSC148H1 F LEC0101\nTUT0101 Tue 10-12 CCT1140",
    "CSC148H1 F LEC0101\nTUT0101 Oct 12",
    "CSC148H1 F LEC0101\nTUT0101 Sep 9 - Nov 28, 2026",
    // Words that name the kind of section or enrolment.
    "CSC148H1 F\nLecture: LEC0101\nTutorial: TUT0101",
    "CSC148H1 F\nMeeting Section: LEC0101\nEnrolled TUT0101",
    // The term of the course above, where it is given or can only be one.
    "CSC148H1 F\nLEC0101 F\nTUT0101 (F)",
    "CSC148H1\nF LEC0101\nTerm: F TUT0101",
    "CSC148H1 F\nFall LEC0101\nFall 2026 TUT0101",
    "Fall 2026\nCSC148H1\nLEC0101 F\nTUT0101 F",
  ])("still continues a course with lines of only sections, times and rooms: %s", (text) => {
    expect(read(text)).toEqual({ found: ["CSC148H1 F LEC0101 TUT0101"], warnings: [] });
  });
});

describe("compact days before hours", () => {
  it.each(["MWFS1-3", "MWF10 S1-3", "MS9-11", "MWFS1", "RT2"])(
    "keeps Saturday and other meeting days in %s",
    (days) => {
      const utm = course("CSC110Y5", "F", "Foundations of Computer Science 1", "PRA0108", "LEC0102");
      const { entries, warnings } = matchAcornTimetable(
        `CSC110Y5 F\nPRA0108 F3-5\nLEC0102 ${days}`,
        [utm],
      );
      expect(entries[0]?.pin.chosen).toEqual({ PRA: "PRA0108", LEC: "LEC0102" });
      expect(warnings).toEqual([]);
    },
  );
});

describe("words after a section", () => {
  it.each([
    "TUT0101 (waitlisted)",
    "TUT0101 ENROLLED",
    "TUT0101 Bahen Centre",
    "TUT0101 Tuesday 10:00 AM - 12:00 PM ES B142 S. Engels, Y. Sun",
    "TUT0101 University College",
    "TUT0101 Anthropology Building, Diane Horton",
    "TUT0101 Introduction to Computer Science",
    "TUT0101 Introduction to Computer Sci Tue 10-12 BA1130",
    "TUT0101 F Diane Horton",
    "Tutorial: TUT0101 Diane Horton",
  ])("keeps the section of %s", (line) => {
    expect(read(`CSC148H1 F LEC0101\n${line}`)).toEqual({
      found: ["CSC148H1 F LEC0101 TUT0101"],
      warnings: [],
    });
  });

  it.each([
    "TUT0101 Introduction to Anthropology",
    "TUT0101 Tue 10-12 BA1130 Introduction to Anthropology",
    "TUT0101 Introduction to Anthropology - S. Engels",
    "TUT0101 Calculus I for Mathematical Sc",
    "TUT0101 Computer Programming",
    "TUT0101 F Internship in An",
    "Tutorial: TUT0101 Principles of Microec",
    // Not a title in this timetable, but it can't be a person or a place either.
    "TUT0101 Introduction to Calculus",
  ])("skips %s, which has another course's title", (line) => {
    const { found, warnings } = read(`CSC148H1 F LEC0101\n${line}`);
    expect(found).toEqual(["CSC148H1 F LEC0101"]);
    expect(warnings).toContain("Skipped pasted lines without a recognizable course.");
  });
});

describe("titles, times and rooms between a code and its sections", () => {
  it.each([
    "CSCA08H3 F\nIntroduction to Computer Science I\nLEC 01",
    "CSCA08H3 F\nIntro to Comp Sci I\nLEC 01",
    "CSCA08H3 F\nMon 10:00 - 11:00 SW 319\nLEC 01",
    "CSCA08H3 F\nMon 10:00 - 11:00 SW\nLEC 01",
    "CSCA08H3 F\nIntroduction to Computer Science I\nTues 10:00 - 11:00\nRoom 319\nLEC 01",
  ])("keeps the course: %s", (text) => {
    expect(read(text)).toEqual({ found: ["CSCA08H3 F LEC01"], warnings: [] });
  });

  it("doesn't take another course's title for this one's", () => {
    const { found, warnings } = read("CSC148H1 F\nIntroduction to Calculus\nLEC0101");
    expect(found).toEqual(["CSC148H1 F"]);
    expect(warnings).toContain("Skipped pasted lines without a recognizable course.");
  });

  // Each of these used to match the four letters and two digits of a UTSC code.
  it.each(["Tues 10:00-11:00", "Thur 10:00", "from 10:00", "Room 12", "Mon 900"])(
    "doesn't read %s as a UTSC course",
    (words) => {
      expect(read(`MATA31H3 F LEC01 ${words} TUT0003`)).toEqual({
        found: ["MATA31H3 F LEC01 TUT0003"],
        warnings: [],
      });
    },
  );

  it("still separates two UTSC courses on one line", () => {
    expect(read("MATA31H3 F LEC01 TUT0003 CSCA08H3 F LEC02")).toEqual({
      found: ["MATA31H3 F LEC01 TUT0003", "CSCA08H3 F LEC02"],
      warnings: [],
    });
  });
});

describe("full-year session labels", () => {
  it.each([
    "ANT491Y1 Fall-Winter 2026-2027 LEC0101",
    "ANT491Y1 LEC0101 (Fall/Winter)",
    "ANT491Y1 Fall 2026 - Winter 2027 LEC0101",
    "ANT491Y1 Y Fall-Winter 2026-2027 LEC0101",
  ])("reads the full-year offering in %s", (text) => {
    expect(read(text)).toEqual({ found: ["ANT491Y1 Y LEC0101"], warnings: [] });
  });

  it("doesn't take the label for Fall when no offering runs all year", () => {
    const { found, warnings } = read("CSC108H1 Fall-Winter 2026-2027 LEC0101");
    expect(found).toEqual([]);
    expect(warnings.join(" ")).toContain("ambiguous");
  });

  it("goes by a stated term or heading, and by the label's own line", () => {
    expect(read("CSC108H1 S LEC0101 (Fall-Winter 2026-2027)").found).toEqual(["CSC108H1 S LEC0101"]);
    expect(read("Fall 2026\nCSC108H1 LEC0201 Fall-Winter 2026-2027").found).toEqual(["CSC108H1 F LEC0201"]);
    expect(read("Fall-Winter 2026-2027\nCSC148H1 LEC0101 TUT0101")).toEqual({
      found: ["CSC148H1 F LEC0101 TUT0101"],
      warnings: [],
    });
  });
});

describe("codes without their last characters", () => {
  it.each([
    // The Y against the digits is the credit. The letter after it is the term.
    ["ANT491Y F LEC0101", "ANT491Y1 F LEC0101"],
    ["ANT491 Y (F) LEC0101", "ANT491Y1 F LEC0101"],
    ["ANT491 Y - F LEC0101", "ANT491Y1 F LEC0101"],
    ["ANT 491 Y 1 (F) LEC0101", "ANT491Y1 F LEC0101"],
    ["ABP106 Y (S) LEC0101", "ABP106Y1 S LEC0101"],
    ["ANT491 Y F LEC0101", "ANT491Y1 F LEC0101"],
    ["ANT 491 Y 1 F LEC0101", "ANT491Y1 F LEC0101"],
    ["ABP106 Y S LEC0101", "ABP106Y1 S LEC0101"],
    ["ABP106Y 1 S LEC0101", "ABP106Y1 S LEC0101"],
    ["ANT491 Y LEC0101", "ANT491Y1 Y LEC0101"],
    ["ANT491Y Y LEC0101", "ANT491Y1 Y LEC0101"],
    ["ANT100Y LEC0101 TUT0101", "ANT100Y1 Y LEC0101 TUT0101"],
    ["ANT100 Y LEC0101 TUT0101", "ANT100Y1 Y LEC0101 TUT0101"],
    ["CSC A08 H 3 F LEC01", "CSCA08H3 F LEC01"],
    ["CSCA08H F LEC01", "CSCA08H3 F LEC01"],
    ["CSC108H S LEC0101", "CSC108H1 S LEC0101"],
    ["CDP1000 F LEC0101", "CDP1000H F LEC0101"],
    ["CDP 1000 H F LEC0101", "CDP1000H F LEC0101"],
    ["CDP1000H1 F LEC0101", "CDP1000H F LEC0101"],
  ])("reads %s", (text, found) => {
    expect(read(text)).toEqual({ found: [found], warnings: [] });
  });

  it("warns when a missing term or campus leaves several offerings", () => {
    const utm = course("CSC108H5", "F", "Introduction to Computer Programming");
    for (const text of ["ANT491Y LEC0101", "CSC108H LEC0101", "CSC108H F LEC0101"]) {
      const { entries, warnings } = matchAcornTimetable(text, [...CATALOG, utm]);
      expect(entries).toEqual([]);
      expect(warnings.join(" ")).toContain("ambiguous");
    }
  });

  it("doesn't read a year or a four-digit time as a course", () => {
    expect(read("CSC148H1 F LEC0101 Sep 2026 TUT0101 Mon 1000").found).toEqual([
      "CSC148H1 F LEC0101 TUT0101",
    ]);
  });
});

describe("words and codes in titles", () => {
  it("ignores another course named in a title's parentheses", () => {
    expect(
      read("APS064H1: Introduction to Chemistry from a Materials Perspective (APS164 Transfer) (Fall) LEC0101"),
    ).toEqual({ found: ["APS064H1 F LEC0101"], warnings: [] });
    expect(
      read(event("APS064H1 LEC0101 - Materials Perspective (APS164 Transfer)", "20260910T100000")),
    ).toEqual({ found: ["APS064H1 F LEC0101"], warnings: [] });
  });

  it("still reads a real second course in parentheses", () => {
    expect(read("CSC148H1 F LEC0101 TUT0101 (ECO101H1 F LEC0101)").found).toEqual([
      "CSC148H1 F LEC0101 TUT0101",
      "ECO101H1 F LEC0101",
    ]);
  });

  it.each([
    ["ENG373H1 F LEC0101 - Topics in Pre-1800 British Literature", "ENG373H1 F LEC0101"],
    ["DRE420H5 F LEC0101 Senior Seminar 1", "DRE420H5 F LEC0101"],
  ])("doesn't warn about a section that is only a number in the title: %s", (text, found) => {
    expect(read(text)).toEqual({ found: [found], warnings: [] });
  });

  it("still warns about a section the course doesn't have", () => {
    expect(read("ENG373H1 F LEC0101 TUT0101").warnings.join(" ")).toContain("unmatched");
  });
});

describe("calendar events that fit more than one term", () => {
  it.each([
    ["ABP106Y1 LEC0101", "20270112T140000", "ABP106Y1 S LEC0101"],
    ["ABP106Y1 LEC5101", "20270113T180000", "ABP106Y1 Y LEC5101"],
    // Both offerings list LEC5101. Only the winter one meets then.
    ["APM306Y1 LEC5101", "20270111T180000", "APM306Y1 S LEC5101"],
    ["APM306Y1 LEC5101", "20270111T230000Z", "APM306Y1 S LEC5101"],
  ])("uses the section and time of %s at %s", (summary, start, found) => {
    expect(read(event(summary, start))).toEqual({ found: [found], warnings: [] });
  });

  it("stays ambiguous when neither settles it", () => {
    for (const text of [
      event("ABP106Y1", "20270112T140000"),
      event("APM306Y1 LEC5101", "20270112T100000"),
    ]) {
      const { found, warnings } = read(text);
      expect(found).toEqual([]);
      expect(warnings.join(" ")).toContain("ambiguous");
    }
  });
});

describe("terms copied in their own cells", () => {
  it.each([
    "CSC108H1\nF\nLEC0101",
    "CSC108H1\nF\nIntroduction to Computer Programming\nLEC0101",
    "CSC108H1\nIntroduction to Computer Programming\nF\nLEC0101",
    "CSC108H1\tIntroduction to Computer Programming\tF\tLEC0101",
  ])("keeps the term and sections in %s", (text) => {
    expect(read(text)).toEqual({ found: ["CSC108H1 F LEC0101"], warnings: [] });
  });

  it("skips conflicting term cells", () => {
    const result = read("CSC108H1 S\nF\nLEC0101");
    expect(result.found).toEqual([]);
    expect(result.warnings.join(" ")).toContain("ambiguous");
  });
});

describe("separate season fields", () => {
  it.each(["\t", "\n"])("uses a term cell after the title, separated by %j", (separator) => {
    for (const term of ["Winter", "Winter 2027", "Fall"]) {
      const text = ["CSC108H1", "Introduction to Computer Programming", term, "LEC0101"].join(separator);
      expect(read(text)).toEqual({ found: ["CSC108H1 " + (term === "Fall" ? "F" : "S") + " LEC0101"], warnings: [] });
    }
  });

  it("keeps a heading with the course below and rejects contradictory cells", () => {
    expect(read("ECO101H1 F LEC0101\nWinter\nCSC108H1 LEC0101").found).toEqual(["ECO101H1 F LEC0101", "CSC108H1 S LEC0101"]);
    expect(read("CSC108H1 F\tIntroduction to Computer Programming\tWinter\tLEC0101").found).toEqual([]);
    expect(read("ECO101H1\tPrinciples of Microeconomics\tWinter\tLEC0101").found).toEqual([]);
  });

  it("does not start a second course when a former code wraps onto the next line", () => {
    const soc = course("SOC365H1", "S", "Gender Relations (formerly SOC365Y1)");
    const text = "SOC365H1 S\nGender Relations (formerly\nSOC365Y1)\nLEC0101";
    const { entries, warnings } = matchAcornTimetable(text, [soc]);
    expect(entries.map(e => e.pin.chosen.LEC)).toEqual(["LEC0101"]);
    expect(warnings).toEqual([]);
  });
});
