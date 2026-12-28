import type { Course, Section, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";

import { matchAcornTimetable } from "./acorn-import";

function section(name: string, overrides: Partial<Section> = {}): Section {
  return {
    ...csc108Course.sections[0]!,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    linkedMeetingSections: [],
    ...overrides,
  };
}

function course(code: string, sectionCode: SectionCode, ...sections: Section[]): Course {
  return {
    ...csc108Course,
    code,
    sectionCode,
    sessions: [{ F: "20269", S: "20271", Y: "20269-20271" }[sectionCode]],
    sections: sections.length ? sections : [section("LEC0101")],
  };
}

const fall = course("CSC108H1", "F", section("LEC0101"), section("LEC0201"));
const winter = course("CSC108H1", "S");
const year = course("MAT137Y1", "Y", section("LEC0101"), section("TUT0103"));
const engineering = {
  ...course("AER210H1", "F", section("LEC0101"), section("TUT0101"), section("PRA0102")),
  faculty: { code: "APSC", name: "Applied Science and Engineering" },
};
const catalog = [fall, winter, year, engineering];

function event(...lines: string[]) {
  return ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
}

function calendar(...events: string[]) {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n");
}

describe("matchAcornTimetable", () => {
  it("merges repeated events and folded, escaped, parameterized fields across both faculties", () => {
    const lecture = event(
      "DTSTART;TZID=America/Toronto:20260910T100000",
      "SUMMARY;LANGUAGE=en-CA:CSC108H1 LEC 0101",
      "RRULE:FREQ=WEEKLY;COUNT=12",
    );
    const result = matchAcornTimetable(
      calendar(
        lecture,
        lecture,
        event("SUMMARY:CSC108H1 LEC0101", "DTSTART:20270111T150000Z"),
        event("SUMMARY:AER210H1 - LEC0101", "DTSTART;VALUE=DATE:20260908"),
        event("SUMMARY:AER210H1", "DESCRIPTION:Tutorial\\, section\\nTUT 01", " 01"),
        event("SUMMARY:Practical", "DESCRIPTION:AER210H1 F\\; PRA 01", "\t02"),
      ),
      catalog,
    );
    expect(result).toEqual({
      entries: [
        {
          pin: { courseCode: fall.code, sectionCode: "F", chosen: { LEC: "LEC0101" } },
          missing: [],
        },
        {
          pin: { courseCode: winter.code, sectionCode: "S", chosen: { LEC: "LEC0101" } },
          missing: [],
        },
        {
          pin: {
            courseCode: engineering.code,
            sectionCode: "F",
            chosen: { LEC: "LEC0101", TUT: "TUT0101", PRA: "PRA0102" },
          },
          missing: [],
        },
      ],
      warnings: [],
    });
  });

  it("merges full-year classes meeting in both semesters", () => {
    const result = matchAcornTimetable(
      calendar(
        event("SUMMARY:MAT137Y1 LEC0101", "DTSTART:20260909T090000"),
        event("SUMMARY:MAT137Y1Y TUT0103", "DTSTART:20270108T090000"),
      ),
      catalog,
    );
    expect(result).toEqual({
      entries: [
        {
          pin: {
            courseCode: year.code,
            sectionCode: "Y",
            chosen: { LEC: "LEC0101", TUT: "TUT0103" },
          },
          missing: [],
        },
      ],
      warnings: [],
    });
  });

  it.each([
    "aer210h1f - lec0101, tut0101, pra0102",
    "AER 210 H1 (F) Lecture 101 / Tutorial 0101 / Practical 0102",
    "AER210H1 F: Vector Calculus\nLEC-0101\nTUT 0101\nLAB 0102",
    "Fall 2026\nAER210\tLEC0101\tTUT0101\tPRA0102",
  ])("reads pasted Engineering sections in %s", (text) => {
    expect(matchAcornTimetable(text, catalog)).toEqual({
      entries: [
        {
          pin: {
            courseCode: engineering.code,
            sectionCode: "F",
            chosen: { LEC: "LEC0101", TUT: "TUT0101", PRA: "PRA0102" },
          },
          missing: [],
        },
      ],
      warnings: [],
    });
  });

  it("separates pasted courses, including short codes and term labels", () => {
    const result = matchAcornTimetable(
      "CSC108H1-F LEC0201; CSC108 Winter LEC0101\nMAT137Y1 Y LEC0101 TUT0103",
      catalog,
    );
    expect(result.warnings).toEqual([]);
    expect(result.entries.map((entry) => entry.pin)).toEqual([
      { courseCode: fall.code, sectionCode: "F", chosen: { LEC: "LEC0201" } },
      { courseCode: winter.code, sectionCode: "S", chosen: { LEC: "LEC0101" } },
      { courseCode: year.code, sectionCode: "Y", chosen: { LEC: "LEC0101", TUT: "TUT0103" } },
    ]);
  });

  it("respects an explicit section code and does not take the credit suffix as the term", () => {
    const result = matchAcornTimetable(
      calendar(event("SUMMARY:CSC108H1 LEC0101", "DESCRIPTION:Section Code: S")),
      catalog,
    );
    expect(result.entries[0]?.pin.sectionCode).toBe("S");
    expect(result.warnings).toEqual([]);
  });

  it("warns when importing a previous academic year's calendar", () => {
    const result = matchAcornTimetable(
      calendar(event("SUMMARY:CSC108H1 LEC0101", "DTSTART:20250910T120000")),
      catalog,
    );
    expect(result.entries[0]?.pin.sectionCode).toBe("F");
    expect(result.warnings.join(" ")).toMatch(/academic year/);
  });

  it("keeps unambiguous course-only input, with active methods on Auto", () => {
    const result = matchAcornTimetable("AER210H1\nCSC108H1 S", catalog);
    expect(result.entries).toEqual([
      {
        pin: { courseCode: engineering.code, sectionCode: "F", chosen: {} },
        missing: ["LEC", "TUT", "PRA"],
      },
      { pin: { courseCode: winter.code, sectionCode: "S", chosen: {} }, missing: ["LEC"] },
    ]);
    expect(result.warnings).toHaveLength(2);
  });

  it("keeps valid selections when a repeated event conflicts, without picking a winner", () => {
    const result = matchAcornTimetable(
      "CSC108H1 F LEC0101 LEC0201\nCSC108H1 F LEC0101\nAER210H1 TUT0101 PRA9999",
      catalog,
    );
    expect(result.entries[0]).toMatchObject({ pin: { chosen: {} }, missing: ["LEC"] });
    expect(result.entries[1]).toMatchObject({
      pin: { chosen: { TUT: "TUT0101" } },
      missing: ["LEC", "PRA"],
    });
    expect(result.warnings.join(" ")).toMatch(/conflicting.*unmatched/i);
  });

  it("validates linked choices regardless of pasted order", () => {
    const linked = course(
      "CSC207H1",
      "F",
      section("LEC0101"),
      section("LEC0201"),
      section("TUT0201", {
        linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: "0101", type: null }],
      }),
    );
    const invalid = matchAcornTimetable("CSC207H1 TUT0201 LEC0201", [linked]);
    expect(invalid.entries[0]?.pin.chosen).toEqual({});
    expect(invalid.warnings.join(" ")).toMatch(/linked/);
    expect(matchAcornTimetable("CSC207H1 LEC0101 TUT0201", [linked]).warnings).toEqual([]);
  });

  it("does not select cancelled sections or count them as required", () => {
    const partial = course(
      "APS111H1",
      "F",
      section("LEC0101"),
      section("PRA0101", { cancelInd: "Y" }),
    );
    const result = matchAcornTimetable("APS111H1 LEC0101 PRA0101", [partial]);
    expect(result.entries[0]).toEqual({
      pin: { courseCode: partial.code, sectionCode: "F", chosen: { LEC: "LEC0101" } },
      missing: [],
    });
    expect(result.warnings.join(" ")).toMatch(/cancelled/);
  });

  it("never substitutes another term, campus, or active course for a cancelled course", () => {
    const courses = [fall, { ...winter, cancelInd: "Y" }, course("CSC108H5", "F")];
    for (const text of ["CSC108H1 S", "CSC108H1", "CSC108 F", "CSC108H3 F", "CSC108H1 Y"]) {
      const result = matchAcornTimetable(text, courses);
      expect(result.entries).toEqual([]);
      expect(result.warnings.length).toBeGreaterThan(0);
    }
  });

  it("warns on unmatched events and never imports or quotes private metadata", () => {
    const result = matchAcornTimetable(
      calendar(
        event(
          "SUMMARY:Private Name",
          "LOCATION:AER210H1",
          "UID:CSC108H1F",
          "DESCRIPTION:user@example.org",
        ),
        event("SUMMARY:ZZZ123H1 LEC0101"),
        event("SUMMARY:CSC108H1 F LEC0101", "STATUS:CANCELLED"),
        event("SUMMARY:MAT137Y1 LEC0101", "BEGIN:VALARM", "DESCRIPTION:TUT0103", "END:VALARM"),
      ),
      catalog,
    );
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.missing).toEqual(["TUT"]);
    expect(result.warnings).toHaveLength(4);
    expect(result.warnings.join(" ")).not.toMatch(/private|name|user|example|ZZZ123/i);
  });

  it.each([
    "CSC108H1 F/S LEC0101",
    "CSC108H1 F Term: S",
    "AER210H1 LEC0101 (Canceled)",
    "",
    "LEC0101 TUT 0102",
    "TUT101",
    "CSC108H1 LEC0101",
    "AER210H1 S LEC0101",
    calendar("BEGIN:VEVENT", "SUMMARY:AER210H1 LEC0101"),
    calendar(event("SUMMARY:AER210H1", "DTSTART:20270110T120000")),
    calendar(event("SUMMARY:CSC108H1 F", "DTSTART:20260931")),
    calendar(event("SUMMARY:CSC108H1", "DTSTART:20260601")),
    calendar(event("SUMMARY:CSC108H1 F / MAT137Y1")),
    calendar("METHOD:CANCEL", event("SUMMARY:CSC108H1 F")),
  ])("warns instead of guessing for unmatched or ambiguous input %s", (text) => {
    const result = matchAcornTimetable(text, catalog);
    expect(result.entries).toEqual([]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

it("recognizes four-digit Arts & Science courses without a campus suffix", () => {
  const { entries } = matchAcornTimetable("CDP1000H F LEC0101", [course("CDP1000H", "F")]);
  expect(entries[0]?.pin).toEqual({ courseCode: "CDP1000H", sectionCode: "F", chosen: { LEC: "LEC0101" } });
});

it("keeps section codes separate from historical codes and season words in course titles", () => {
  const winterSection = course("MUN324H1", "S");
  const bothTerms = course("MUN324H1", "Y");
  const text = calendar(event(
    "SUMMARY:MUN324H1 LEC0101",
    "DESCRIPTION:The Rise and Fall of Trade Cooperation (formerly POL 322H1)\\nSection code: S",
    "DTSTART:20270112T100000",
  ));
  const { entries } = matchAcornTimetable(text, [winterSection, bothTerms]);
  expect(entries[0]?.pin).toEqual({ courseCode: "MUN324H1", sectionCode: "S", chosen: { LEC: "LEC0101" } });
});

it.each(["(F, S)", "F or S", "S/Y", "F, Y"])("rejects explicit term alternatives %s", (terms) => {
  const { entries, warnings } = matchAcornTimetable(`CSC108H1 ${terms} LEC0101`, catalog);
  expect(entries).toEqual([]);
  expect(warnings.join(" ")).toContain("ambiguous");
});

it("keeps pasted sections with the current code and splits genuine adjacent courses", () => {
  const result = matchAcornTimetable("CSC108H1 F (formerly CSC120H1) LEC0101; CSC108H1 S LEC0101", catalog);
  expect(result.warnings).toEqual([]);
  expect(result.entries.map(({ pin }) => pin)).toEqual([
    { courseCode: "CSC108H1", sectionCode: "F", chosen: { LEC: "LEC0101" } },
    { courseCode: "CSC108H1", sectionCode: "S", chosen: { LEC: "LEC0101" } },
  ]);
});

it.each([
  "MUN324H1 S LEC0101 - The Rise and Fall of Trade Cooperation",
  calendar(event("SUMMARY:MUN324H1 LEC0101 - The Rise and Fall of Trade Cooperation", "DTSTART:20270112T100000")),
  "MUN324H1 (Winter) LEC0101",
  "Winter 2027: MUN324H1 LEC0101",
])("recognizes the offering independently of title words in %s", (text) => {
  const result = matchAcornTimetable(text, [course("MUN324H1", "F"), course("MUN324H1", "S")]);
  expect(result.warnings).toEqual([]);
  expect(result.entries[0]?.pin.sectionCode).toBe("S");
});

it.each(["Fall/Winter", "Fall or Winter"])("rejects conflicting season labels in %s", (terms) => {
  const result = matchAcornTimetable(`CSC108H1 ${terms} LEC0101`, [fall]);
  expect(result.entries).toEqual([]);
  expect(result.warnings.join(" ")).toContain("ambiguous");
});
