import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { isCourseList, parseCourseText, planImport } from "./parse";
import { PasteReview } from "./paste-review";

// Codes offered in 2026-27, from all three campuses. ANT341H1, HIS285H1, MAT137Y1
// and CAS100H1 are in a calendar but not offered.
const CATALOG = new Map(
  [
    "CSC108H1", "CSC108H5", "CSC148H1", "CSC148H5", "CSC207H1", "STA130H1", "MAT137H5",
    "ANT341H5", "HIS285H5", "RLG373H1", "EAS289H1", "SOC365H1", "MATA31H3", "CSCA08H3",
    "MIN450H1", "CDP1000H",
  ].map((code) => [code, code]),
);
CATALOG.set("APS164H1", "Introductory Chemistry from a Materials Perspective");
CATALOG.set("PSYB70H3", "Methods in Psychological Science");
CATALOG.set("DRE420H5", "Senior Seminar 1");
CATALOG.set("JRE420H1", "People Management and Organizational Behaviour");
// Only these two official titles name another course without "formerly".
CATALOG.set("APS062H1", "Calculus I (APS162 transfer)");
CATALOG.set("APS064H1", "Introduction to Chemistry from a Materials Perspective (APS164 Transfer)");

const parse = (text: string, faculty?: string) => parseCourseText(text, CATALOG, faculty);
const summary = (text: string, faculty?: string) =>
  parse(text, faculty).courses.map(({ code, grade, outcome }) => [code, grade, outcome]);
/** The courses that start ticked in the review. */
const ticked = (text: string, faculty?: string) =>
  planImport(parse(text, faculty).courses, {})
    .filter((entry) => entry.selectedByDefault)
    .map((entry) => entry.code);

function review(text: string, faculty?: string): string {
  const { courses, unmatched } = parse(text, faculty);
  return renderToStaticMarkup(
    createElement(PasteReview, {
      entries: planImport(courses, {}),
      unmatched,
      namesByCode: CATALOG,
      isSelected: (entry) => entry.selectedByDefault,
      onSelectedChange: () => {},
      onConfirm: () => {},
      onCancel: () => {},
    }),
  ).replaceAll("&#x27;", "'");
}

// The Arts & Science, UTM, UTSC and Engineering regulations list these symbols.
describe("results that give no credit", () => {
  const ROWS = {
    tabs: (result: string) => `MAT137Y1\tCalculus\t1.00\t${result}\t\tB\nCSC207H1\tSoftware Design\t0.50\t72\tB-`,
    cells: (result: string) => `MAT137Y1\nCalculus\n1.00\n${result}\nCSC207H1\nSoftware Design\n0.50\n72\nB-`,
    typed: (result: string) => `MAT137Y1 ${result}, CSC207H1 72`,
    "typed in lower case": (result: string) => `mat137y1 ${result.toLowerCase()}, csc207h1 72`,
    "typed in parentheses": (result: string) => `MAT137Y1 (${result}), CSC207H1 (72)`,
    "typed in brackets": (result: string) => `MAT137Y1 [${result}], CSC207H1 [72]`,
    "typed after a slash": (result: string) => `MAT137Y1/${result}, CSC207H1/72`,
    "typed in sentences": (result: string) => `MAT137Y1 ${result}. CSC207H1 72.`,
  };

  describe.each(Object.entries(ROWS))("in rows with %s", (_layout, row) => {
    it.each([
      ["SDF", "in-progress"],
      ["GWR", "in-progress"],
      ["NGA", "in-progress"],
      ["IPR", "in-progress"],
      ["LWD", "dropped"],
      ["WDR", "dropped"],
      ["NCR", "failed"],
      ["NC%", "failed"],
      ["FL", "failed"],
      ["FL%", "failed"],
      ["DNW", "failed"],
    ])("doesn't tick a course with %s", (result, outcome) => {
      expect(summary(row(result))).toEqual([
        ["MAT137Y1", null, outcome],
        ["CSC207H1", 72, "passed"],
      ]);
      expect(ticked(row(result))).toEqual(["CSC207H1"]);
    });

    it.each(["P", "AEG"])("still ticks a course with %s", (result) => {
      expect(ticked(row(result))).toEqual(["MAT137Y1", "CSC207H1"]);
    });
  });

  it("holds back an Engineering mark that is still incomplete", () => {
    expect(summary("CIV100H1\tMechanics\t0.50\t62\tC-\tINC")).toEqual([["CIV100H1", null, "in-progress"]]);
  });
});

// Exercise the same result columns across spreadsheets, typed rows and ACORN
// copies with one cell per line. The following row must keep its own mark.
describe("transcript layouts", () => {
  const layouts = ["\t", ",", " ", "\n"].flatMap((separator) =>
    [false, true].flatMap((title) =>
      [false, true].flatMap((weight) =>
        [false, true].map((letter) => ({ separator, title, weight, letter })),
      ),
    ),
  );
  const statuses = {
    CR: "passed",
    NCR: "failed",
    LWD: "dropped",
    WDR: "dropped",
    IPR: "in-progress",
    SDF: "in-progress",
    INC: "in-progress",
    GWR: "in-progress",
  };

  it.each(layouts)("keeps marks and selections with their course in %j", (layout) => {
    const { separator, title, weight, letter } = layout;
    function check(columns: string[], grade: number | null, outcome: string, selected: boolean) {
      const row = [
        "APS064H1",
        ...(title ? [CATALOG.get("APS064H1")!] : []),
        ...(weight ? ["0.50"] : []),
        ...columns,
      ].join(separator);
      const { courses, unmatched } = parse(`${row}\nSTA130H1 84`);
      expect(unmatched, row).toEqual([]);
      expect(planImport(courses, {}), row).toMatchObject([
        { code: "APS064H1", grade, outcome, selectedByDefault: selected },
        { code: "STA130H1", grade: 84, outcome: "passed", selectedByDefault: true },
      ]);
    }

    for (let mark = 0; mark < 50; mark++) {
      check([String(mark).padStart(2, "0"), ...(letter ? ["F"] : [])], mark, "failed", false);
    }
    check(letter ? ["84", "A-"] : ["84"], 84, "passed", true);
    for (const [status, outcome] of Object.entries(statuses)) {
      check(letter ? ["62", "C-", status] : [status], null, outcome, false);
    }
    // Transfer credit with a course equivalent but no mark.
    check([], null, "passed", true);
  });

  it.each(["0", "1", "5", "005", "041"])("reads a low mark in its own column: %s", (mark) => {
    for (const separator of ["\t", ",", "\n"]) {
      expect(summary(["CSC207H1", "Software Design", mark].join(separator))).toEqual([
        ["CSC207H1", Number(mark), "failed"],
      ]);
    }
  });

  it("distinguishes marks from numbers and letters in the title", () => {
    expect(summary("ENV237H1\tPhysics of the Changing Environment A\t5")).toEqual([
      ["ENV237H1", 5, "failed"],
    ]);
    expect(summary("SLA236H1\tPolish Culture in 10 Images\t0")).toEqual([
      ["SLA236H1", 0, "failed"],
    ]);
    expect(summary("HIS374H5\tGender and Sexuality in the US, 1")).toEqual([
      ["HIS374H5", null, "passed"],
    ]);
    expect(summary("PSYB70H3 Methods in Psyc 41 F")).toEqual([["PSYB70H3", 41, "failed"]]);
    expect(summary("DRE420H5 - Senior Seminar 17")).toEqual([["DRE420H5", 17, "failed"]]);
    expect(summary("DRE420H5 - Senior Seminar 1")).toEqual([["DRE420H5", null, "passed"]]);
    expect(summary("JRE420H1 41 People Management and Organizational Behaviour")).toEqual([
      ["JRE420H1", 41, "failed"],
    ]);
    expect(summary("JRE420H1 41 people")).toEqual([["JRE420H1", null, "passed"]]);
  });

  it("keeps a grade before the title and asks about an ambiguous F", () => {
    expect(summary("CSC207H1 F 41 Software Design")).toEqual([["CSC207H1", 41, "failed"]]);
    expect(summary("CSC207H1\tSoftware Design 41 F\tC")).toEqual([["CSC207H1", 41, "failed"]]);
    expect(summary("CSC207H1\n0.50\nSoftware Design\n41")).toEqual([["CSC207H1", 41, "failed"]]);
    const text = "CSC207H1\tF\tSoftware Design";
    expect(isCourseList(parse(text))).toBe(true);
    expect(ticked(text)).toEqual([]);
    expect(review(text)).toContain("Fall or failed?");
  });

  it("stops at a legend after an Engineering result", () => {
    const row = "CIV100H1\nMechanics\n0.50\n62\nC-";
    expect(summary(`${row}\nINC`, "APSC")).toEqual([["CIV100H1", null, "in-progress"]]);
    for (const end of ["", "\nINC - Incomplete", "\nLegend\nINC\nIncomplete"]) {
      expect(summary(row + end, "APSC")).toEqual([["CIV100H1", 62, "passed"]]);
    }
  });
});

describe("grades written before the credits", () => {
  const ROWS = {
    commas: (code: string, grade: string) => `${code},Title,${grade},0.50`,
    quotes: (code: string, grade: string) =>
      `"${code}","Title, Part 1","${grade.replace(",", '","')}","0.50"`,
    pipes: (code: string, grade: string) => `| ${code} | Title | ${grade.replace(",", " | ")} | 0.50 |`,
    tabs: (code: string, grade: string) => `${code}\tTitle\t${grade.replace(",", "\t")}\t0.50`,
    cells: (code: string, grade: string) => `${code}\nTitle\n${grade.replace(",", "\n")}\n0.50`,
    spaces: (code: string, grade: string) => `${code} Title ${grade.replace(",", " ")} 0.50`,
    "no title": (code: string, grade: string) => `${code},${grade},0.50`,
  };

  it.each(Object.entries(ROWS))("reads rows with %s", (_layout, row) => {
    const text = [
      row("CSC207H1", "84,A-"),
      row("CSC148H1", "NCR"),
      row("CSC108H1", "LWD"),
      row("STA130H1", "IPR"),
      row("SOC365H1", "41,F"),
      row("RLG373H1", "41"),
    ].join("\n");
    expect(summary(text)).toEqual([
      ["CSC207H1", 84, "passed"],
      ["CSC148H1", null, "failed"],
      ["CSC108H1", null, "dropped"],
      ["STA130H1", null, "in-progress"],
      ["SOC365H1", 41, "failed"],
      ["RLG373H1", 41, "failed"],
    ]);
    expect(ticked(text)).toEqual(["CSC207H1"]);
  });

  it("doesn't take the class average after the credits for the grade", () => {
    expect(summary("CSC207H1,Software Design,NCR,0.50,72\nSTA130H1,Statistics,41,F,0.50,72")).toEqual([
      ["CSC207H1", null, "failed"],
      ["STA130H1", 41, "failed"],
    ]);
  });

  it("reads a result in the same column as the title", () => {
    expect(summary("CSC207H1 Software Design NCR\t0.50\nSTA130H1 Statistics LWD\t0.50\t72")).toEqual([
      ["CSC207H1", null, "failed"],
      ["STA130H1", null, "dropped"],
    ]);
  });

  // ACORN cuts titles short, so they can end in a number or in "Cr".
  it.each([
    "HIS245H1\tEuropean Colonialism, 1700- 19\t0.50\t72",
    "ENG376H1 Topics in Theory, Language, Cr 0.50 72 B- C",
    "HIS243H1\tEarly Modern Europe (15th - 17\t0.50",
    "CSC207H1\tF\tSoftware Design\t0.50\t72",
  ])("doesn't take the end of a title or a term for the grade: %s", (text) => {
    expect(ticked(text)).toEqual([text.slice(0, 8)]);
    expect(parse(text).courses[0]?.grade).toBe(text.includes("72") ? 72 : null);
  });
});

// Lists kept by hand or by a GPA calculator can have the points of the 4.0 scale.
describe("grade points beside the credits", () => {
  const POINTS = [
    ["A+", "4.0"], ["A", "4.0"], ["A-", "3.7"], ["B+", "3.3"], ["B", "3.0"], ["B-", "2.7"],
    ["C+", "2.3"], ["C", "2.0"], ["C-", "1.7"], ["D+", "1.3"], ["D", "1.0"], ["D-", "0.7"],
  ] as const;
  const ROWS = [
    "CSC207H1\tSoftware Design\t0.50\tLETTER\tPOINTS",
    "CSC207H1\tSoftware Design\t0.50\tPOINTS\tLETTER",
    "CSC207H1\tSoftware Design\tLETTER\t0.50\tPOINTS",
    "CSC207H1\tSoftware Design\tLETTER\tPOINTS\t0.50",
    "CSC207H1\tSoftware Design\tPOINTS\tLETTER\t0.50",
    'CSC207H1,"Software Design",0.50,LETTER,POINTS',
    "CSC207H1, Software Design, LETTER, 0.50, POINTS",
    "| CSC207H1 | Software Design | 0.50 | LETTER | POINTS |",
    "CSC207H1 - Software Design - LETTER - 0.50 - POINTS",
    "CSC207H1 Software Design 0.50 LETTER POINTS",
    "CSC207H1 0.50 LETTER (POINTS)",
    "CSC207H1\nSoftware Design\n0.50\nLETTER\nPOINTS",
  ];

  describe.each(ROWS)("in rows like %s", (row) => {
    const fill = (letter: string, points: string) =>
      row.replace("LETTER", letter).replace("POINTS", points);

    it("ticks a course with a passing letter", () => {
      for (const [letter, points] of POINTS) {
        // A spreadsheet shows 4.0 as 4.
        for (const shown of [points, String(Number(points))]) {
          expect(summary(fill(letter, shown))).toEqual([["CSC207H1", null, "passed"]]);
          expect(ticked(fill(letter, shown))).toEqual(["CSC207H1"]);
        }
      }
    });

    it("doesn't tick one with an F", () => {
      expect(ticked(fill("F", "0.0"))).toEqual([]);
      expect(ticked(fill("F", "0"))).toEqual([]);
    });
  });

  it.each([
    "CSC207H1\tSoftware Design\t0.50\tPOINTS",
    "CSC207H1\tSoftware Design\tPOINTS\t0.50",
    "CSC207H1,Software Design,0.50,POINTS",
  ])("reads points without a letter: %s", (row) => {
    expect(summary(row.replace("POINTS", "3.3"))).toEqual([["CSC207H1", null, "passed"]]);
    expect(summary(row.replace("POINTS", "0.0"))).toEqual([["CSC207H1", null, "failed"]]);
  });

  it.each([
    "CSC207H1\tSoftware Design\t0.50\tMARK\tLETTER\tPOINTS",
    "CSC207H1\tSoftware Design\t0.50\tPOINTS\tMARK\tLETTER",
    "CSC207H1\tSoftware Design\t0.50\tPOINTS\tMARK",
    "CSC207H1\tSoftware Design\tMARK\t0.50\tLETTER\tPOINTS",
    "CSC207H1\tSoftware Design\tMARK\tLETTER\tPOINTS",
    "CSC207H1\tSoftware Design\tMARK\tPOINTS",
  ])("still reads the mark in %s", (row) => {
    const read = (mark: string, letter: string, points: string) =>
      summary(row.replace("MARK", mark).replace("LETTER", letter).replace("POINTS", points));
    expect(read("84", "A-", "3.7")).toEqual([["CSC207H1", 84, "passed"]]);
    expect(read("95", "A+", "4")).toEqual([["CSC207H1", 95, "passed"]]);
    expect(read("41", "F", "0")).toEqual([["CSC207H1", 41, "failed"]]);
  });

  it("still takes a number under 10 for a mark when no letter says otherwise", () => {
    for (const row of ["0.50\t5\tF", "0.50\t5\tF\tC", "0.50\t5", "0.50\t5\tC"]) {
      expect(summary(`CSC207H1\tSoftware Design\t${row}`)).toEqual([["CSC207H1", 5, "failed"]]);
    }
  });

  it("doesn't take the number in front of a title for a mark", () => {
    const row = "FSC239Y5\t1.00\t(1) Introduction to Forensic Science";
    expect(ticked(row)).toEqual(["FSC239Y5"]);
    expect(summary(`${row}\t87`)).toEqual([["FSC239Y5", 87, "passed"]]);
    expect(summary(`${row}\t41`)).toEqual([["FSC239Y5", 41, "failed"]]);
  });
});

describe("extra courses", () => {
  // UTM: "Extra courses do not count towards the total number of credits required
  // for a degree ... but may be used to satisfy distribution, program [or]
  // prerequisite ... requirements." The other three faculties agree on credits.
  it.each([
    ["CSC207H1\tSoftware Design\t0.50\t72\tB-\tB\tEXT", 72],
    ["CSC207H1\nSoftware Design\n0.50\n72\nB-\nB\nEXT", 72],
    ["CSC207H1\tSoftware Design\t0.50\tEXT", null],
    ["CSC207H1\tSoftware Design\t0.50\tX\t72", 72],
    ["CSC207H1 EXT", null],
  ])("asks before adding one: %s", (text, grade) => {
    expect(parse(text).courses).toEqual([
      { code: "CSC207H1", grade, outcome: "passed", question: "extra" },
    ]);
    expect(ticked(text)).toEqual([]);
    expect(isCourseList(parse(text))).toBe(true);
    expect(review(text)).toContain("not toward your degree credits");
  });

  it("prefers the attempt that counts for credit", () => {
    const extra = "CSC207H1\tSoftware Design\t0.50\t85\tA\tEXT";
    expect(parse(`${extra}\nCSC207H1\tSoftware Design\t0.50\t70\tB-`).courses).toEqual([
      { code: "CSC207H1", grade: 70, outcome: "passed" },
    ]);
    expect(parse(`CSC207H1\n${extra}`).courses[0]?.question).toBe("extra");
  });

  it("doesn't ask about a failed one, or a legend below the last row", () => {
    expect(summary("CSC207H1\tSoftware Design\t0.50\t41\tF\tEXT")).toEqual([["CSC207H1", 41, "failed"]]);
    expect(ticked("CSC207H1\tSoftware Design\t0.50\t72\tB-\nEXT - Extra course")).toEqual(["CSC207H1"]);
  });
});

describe("codes inside a title", () => {
  it.each([
    ["SOC365H1\tGender Relations (formerly SOC365Y1)\t0.50\t41\tF\tC", 41, "failed"],
    ["SOC365H1 Gender Relations (formerly SOC365Y1) 0.50 80 A-", 80, "passed"],
    ["SOC365H1\nGender Relations (formerly SOC365Y1)\n0.50\nLWD", null, "dropped"],
    ["SOC365H1 Gender Relations (formerly SOC365Y1) 41", 41, "failed"],
    ["POL222H1\tIntroduction to Quantitative Reasoning I (formerly POL 322H1)\t0.50\tNCR", null, "failed"],
    ["APS062H1 Calculus I (APS162 tra 0.50 41 F", 41, "failed"],
    ["APS062H1\tCalculus I (APS162 transfer)\t0.50\t45\tF", 45, "failed"],
    ["APS064H1\tIntroduction to Chemistry from a Materials Perspective (APS164\t0.50\t45\tF", 45, "failed"],
    // The same words cut short or without parentheses.
    ["SOC365H1\tGender Relations (formerly SOC365Y1\t0.50\t45\tF", 45, "failed"],
    ["STA304H1\tSurveys, replaces STA322H1 from 2020\t0.50\t45\tF", 45, "failed"],
  ])("leaves the result with the course that starts the row: %s", (text, grade, outcome) => {
    const { courses, unmatched } = parse(text);
    expect(courses).toEqual([{ code: text.slice(0, 8), grade, outcome }]);
    expect(unmatched).toEqual([]);
  });

  it.each(["APS062H1", "APS064H1"])("recognises the transfer title of %s before the catalog loads", (code) => {
    for (const separator of ["\t", ",", " ", "\n"]) {
      for (const result of ["41", "LWD", "IPR", "NCR", "84"]) {
        const text = [code, CATALOG.get(code), "0.50", result].join(separator);
        const parsed = parseCourseText(text, new Map(), "APSC");
        expect(parsed).toEqual(parse(text, "APSC"));
        expect(planImport(parsed.courses, {})).toMatchObject([
          { code, selectedByDefault: result === "84" },
        ]);
      }
    }
  });

  it.each([
    ["41\tF", "failed"], ["IPR", "in-progress"], ["LWD", "dropped"], ["NCR", "failed"],
  ])("ends the row after %s even when the next course is named in its title", (result, outcome) => {
    for (const next of ["(APS164)", "(APS164H1)", "(APS164 Transfer)"]) {
      const text = `APS064H1\t${result}\n${next}\t0.50\t84\tA-`;
      expect(summary(text)).toEqual([
        ["APS064H1", result.startsWith("41") ? 41 : null, outcome],
        ["APS164H1", 84, "passed"],
      ]);
      expect(ticked(text)).toEqual(["APS164H1"]);
    }
  });

  it("still reads each course of a list, in parentheses or beside a title", () => {
    expect(ticked("CSC207H1 84 (STA130H1), SOC365H1 Gender Relations 70")).toEqual([
      "CSC207H1", "STA130H1", "SOC365H1",
    ]);
    expect(summary("CSC207H1 Software Design 0.50 84 A- STA130H1 Statistics 0.50 41 F")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", 41, "failed"],
    ]);
    expect(ticked("CSC207H1 and STA130H1 Statistics 0.50 84 A-")).toEqual(["CSC207H1", "STA130H1"]);
    expect(ticked("CSC207H1 84, previously STA130H1 70")).toEqual(["CSC207H1", "STA130H1"]);
  });

  it("lists a student's own transfer credit in parentheses", () => {
    for (const note of ["(CHM135H1 transfer credit)", "(CHM135H1 transfer)"]) {
      expect(ticked(`CSC207H1, MAT137Y1 84 ${note}`)).toEqual(["CSC207H1", "MAT137Y1", "CHM135H1"]);
    }
  });

  it("lists courses that a student mentions in their own words", () => {
    expect(summary("CSC207H1 84 (previously took STA130H1 70)")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", 70, "passed"],
    ]);
    expect(summary("CSC207H1 84 (previously STA130H1 41)")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", 41, "failed"],
    ]);
    expect(ticked("MAT137Y1 (previously took MAT135H1 and MAT136H1)")).toEqual([
      "MAT137Y1", "MAT135H1", "MAT136H1",
    ]);
    expect(parse("CSC207H1, MAT137Y1 84 (CHM135 transfer)")).toMatchObject({
      courses: [{ code: "CSC207H1" }, { code: "MAT137Y1", grade: 84 }],
      unmatched: ["CHM135"],
    });
  });

  // Courses can come without credits or a grade beside others that have them.
  it.each([
    ["CSC384H1", null, "Winter 2026\tCSC384H1\tIntroduction to Artificial Intelligence\nFall 2025\tEAS263H1\tClassical Japanese Literature\t0.50\t72\tB-"],
    ["CSC384H1", null, "Introduction to Artificial Intelligence\tCSC384H1\nClassical Japanese Literature\tEAS263H1\t0.50\t72\tB-"],
    ["CSC384H1", null, "CSC384H1 Introduction to Artificial Intelligence, EAS263H1 Classical Japanese Literature 0.50 72 B-"],
    ["CSC384H1", null, "CSC384H1 Introduction to Artificial Intelligence; EAS263H1 Classical Japanese Literature (0.50) 72 B-"],
    ["CSC384H1", 84, "CSC384H1 Introduction to Artificial Intelligence 0.50 84 A-, EAS263H1 Classical Japanese Literature 0.50 72 B-"],
  ])("keeps the course after a title without credits: %s, %s", (code, grade, text) => {
    expect(summary(text)).toEqual([
      [code, grade, "passed"],
      ["EAS263H1", 72, "passed"],
    ]);
  });
});

describe("credit/no credit courses", () => {
  // SCCER1040 names SOCB35H3. UTSC: a CR "cannot be used to satisfy program requirements".
  const row = "SOCB35H3\tFoundations of Social Data Science\t0.50\tCR\tCR\tB";

  it("asks before adding a CR, which would also count toward a program", () => {
    expect(parse(row).courses).toEqual([
      { code: "SOCB35H3", grade: null, outcome: "passed", question: "credit-only" },
    ]);
    expect(ticked(row)).toEqual([]);
    expect(isCourseList(parse(row))).toBe(true);
    expect(review(row)).toContain("usually not toward a program");
  });

  it("doesn't ask about a passing mark, or in Engineering, which has no CR option", () => {
    expect(ticked(row.replace("CR\tCR", "78\tB+"))).toEqual(["SOCB35H3"]);
    expect(review(row.replace("CR\tCR", "78\tB+"))).not.toContain("toward a program");
    expect(ticked("PEY400Y1\tProfessional Experience\t1.00\tCR", "APSC")).toEqual(["PEY400Y1"]);
  });

  it("prefers a later attempt with a mark", () => {
    expect(ticked(`${row}\nSOCB35H3\tFoundations of Social Data Science\t0.50\t71\tB-`)).toEqual(["SOCB35H3"]);
    expect(ticked(`SOCB35H3\n${row}`)).toEqual([]);
  });
});

describe("marks without a credit weight between tabs or spaces", () => {
  it.each([
    "CSC207H1,Software Design,0.50,MARK,LETTER,C",
    '"CSC207H1","Software Design","0.50","MARK","LETTER","C"',
    "| CSC207H1 | Software Design | 0.50 | MARK | LETTER | C |",
    "|CSC207H1|Software Design|0.50|MARK|LETTER|C|",
    "CSC207H1 (0.50) MARK",
    "CSC207H1\t0.50\tSoftware Design\tMARK\tLETTER",
    "CSC207H1\tSoftware Design\tMARK\tLETTER\tC",
    "CSC207H1 Software Design MARK LETTER",
    "CSC207H1 Software Design MARK",
    "CSC207H1 LETTER MARK",
    "CSC207H1F MARK",
    "CSC207H1 F LEC0101 MARK",
    "CSC207H1 MARK.4",
    "CSC207H1 MARK, average 72%",
    "CSC207H1\nSoftware Design\nMARK\nLETTER",
    "CSC207H1\nMARK",
    "MARK CSC207H1",
    "CSC207H1 [MARK]",
    "CSC207H1 MARK.",
    "CSC207H1 MARK/100",
    "CSC207H1 MARK/LETTER",
    "CSC207H1 (final MARK)",
    "CSC207H1:0.50:MARK",
    "CSC207H1\tSoftware Design\tMARK\tLEC0101",
    "CSC207H1 Software Design MARK (LEC 0101)",
    "CSC207H1, Software Design, MARK, TUT-0201",
    "CSC207H1 Software Design MARK L0101",
  ])("reads %s", (format) => {
    const fill = (mark: string, letter: string) =>
      format.replace("MARK", mark).replace("LETTER", letter);
    expect(summary(fill("41", "F"))).toEqual([["CSC207H1", 41, "failed"]]);
    expect(summary(fill("84", "A-"))).toEqual([["CSC207H1", 84, "passed"]]);
  });

  it("reads 0.15-credit Engineering rows such as AER303H1", () => {
    expect(summary("AER303H1\tAerospace Laboratory I\t0.15\t41\tF\tC")).toEqual([["AER303H1", 41, "failed"]]);
    expect(summary("ECE191H1\nSeminar\n0.15\nNCR")).toEqual([["ECE191H1", null, "failed"]]);
  });

  it("reads statuses among marks written before their courses", () => {
    expect(summary("84 CSC207H1, LWD STA130H1, NCR MAT137Y1, 41 RLG373H1")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", null, "dropped"],
      ["MAT137Y1", null, "failed"],
      ["RLG373H1", 41, "failed"],
    ]);
  });

  it("doesn't take the numbers of a list with several courses to an item for marks", () => {
    for (const text of [
      "1. CSC207H1, STA130H1 2. MAT137Y1, RLG373H1",
      "CSC207H1, STA130H1 2. MAT137Y1, RLG373H1",
      "9. CSC207H1 Software Design 10. STA130H1 Statistics 11. MAT137Y1, RLG373H1",
    ]) {
      expect(ticked(text)).toEqual(["CSC207H1", "STA130H1", "MAT137Y1", "RLG373H1"]);
    }
    expect(summary("1. CSC207H1 84, STA130H1 41 2. MAT137Y1 5.")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", 41, "failed"],
      ["MAT137Y1", 5, "failed"],
    ]);
    expect(summary("CSC207H1 5. STA130H1 84.")).toEqual([
      ["CSC207H1", 5, "failed"],
      ["STA130H1", 84, "passed"],
    ]);
  });

  it("reads marks written before their courses, but not list numbers", () => {
    expect(summary("84 CSC207H1\n41 STA130H1")).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", 41, "failed"],
    ]);
    expect(summary("11) CSC207H1 12) STA130H1 84")).toEqual([
      ["CSC207H1", null, "passed"],
      ["STA130H1", 84, "passed"],
    ]);
  });

  it("reads marks under 10, but not the credits of a course", () => {
    expect(summary("CSC207H1 5, STA130H1 0, MAT137Y1 1, CSC148H1 84")).toEqual([
      ["CSC207H1", 5, "failed"],
      ["STA130H1", 0, "failed"],
      ["MAT137Y1", null, "passed"],
      ["CSC148H1", 84, "passed"],
    ]);
  });

  it.each([
    "CSC207H1 10/2025",
    "HIS367H1 The British Home Front: Britain in the Second World War, 1939-45",
    "RSM499H1 Corporation 360",
    "ENV237H1 Physics of the Changing Environment A",
    "CSC207H1 Fall 23",
    "MATA31H3 LEC 12",
    "MATA31H3 LEC-12",
    "MATA31H3 Section #12",
    "MATA31H3 (Sec. 12)",
  ])("doesn't take a number or letter in the title or section for a grade: %s", (text) => {
    expect(ticked(text)).toEqual([text.slice(0, 8)]);
    expect(parse(text).courses[0]?.grade).toBeNull();
  });

  it.each([
    "CSC207H1 Oct 12",
    "CSC207H1 Sept. 23, 2024",
    "CSC207H1 (2023 - 24)",
    "CSC207H1 Fall '23",
    "CSC207H1 Fall 23-24",
    "CSC207H1 (grade 12)",
    "CSC207H1 24 seats",
    "CSC207H1 10:00",
  ])("doesn't take a date, a school grade or a count for a mark: %s", (text) => {
    expect(ticked(text)).toEqual(["CSC207H1"]);
    expect(parse(text).courses[0]?.grade).toBeNull();
    expect(ticked(`${text}\nSTA130H1`)).toEqual(["CSC207H1", "STA130H1"]);
  });

  it.each([
    ["CSC207H1 Oct 12 41", 41],
    ["CSC207H1 Dec 41", 41],
    ["CSC207H1 2024 - 41", 41],
    ["CSC207H1 Software Design since 1900 - 17", 17],
    ["CSC207H1 Grade: 12", 12],
    ["CSC207H1 grade 12 F", 12],
    ["CSC207H1 grade 41", 41],
    ["CSC207H1 (final grade 41)", 41],
    ["CSC207H1 LEC 12 41", 41],
    ["CSC207H1 041", 41],
    // A dash with spaces starts another column. The title can be cut short there.
    ["CSC207H1 - first year - 41", 41],
    ["CSC207H1 - Creative Pra - 41", 41],
    ["CSC207H1 - Section - 41", 41],
    ["CSC207H1 First-Year 41", 41],
  ])("still reads the mark in %s", (text, grade) => {
    expect(summary(text)).toEqual([["CSC207H1", grade, "failed"]]);
  });

  it("asks whether an F on its own is the term or the grade", () => {
    for (const text of ["CSC207H1 F, STA130H1 84", "CSC207H1\tSoftware Design\tF\tC\nSTA130H1\t84"]) {
      expect(ticked(text)).toEqual(["STA130H1"]);
      expect(review(text)).toContain("Fall or failed?");
    }
    // Written against the code, or beside other terms, it's the term.
    expect(ticked("CSC207H1F, STA130H1-F")).toEqual(["CSC207H1", "STA130H1"]);
    expect(ticked("CSC207H1 F, STA130H1 S")).toEqual(["CSC207H1", "STA130H1"]);
  });
});

describe("terms beside a mark", () => {
  const ROWS = [
    "CSC207H1\tTERM\tMARK",
    "CSC207H1, TERM, MARK",
    "CSC207H1 TERM MARK",
    "CSC207H1 (TERM): MARK",
    "CSC207H1\tSoftware Design\tTERM\tMARK",
    "CSC207H1,Software Design,TERM,MARK",
    "| CSC207H1 | Software Design | TERM | MARK |",
    "CSC207H1\tSoftware Design\t0.50\tTERM\tMARK",
    "CSC207H1\t0.50\tTERM\tMARK",
    "CSC207H1\tSoftware Design\tTERM\tMARK\t0.50",
    "CSC207H1\nSoftware Design\nTERM\nMARK",
    "CSC207H1\tSoftware Design\tMARK\tTERM",
    "CSC207H1, Software Design, MARK, TERM",
    "CSC207H1 Software Design MARK TERM",
    "CSC207H1 Software Design MARK (TERM)",
    "CSC207H1: Software Design - MARK - TERM",
    "MARK CSC207H1 TERM",
  ];
  const TERMS = [
    "2024 Fall", "Fall 2024", "Fall", "Winter", "Fall/Winter 2024-25", "2024-2025 Fall/Winter",
    "Fall 2024 - Winter 2025", "Winter '25", "F24", "20249", "2024-09", "Dec 2024", "Fall Term 2024",
  ];

  describe.each(ROWS)("in rows like %s", (row) => {
    it.each(TERMS)("reads the result beside %s", (term) => {
      const read = (mark: string) => summary(row.replace("TERM", term).replace("MARK", mark));
      expect(read("41")).toEqual([["CSC207H1", 41, "failed"]]);
      expect(read("84")).toEqual([["CSC207H1", 84, "passed"]]);
      expect(read("NCR")).toEqual([["CSC207H1", null, "failed"]]);
    });
  });

  it.each(["CSC207H1\tFall\t23", "CSC207H1, Fall, 23", "CSC207H1 2024 Fall 23", "CSC207H1 Fall 23%"])(
    "takes a number for the mark in a column of its own or after a year: %s",
    (text) => {
      expect(summary(text)).toEqual([["CSC207H1", 23, "failed"]]);
    },
  );

  it("goes by the other rows when a number could be the year or the mark", () => {
    expect(ticked("CSC207H1 Fall 23\nSTA130H1 Winter 24")).toEqual(["CSC207H1", "STA130H1"]);
    expect(summary("CSC207H1 Fall 23\nSTA130H1 Winter 88")).toEqual([
      ["CSC207H1", 23, "failed"],
      ["STA130H1", 88, "passed"],
    ]);
  });

  it("reads each row of a table with a term column", () => {
    const text = "Course\tTerm\tMark\nCSC207H1\t2024 Fall\t41\nMAT137Y1\t2024 Fall\t88";
    expect(summary(text)).toEqual([
      ["CSC207H1", 41, "failed"],
      ["MAT137Y1", 88, "passed"],
    ]);
    expect(ticked(text)).toEqual(["MAT137Y1"]);
  });
});

describe("short, spaced and unusual codes", () => {
  it("doesn't complete a short code to a course at another campus", () => {
    // ANT341H1 and MAT137Y1 left the St. George timetable, but not the UTM one.
    expect(parse("ANT341 80, HIS285H 75, MAT137")).toEqual({
      courses: [],
      unmatched: ["ANT341", "HIS285H", "MAT137"],
    });
    expect(parse("RLG373 70", "ERIN")).toEqual({ courses: [], unmatched: ["RLG373"] });
  });

  it("completes one at the student's own campus and says so", () => {
    expect(summary("ANT341 80, HIS285H 75", "ERIN")).toEqual([
      ["ANT341H5", 80, "passed"],
      ["HIS285H5", 75, "passed"],
    ]);
    // A fourth letter from A to D is only used at UTSC.
    expect(summary("RLG373 70, CSCA08 81")).toEqual([
      ["RLG373H1", 70, "passed"],
      ["CSCA08H3", 81, "passed"],
    ]);
    // EAS289Y1 was replaced by EAS289H1.
    expect(review("EAS289, CSC207H1")).toContain("completed from this year's timetable");
    expect(review("EAS289H1, CSC207H1")).not.toContain("completed from");
  });

  it("takes a complete code with spaces at its word", () => {
    expect(summary("CSC148H1, CAS 100 H1, 41\nSOC 101 Y1 84\nCHM\u00a0135H1 70")).toEqual([
      ["CSC148H1", null, "passed"],
      ["CAS100H1", 41, "failed"],
      ["SOC101Y1", 84, "passed"],
      ["CHM135H1", 70, "passed"],
    ]);
  });

  it.each(["MAT A31H3", "MAT A31 H3", "MATA 31 H3", "MAT-A31-H3", "MAT A31", "MAT A31H"])(
    "reads the UTSC code %s",
    (code) => {
      expect(summary(`CSC148H1, ${code} 41`)).toEqual([
        ["CSC148H1", null, "passed"],
        ["MATA31H3", 41, "failed"],
      ]);
    },
  );

  it("lists a spaced short code it can't complete", () => {
    const parsed = parse("CSC 108, CSC 148, CAS 100, STA 130 84");
    expect(parsed.courses.map(({ code }) => code)).toEqual(["STA130H1"]);
    expect(parsed.unmatched).toEqual(["CSC108", "CSC148", "CAS100"]);
    // The mark belongs to CSC 148, which can be at either of two campuses.
    expect(summary("CSC207H1, CSC 148 41")).toEqual([["CSC207H1", null, "passed"]]);
    expect(isCourseList(parse("CSC 108, MAT 137"))).toBe(true);
    expect(isCourseList(parse("CSC 108"))).toBe(false);
  });

  it("doesn't read words before a number as codes", () => {
    expect(parse("CSC207H1 84\nmy GPA 350 of the top 100, Philosophy of Mind 41").unmatched).toEqual([]);
  });

  it("splits codes that run together after a section or grade letter", () => {
    expect(ticked("CSC148H1FMAT137Y1YSTA130H1S")).toEqual(["CSC148H1", "MAT137Y1", "STA130H1"]);
    expect(ticked("MATA31H3FCSCA08H3S")).toEqual(["MATA31H3", "CSCA08H3"]);
    expect(summary("CSC148H1\tIntro\t0.50\t84\tA-\tBMAT137Y1\tCalculus\t1.00\t70\tB-")).toEqual([
      ["CSC148H1", 84, "passed"],
      ["MAT137Y1", 70, "passed"],
    ]);
    expect(summary("CSC148H1\tIntro\t0.50\tLWDMAT137Y1\tCalculus\t1.00\t70\tB-")).toEqual([
      ["CSC148H1", null, "dropped"],
      ["MAT137Y1", 70, "passed"],
    ]);
  });

  it("lists a misspelt code instead of making up a course", () => {
    expect(parse("CSC207H1, MAT13Y1, MATH135H5F")).toMatchObject({
      courses: [{ code: "CSC207H1" }],
      unmatched: ["MAT13Y1", "MATH135H5"],
    });
  });

  // The first letter can also be a section or a grade, but not here.
  it.each([
    "BIOL120H1", "CHEM135H1", "STAT130H1", "ECON101H1", "ENGL100H1", "SOCI100H1", "STATS130H1",
    "BIOLA01H3",
    // Without its first letter this is a course, SOC365H1.
    "ASOC365H1",
  ])("lists %s, which has too many letters", (code) => {
    expect(parse(`${code} 84`)).toEqual({ courses: [], unmatched: [code] });
    expect(parse(`CSC207H1 84, ${code} 41`)).toMatchObject({
      courses: [{ code: "CSC207H1", grade: 84 }],
      unmatched: [code],
    });
  });

  it("lists one that is run together with the code before it", () => {
    expect(parse("CSC207H1BIOL120H1")).toMatchObject({
      courses: [{ code: "CSC207H1" }],
      unmatched: ["BIOL120H1"],
    });
  });

  it.each(["CDP1000H\tCDP\t0.50\t85\tA", "MAT1**H1\tMath transfer\t0.50\tCR", "***100\nTransfer\n1.00"])(
    "explains a single unsupported transcript row: %s",
    (row) => {
      expect(isCourseList(parse(row))).toBe(true);
      expect(review(row)).toContain("those credits aren't counted");
      expect(isCourseList(parse(row.split(/\s/)[0]!))).toBe(false);
    },
  );

  it("lists graduate codes and unspecified transfer credit, and ends the row above", () => {
    const text = [
      "CSC207H1\tSoftware Design\t0.50\t84\tA-",
      "CDP1000H\tCombined Degree Program Graduate Course 1\t0.50\t45\tF",
      "STA130H1",
      "CSC2515H\tMachine Learning\t0.50\tNCR",
      "MAT1**H1\tMathematics\t0.50\tCR",
      "***100 Transfer credit 1.00",
    ].join("\n");
    expect(summary(text)).toEqual([
      ["CSC207H1", 84, "passed"],
      ["STA130H1", null, "passed"],
    ]);
    expect(parse(text).unmatched).toEqual(["CDP1000H", "CSC2515H", "MAT1**H1", "***100"]);
    expect(review(text)).toContain("those credits aren't counted");
    // An ordinary transfer credit names the course, so it is read like any other.
    expect(ticked("CHM135H1\tChemistry: Physical Principles\t0.50")).toEqual(["CHM135H1"]);
  });
});

describe("accounting for every result in a pasted row", () => {
  it.each([
    ["41\tF\tB", 41, "failed"],
    ["84 A-\nB", 84, "passed"],
    ["LWD\tB", null, "dropped"],
    ["IPR\tB", null, "in-progress"],
    ["62 C-\nINC", null, "in-progress"],
  ])("keeps the result after a line break at the credits: %s", (result, grade, outcome) => {
    const text = "CSC207H1\tSoftware Design\t0.50\n" + result + "\nSTA130H1 72";
    expect(summary(text)).toEqual([["CSC207H1", grade, outcome], ["STA130H1", 72, "passed"]]);
    expect(ticked(text)).toEqual(grade === 84 ? ["CSC207H1", "STA130H1"] : ["STA130H1"]);
  });

  it.each([
    "Software Design 41 F\t75",
    "Software Design\tMark: 41\tF\t75",
    "Software Design\t0.50\n41 F\n75",
    "Software Design\t0.50\t84\tF",
    "Software Design\t0.50\t84\tA-\t41",
    "Software Design\t41\t84",
    "Software Design\t84\t72",
    "Software Design\tF\t0.50\t75",
    "Software Design\t75\tB\t0.50\t41",
    "Software Design\t0.50\t41F\t75",
    "Software Design\t84/41",
    "F\tB\t0.50\t75",
  ])("shows conflicting results without saving either mark: %s", (body) => {
    const row = "CSC207H1\t" + body;
    const text = row + "\nSTA130H1 84";
    expect(planImport(parse(text).courses, {})).toMatchObject([
      { selectedByDefault: false, grade: null, question: "unclear", rowText: row },
      { selectedByDefault: true, grade: 84 },
    ]);
    expect(review(text)).toContain("Did you pass?");
    expect(review(text)).toContain(row);
    expect(isCourseList(parse(row))).toBe(true);
  });

  it.each([
    "41% CSC207H1, 84% STA130H1",
    '"41","F","CSC207H1","Software Design"\n"84","A-","STA130H1","Statistics"',
    "Mark\tGrade\tCourse\tTitle\n41\tF\tCSC207H1\tSoftware Design\n84\tA-\tSTA130H1\tStatistics",
    "Mark\tCourse\tTitle\n41%\tCSC207H1\tSoftware Design\n84%\tSTA130H1\tStatistics",
    "41\tF\tCSC207H1\tSoftware Design\n84\tA-\tSTA130H1\tStatistics",
  ])("keeps leading results beside their own code: %s", (text) => {
    expect(summary(text)).toEqual([["CSC207H1", 41, "failed"], ["STA130H1", 84, "passed"]]);
    expect(ticked(text)).toEqual(["STA130H1"]);
  });

  it.each(["0", "1", "5", "9"])("keeps a mark of %s before credits and a class average", (mark) => {
    const row = "CSC207H1\tSoftware Design\t" + mark;
    for (const text of [row + "\t0.50", row + "\tF\t0.50\t75", "Code\tTitle\tMark\tCredits\n" + row + "\t0.50"]) {
      const possiblePoints = mark === "0" && text.includes("\tF\t");
      expect(summary(text)).toEqual([["CSC207H1", possiblePoints ? null : Number(mark), "failed"]]);
    }
  });

  it("doesn't borrow a missing leading cell from a previous row", () => {
    const text = "84\tCSC207H1\t41\nSTA130H1";
    expect(ticked(text)).toEqual([]);
    expect(parse(text).courses.every((course) => course.grade === null)).toBe(true);
  });

  it("asks about both courses when a wrapped result has two possible owners", () => {
    const text = "CSC207H1 84\n41 F\nSTA130H1";
    expect(ticked(text)).toEqual([]);
    for (const entry of parse(text).courses) {
      expect(entry).toMatchObject({ grade: null, question: "unclear" });
      expect(entry.rowText).toContain("41 F");
    }
  });

  it("keeps a title number separate even after several wrapped cells", () => {
    const names = new Map([["CSC110Y5", "Foundations of Computer Science 1"]]);
    const row = "CSC110Y5\nF\n0.50\tFoundations of Computer Science 1\n0";
    const [entry] = planImport(parseCourseText(row, names).courses, {});
    expect(entry).toMatchObject({ grade: null, selectedByDefault: false });
  });

  it("uses the average columns even when they precede the student's grade", () => {
    const text = [
      "Code\tTitle\tMark\tGrade\tCredit\tAverage\tAverage Grade",
      "CSC207H1\tSoftware Design\t41\tF\t0.50\t75\tB",
      "STA130H1\tStatistics\tLWD\t\t0.50\t72\tB-",
    ].join("\n");
    expect(summary(text)).toEqual([["CSC207H1", 41, "failed"], ["STA130H1", null, "dropped"]]);
    expect(summary("Code\tAverage\tGrade\tMark\nCSC207H1\t41\tA-\t84")).toEqual([
      ["CSC207H1", 84, "passed"],
    ]);
  });

  it("doesn't treat written statuses as the title", () => {
    expect(ticked("CSC207H1 (failed), MAT137Y1 (in progress), STA130H1 84")).toEqual(["STA130H1"]);
    for (const status of ["In Progress", "Withdrawn", "Dropped", "Incomplete", "In-Progress"]) {
      expect(ticked("Code\tCredits\tStatus\nCSC207H1\t0.50\t" + status)).toEqual([]);
    }
    expect(ticked("CSC207H1 Passed")).toEqual(["CSC207H1"]);
  });

  it("distinguishes an F under Term from one under Grade", () => {
    const text = "Code\tTitle\tCredits\tTerm\tMark\tGrade\n" +
      "CSC207H1\tSoftware Design\t0.50\tF\t84\tA-\nSTA130H1\tStatistics\t0.50\tS\t72\tB-";
    expect(ticked(text)).toEqual(["CSC207H1", "STA130H1"]);
    expect(ticked(text.replace("84\tA-", "84\tF"))).toEqual(["STA130H1"]);
    expect(parse("CSC207H1\tSoftware Design\t0.50\tF\t84").courses[0]?.outcome).not.toBe("failed");
  });

  it("checks the cut title against the catalog before treating Cr as credit", () => {
    const titles = new Map([["ACT240H1", "Mathematics of Investment & Credit"]]);
    expect(parseCourseText("ACT240H1\tMathematics of Investment & Cr\t84\tA-\tB", titles).courses)
      .toEqual([{ code: "ACT240H1", grade: 84, outcome: "passed" }]);
    expect(ticked("ACT240H1\tMathematics of Investment\tCR")).toEqual([]);
  });

  it("applies the Engineering CR rule to a leading result", () => {
    const text = "CR CIV100H1, 84 APS105H1";
    expect(ticked(text, "APSC")).toEqual(["CIV100H1", "APS105H1"]);
    expect(ticked(text)).toEqual(["APS105H1"]);
  });

  it("keeps an explicit zero mark and leaves possible grade points ungraded", () => {
    const row = "CSC207H1\tSoftware Design\t0.50\t0\tF";
    expect(summary("Course\tTitle\tCredits\tMark\tGrade\n" + row)).toEqual([["CSC207H1", 0, "failed"]]);
    expect(summary(row)).toEqual([["CSC207H1", null, "failed"]]);
  });
});

it("never selects a non-pass or moves marks across shuffled columns and line breaks", () => {
  const titles = new Map([
    ["CSC207H1", "Software Design"],
    ["DRE420H5", "Senior Seminar 1"],
    ["SLA236H1", "Polish Culture in 10 Images"],
    ["JRE420H1", "People Management and Organizational Behaviour"],
    ["ENV237H1", "Physics of the Changing Environment A"],
  ]);
  let seed = 148;
  function random(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  }
  function shuffle<T>(values: T[]) {
    for (let i = values.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [values[i], values[j]] = [values[j]!, values[i]!];
    }
    return values;
  }

  for (let trial = 0; trial < 300; trial++) {
    const columns = shuffle(["Code", "Title", "Mark", "Grade", "Credits", "Average", "Average Grade"]);
    const failure = ["41", "5", "0", "NCR", "IPR", "LWD", "In Progress", "Incomplete"][random(8)]!;
    const expected = new Map<string, number | null>();
    const rows = shuffle([...titles]).slice(0, 3).map(([code, title], i) => {
      const mark = [failure, "84", "73"][i]!;
      expected.set(code, Number.isNaN(Number(mark)) ? null : Number(mark));
      const fields: Record<string, string> = {
        Code: code, Title: title, Mark: mark, Grade: ["F", "A-", "B"][i]!,
        Credits: "0.50", Average: "75", "Average Grade": "B",
      };
      if (expected.get(code) === null) fields.Grade = "";
      return columns.map((column, index) =>
        (index ? (random(3) ? "\t" : "\n") : "") + fields[column],
      ).join("");
    });
    if (trial % 2) rows.unshift(columns.join("\t"));
    const text = rows.join("\n");
    const entries = planImport(parseCourseText(text, titles).courses, {});
    expect(entries.map((entry) => entry.code), text).toEqual([...expected.keys()]);
    for (const entry of entries) {
      const mark = expected.get(entry.code) ?? 0;
      if (mark < 50) expect(entry.selectedByDefault, text).toBe(false);
      if (entry.grade !== null) expect(entry.grade, text).toBe(expected.get(entry.code));
      if (trial % 2 && mark >= 50) expect(entry.grade, text).toBe(mark);
    }
  }
});

describe("wrapped catalogue titles", () => {
  const titles = new Map([
    ["SOC365H1", "Gender Relations (formerly SOC365Y1)"],
    ["APS064H1", "Introduction to Chemistry from a Materials Perspective (APS164 Transfer)"],
    ["APS164H1", "Introductory Chemistry from a Materials Perspective"],
  ]);
  it("handles a transfer title before the catalogue loads without masking a real second row", () => {
    const text = "APS064H1\tIntroduction to Chemistry from a Materials Perspective\n(APS164 Transfer)\t0.50\t41\tF";
    expect(parseCourseText(text, new Map()).courses).toEqual([{ code: "APS064H1", grade: 41, outcome: "failed" }]);
    expect(ticked("APS064H1\tLWD\n(APS164 Transfer)\t0.50\t84\tA-")).toEqual(["APS164H1"]);
  });

  it.each(["41\tF", "\tLWD", "84\tA-"])("keeps %s on its row at every word boundary", (mark) => {
    for (const [code, title] of titles) {
      const row = (name: string) => code + "\t" + name + "\t0.50\t" + mark + "\tB\nSTA130H1\tStatistics\t0.50\t84\tA-\tB";
      const baseline = parseCourseText(row(title), titles);
      expect(baseline.courses.map(c => c.code)).toEqual([code, "STA130H1"]);
      for (const space of title.matchAll(/ /g)) {
        const wrapped = title.slice(0, space.index) + "\n" + title.slice(space.index + 1);
        expect(parseCourseText(row(wrapped), titles), wrapped).toEqual(baseline);
      }
    }
  });
});

describe("declared result columns", () => {
  it.each(["0.00", "0.0", "0"])("never treats a result of %s as credit weight", (zero) => {
    for (const column of ["Grade Points", "Final Mark", "Final Grade", "Mark"]) {
      const points = column === "Grade Points";
      const text = [
        ["Course", "Title", column, "Credits"],
        ["CSCA08H3", "Introduction to Computer Science I", zero, "0.50"],
        ["MATA31H3", "Calculus I for Mathematical Sciences", points ? "3.70" : "84.00", "0.50"],
      ].map(row => row.join("\t")).join("\n");
      expect(summary(text), column).toEqual([
        ["CSCA08H3", points ? null : 0, "failed"],
        ["MATA31H3", points ? null : 84, "passed"],
      ]);
      expect(ticked(text)).toEqual(["MATA31H3"]);
    }
  });

  it("keeps points separate from percentages, weights and contradictory results", () => {
    const header = "Course\tCredits\tGrade Points\tFinal Mark\n";
    expect(summary(header + "MAT137Y1\t1.00\t1.00\t54.00")).toEqual([["MAT137Y1", 54, "passed"]]);
    expect(ticked(header + "MAT137Y1\t1.00\t0.00\t84.00")).toEqual([]);
    expect(ticked(header + "MAT137Y1\t1.00\t3.70\t0.00")).toEqual([]);
    expect(ticked(header + "MAT137Y1\t1.00\t12.50\t")).toEqual([]);
    expect(ticked("Course\tCredits\tFinal Mark\nCSC207H1\t0.00\t75")).toEqual(["CSC207H1"]);
  });
});
