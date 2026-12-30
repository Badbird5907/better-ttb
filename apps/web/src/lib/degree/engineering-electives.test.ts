import { readFileSync } from "node:fs";
import { evaluateProgram, type Course, type ProgramCatalog } from "@better-ttb/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ProgramCard } from "@/components/degree/program-card";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as inProgress from "@/lib/degree/in-progress";
import * as completedStore from "@/stores/completed-courses";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { engineeringCategory, engineeringCourseWeight } from "./projection";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function offering(code: string, tags: string[], changes: Partial<Course> = {}): Course {
  return {
    code, sectionCode: "F", minCredit: 0.5, maxCredit: 0.5,
    breadths: [{ org: { code: "APSC" }, breadthTypes: tags.map((code) => ({ kind: "ELECTIVE", code })) }],
    ...changes,
  } as Course;
}

// 2026–27 Engineering elective tags on the timetable's Arts & Science and APSC offerings.
const tagged = ["HPS100H1", "HPS200H1", "PHL275H1", "ECO101H1", "JRE300H1"];
const offerings = tagged.map((code, i) => offering(code, i < 3 ? ["CS", "HSS"] : ["CS"]));
const graph = buildRequisiteGraph([...offerings, offering("ECE355H1", [])]);

function plan(id: string, codes: string[], checked: string[] = [], timetable = graph) {
  const program = catalog.programs.find((p) => p.id === id)!;
  const weight = engineeringCourseWeight(program, timetable);
  const completed = Object.fromEntries(codes.map((code) => [code, weight(code)]));
  const before = evaluateProgram(program, completed, new Set());
  const checks = new Set(checked.map((key) => before.clauses[key]!.overrideKey));
  const result = evaluateProgram(program, completed, checks, { engineeringCategory: engineeringCategory(timetable) });
  const used = Object.values(result.clauses).flatMap((c) => c.matchedCourses);
  expect(new Set(used).size).toBe(used.length);
  return result;
}

describe("AEESCBASEA — any 400 or 500 level technical course offered in Engineering", () => {
  const base = ["AER407H1", "AER506H1", "AER406H1", "AER503H1", "ESC499H1"];
  it.each([
    ["CIV416H1", "CIV313H1"],
    ["CIV514H1", "CIV209H1"],
    ["CIV510H1", "CME210H1"],
  ])("uses Civil's paired term list for %s and leaves prerequisites for confirmation", (course, prerequisite) => {
    const codes = [...base, course, prerequisite];
    const rows = plan("AEESCBASEA", codes, ["5.0"]).clauses;
    expect(rows["4.0"]).toMatchObject({ status: "met", earnedCredits: 3 });
    expect(rows["4.0"]!.matchedCourses).toContain(course);
    expect(plan("AEESCBASEA", [...base, course]).clauses["5.0"]!.status).toBe("unknown");
  });

  it("keeps Fall and Winter separate and rejects lower-level and unlisted courses", () => {
    const fallFull = [...base, "AER525H1"].filter((code) => code !== "AER503H1");
    expect(plan("AEESCBASEA", [...fallFull, "CIV510H1"]).clauses["4.0"]!.status).toBe("met");
    for (const code of ["CIV416H1", "CIV300H1", "CIV498H1"])
      expect(plan("AEESCBASEA", [...fallFull, code]).clauses["4.0"]!.status).toBe("partial");
  });
});

describe("One free elective may be an ECE course or a non-technical (CS/HSS) course", () => {
  it.each([
    ["AECPEBASC", "ECE334H1"],
    ["AEELEBASC", "ECE314H1"],
  ])("%s keeps the kernel course for breadth and uses the fifth CS/HSS course", (id, kernel) => {
    const result = plan(id, [...tagged, kernel], ["6.6"]);
    expect(result.earnedCredits).toBe(3);
    expect(result.clauses["6.1"]!.matchedCourses).toEqual([kernel]);
    expect(result.clauses["6.5"]).toMatchObject({
      status: "met", earnedCredits: 0.5, matchedCourses: ["JRE300H1"],
    });
    expect(result.clauses["6.6"]!.matchedCourses).toHaveLength(4);
  });

  it.each(["AECPEBASC", "AEELEBASC"])("%s reserves four separate courses even with a saved check", (id) => {
    const done = plan(id, tagged, ["6.6"]);
    expect(done.clauses["6.5"]).toMatchObject({ status: "met", earnedCredits: 0.5, manual: false });
    expect(done.clauses["6.6"]).toMatchObject({ manual: true, earnedCredits: 2 });
    expect(done.clauses["6.6"]!.matchedCourses).toHaveLength(4);
    expect(done.earnedCredits).toBe(2.5);
    expect(plan(id, [...tagged].reverse(), ["6.6"])).toEqual(done);
    expect(plan(id, tagged).clauses["6.6"]!.status).toBe("unknown");
    expect(plan(id, tagged.slice(1), ["6.6"]).clauses["6.5"]!.status).toBe("unknown");
    expect(plan(id, tagged, ["6.6"], buildRequisiteGraph([])).clauses["6.5"]!.status).toBe("unknown");
    expect(plan(id, [...tagged, "ECE355H1"]).clauses["6.5"]!.matchedCourses).toEqual(["ECE355H1"]);
  });

  it("needs two HSS courses and does not reuse the tagged ECE472H1 core", () => {
    const codes = [...tagged.slice(2), "ECO102H1", "ECE472H1"];
    const timetable = buildRequisiteGraph([...offerings, offering("ECO102H1", ["CS"]), offering("ECE472H1", ["CS"])]);
    for (const extra of [[], ["HPS100H1"], ["HPS200H1"]]) {
      const rows = plan("AECPEBASC", [...codes, ...extra], [], timetable).clauses;
      expect(rows["4.0"]!.matchedCourses).toEqual(["ECE472H1"]);
      expect(rows["6.5"]!.status).toBe(extra.length ? "met" : "unknown");
    }
    const oneHss = buildRequisiteGraph([...offerings, offering("ECO102H1", ["CS"]), offering("JRE410H1", ["CS"])]);
    expect(plan("AECPEBASC", [...codes, "JRE410H1"], ["6.6"], oneHss).clauses["6.5"]!.status).toBe("unknown");
  });
});

describe("Engineering Complementary Studies and HSS totals", () => {
  it("AECHEBASC shows four electives including three HSS without inferring Years 3 and 4", () => {
    const row = plan("AECHEBASC", tagged.slice(0, 4)).clauses["8.2"]!;
    expect(row).toMatchObject({ status: "unknown", earnedCredits: 2, requiredCredits: 2 });
    expect(row.evidence?.text).toContain("1.5 HSS");
    expect(row.matchedCourses).toHaveLength(4);
  });

  it("requires consistent APSC elective tags and known positive weights", () => {
    const other = { org: { code: "ARTSC" }, breadthTypes: [{ kind: "ELECTIVE", code: "CS" }] };
    const courses = [
      offering("ECO101H1", ["CS"]), offering("ECO101H1", [], { sectionCode: "S" }),
      offering("JRE300H1", ["CS"], { minCredit: 0, maxCredit: 0 }),
      offering("PHL275H1", ["HSS"], { minCredit: 0 }),
      offering("HPS100H1", [], { breadths: [other] }), offering("HPS200H1", ["NSC"]),
    ];
    const row = plan("AECHEBASC", tagged, [], buildRequisiteGraph(courses)).clauses["8.2"]!;
    expect(row).toMatchObject({ status: "unknown", earnedCredits: 0, matchedCourses: [] });
  });

  it("AEESCBASE counts the stated 0.5 HSS credit from ESC203H1 once", () => {
    const result = plan("AEESCBASE", ["ESC203H1", "PHL275H1"]);
    expect(result.earnedCredits).toBe(1);
    expect(result.clauses["3.5"]!.matchedCourses).toEqual(["PHL275H1"]);
    expect(result.clauses["4.0"]!.status).toBe("met");
    expect(result.clauses["4.0"]!.evidence?.text).toContain("1 HSS");
    expect(plan("AEESCBASE", ["ESC203H1", "ECO101H1"]).clauses["4.0"]!.status).toBe("unknown");
    expect(plan("AEESCBASE", ["ESC203H1", "ECO101H1"]).clauses["4.0"]!.evidence?.text).toContain("0.5 HSS");
  });

  it("AECIVBASC counts the named CME259H1 core toward HSS but never as another elective", () => {
    const result = plan("AECIVBASC", ["CME259H1", "PHL275H1", "ECO101H1", "HPS100H1"]);
    expect(result.earnedCredits).toBe(2);
    expect(result.clauses["9.0"]!.evidence?.text).toContain("2 CS/HSS credits, including 1.5 HSS");
    for (const key of ["5.5", "6.2", "7.2"])
      expect(result.clauses[key]).toMatchObject({ earnedCredits: 0.5, status: "unknown" });
  });

  it("counts Mineral's CME259H1 as HSS once, leaving its three elective slots for other courses", () => {
    const result = plan("AELMEBASC", ["CME259H1", "PHL275H1", "ECO101H1", "HPS100H1"]);
    expect(result.earnedCredits).toBe(2);
    expect(result.clauses["8.0"]!.evidence?.text).toContain("2 CS/HSS credits, including 1.5 HSS");
    for (const key of ["5.5", "8.2"]) expect(result.clauses[key]!.matchedCourses).not.toContain("CME259H1");
  });

  it("keeps the Year 2 Engineering Science core out of the major's Year 3 and 4 slots", () => {
    const timetable = buildRequisiteGraph([...offerings, offering("ESC203H1", ["CS", "HSS"])]);
    const result = plan("AEESCBASEL", ["ESC203H1", "ECO101H1"], [], timetable);
    expect(result.clauses["2.3"]!.matchedCourses).toEqual(["ECO101H1"]);
    expect(result.clauses["3.0"]!.evidence?.text).toContain("ESC203H1 (HSS)");
    expect(result.clauses["3.0"]!.status).toBe("unknown");
  });

  it.each([
    ["AEESCBASEA", 1], ["AEESCBASEF", 1], ["AEESCBASEJ", 0.5], ["AEESCBASEL", 1],
    ["AEESCBASEP", 1], ["AEESCBASER", 1], ["AEESCBASET", 1], ["AEESCBASEV", 1],
    ["AEESCBASEZ", 1], ["AEINDBASC", 1.5], ["AELMEBASC", 1.5], ["AEMMSBASC", 2],
  ] as const)("%s reserves only its CS slots and leaves placement and approval manual", (id, credits) => {
    const result = plan(id, tagged);
    expect(result.earnedCredits).toBe(credits);
    expect(result.metClauses).toBe(0);
    expect(Object.values(result.clauses).filter((c) => c.earnedCredits).every((c) => c.status === "unknown")).toBe(true);
  });
});

describe("Maximum of four 300- or 400-series CSC courses", () => {
  it.each([
    ["AEESCBASEL", "3.2"], ["AEESCBASER", "3.1"], ["AEESCBASEZ", "4.2"],
  ])("%s warns even when the fifth course earns no elective credit", (id, key) => {
    const four = ["CSC401H1", "CSC413H1", "CSC420H1", "CSC485H1"];
    const atLimit = plan(id, [...four, "CSC263H1", "CSC420H1", "CSC401H5", "CSCD01H3"]).clauses[key]!;
    expect(atLimit.status).toBe("unknown");
    expect(atLimit.evidence).toMatchObject({ warning: false, text: expect.stringContaining("4 CSC courses") });
    const five = [...four, "CSC486H1"];
    const over = plan(id, five);
    expect(over.clauses[key]!.matchedCourses).toEqual([]);
    expect(over.clauses[key]!.evidence).toMatchObject({ warning: true, text: expect.stringContaining("5 CSC courses") });
    expect(over.clauses[key]!.evidence?.text).toContain("CSC486H1");
    expect(plan(id, five, [key]).clauses[key]).toMatchObject({ manual: true, evidence: { warning: true } });
  });
});

it("shows the Engineering tags, pinned credit and CSC warning on the Machine Intelligence card", () => {
  const program = catalog.programs.find((p) => p.id === "AEESCBASEL")!;
  const initial = completedStore.useCompletedCoursesStore.getInitialState();
  const courses = { PHL275H1: 80, CSC401H1: 83, CSC413H1: 72, CSC420H1: 79, CSC485H1: 85, CSC486H1: 87 };
  const completed = vi.spyOn(completedStore, "useCompletedCoursesStore")
    .mockImplementation((select) => select({ ...initial, courses }));
  const pinned = vi.spyOn(inProgress, "useInProgressCourseCodes").mockReturnValue(["ECO101H1"]);
  try {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null,
      createElement(ProgramCard, { program, graph, defaultExpanded: true, onOpenCourse: () => {} }),
    ));
    expect(html).toContain("PHL275H1 (HSS)");
    expect(html).toContain("+0.5 cr in progress");
    expect(html).toContain("Over limit");
    expect(html).toContain("5 CSC courses");
  } finally {
    completed.mockRestore();
    pinned.mockRestore();
  }
});
