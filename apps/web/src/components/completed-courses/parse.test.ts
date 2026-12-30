import { describe, expect, it } from "vitest";

import { isCourseList, parseCourseText, planImport } from "./parse";

const CATALOG = new Map(
  ["CSC148H1", "CSC207H1", "MAT137Y1", "CHM299H1", "CHM299Y1", "HIS100Y1"].map(
    (code) => [code, code],
  ),
);

const parse = (text: string) => parseCourseText(text, CATALOG);
const summary = (text: string) =>
  parse(text).courses.map(({ code, grade, outcome }) => [code, grade, outcome]);

describe("parseCourseText", () => {
  it("reads codes from any kind of list, once each", () => {
    expect(
      summary("csc148h1, MAT137Y1\n2. CSC207H1-F\t(CSC148H1) CSC108H1STA130H1"),
    ).toEqual([
      ["CSC148H1", null, "passed"],
      ["MAT137Y1", null, "passed"],
      ["CSC207H1", null, "passed"],
      ["CSC108H1", null, "passed"],
      ["STA130H1", null, "passed"],
    ]);
  });

  it("completes short codes only when one course fits", () => {
    const { courses, unmatched } = parse("csc 148, MAT137, CSC 207 H1, CHM299, XYZ999");

    expect(courses.map(({ code }) => code)).toEqual([
      "CSC148H1",
      "MAT137Y1",
      "CSC207H1",
    ]);
    expect(unmatched).toEqual(["CHM299", "XYZ999"]);
  });

  it("doesn't mistake sections, years or prose for codes", () => {
    expect(parse("Fall 2023 LEC0101 TUT101 GPA 3.50 room 100")).toEqual({
      courses: [],
      unmatched: [],
    });
  });

  it("reads transcript rows with tabs or spaces, ignoring other numbers", () => {
    expect(
      summary(
        [
          "2023 Fall - Victoria College",
          "CSC148H1\tIntro to Comp Sci\t0.50\t84\tA-\tB",
          "MAT137Y1 Calculus with Proofs 1.00 71 B- C+",
          "CSC207H1  Software Design 101  0.50  CR  CR",
          "Sessional GPA 3.50  Cumulative GPA 3.50  Credits 2.00 85",
        ].join("\n"),
      ),
    ).toEqual([
      ["CSC148H1", 84, "passed"],
      ["MAT137Y1", 71, "passed"],
      ["CSC207H1", null, "passed"],
    ]);
  });

  it("reads a transcript with one cell per line", () => {
    expect(summary("CSC148H1\nIntro\n0.50\n84\nA-\nMAT137Y1\nCalculus\n1.00\nIPR")).toEqual([
      ["CSC148H1", 84, "passed"],
      ["MAT137Y1", null, "in-progress"],
    ]);
  });

  it("reads grades from short lists", () => {
    expect(
      summary("CSC148H1 84, MAT137Y1: 90%\nCSC207H1, Software Design, 77\nHIS100Y1 (100)"),
    ).toEqual([
      ["CSC148H1", 84, "passed"],
      ["MAT137Y1", 90, "passed"],
      ["CSC207H1", 77, "passed"],
      ["HIS100Y1", 100, "passed"],
    ]);
  });

  it("keeps grades beside their own course when a code isn't recognised", () => {
    expect(summary("CSC148H1 84, XYZ999 60, MAT137Y1 XYZ998 70")).toEqual([
      ["CSC148H1", 84, "passed"],
      ["MAT137Y1", null, "passed"],
    ]);
  });

  it("doesn't read list numbers, years or impossible marks as grades", () => {
    expect(summary("1) CSC148H1 2) MAT137Y1 2023\nCSC207H1 120")).toEqual([
      ["CSC148H1", null, "passed"],
      ["MAT137Y1", null, "passed"],
      ["CSC207H1", null, "passed"],
    ]);
  });

  it("flags courses that weren't passed and keeps the best attempt", () => {
    expect(
      summary(
        [
          "CSC148H1 Intro 0.50 41 F",
          "MAT137Y1 Calculus 1.00 LWD",
          "HIS100Y1 History 1.00 NCR",
          "CSC148H1 Intro 0.50 72 B-",
          "CSC207H1 Software 0.50 IPR",
        ].join("\n"),
      ),
    ).toEqual([
      ["CSC148H1", 72, "passed"],
      ["MAT137Y1", null, "dropped"],
      ["HIS100Y1", null, "failed"],
      ["CSC207H1", null, "in-progress"],
    ]);
  });
});

describe("isCourseList", () => {
  it.each([
    ["CSC148H1", false],
    ["CSC148H1 Intro to Computer Science", false],
    ["calculus", false],
    ["CSC148H1 84", true],
    ["CSC148H1 MAT137Y1", true],
    ["CSC148H1 XYZ999", true],
  ])("%s", (text, expected) => {
    expect(isCourseList(parse(text))).toBe(expected);
  });
});

describe("planImport", () => {
  it("offers a passed retake over a saved failure only with explicit selection", () => {
    const { courses } = parse("CSC148H1 49\nCSC148H1 72\nCSC207H1 40\nMAT137Y1 80");
    const entries = planImport(courses, { CSC148H1: 49, CSC207H1: 42, MAT137Y1: 50 });
    expect(entries).toMatchObject([
      { code: "CSC148H1", kind: "grade", previousGrade: 49, grade: 72, selectedByDefault: false },
      { code: "CSC207H1", kind: "added", selectedByDefault: false },
      { code: "MAT137Y1", kind: "added", selectedByDefault: false },
    ]);
  });

  it("fills in missing grades but never replaces a pass", () => {
    const { courses } = parse("CSC148H1 84\nMAT137Y1 90\nCSC207H1 70\nHIS100Y1 40");
    const entries = planImport(courses, { CSC148H1: null, MAT137Y1: 60 });

    expect(
      entries.map(({ kind, selectedByDefault }) => [kind, selectedByDefault]),
    ).toEqual([
      ["grade", true],
      ["added", false],
      ["new", true],
      ["new", false],
    ]);
  });
});
