import { readFileSync } from "node:fs";
import {
  evaluateProgram,
  type Course,
  type ProgramCatalog,
  type ProgramProgress,
  type SectionCode,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, type RequisiteGraph } from "@/lib/requisites/graph";

import { buildCurriculumPlan, programElectiveCodes } from "./engineering-plan";
import { engineeringCourseWeight } from "./projection";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const found = catalog.programs.find((p) => p.id === id);
  if (!found?.completion) throw new Error(`Missing curriculum for ${id}`);
  return found;
}

/** Courses weighed the way the program card weighs them. None is offered unless the graph has it. */
function progress(id: string, courses: string[], graph: RequisiteGraph | null = null) {
  const weight = engineeringCourseWeight(program(id), graph);
  return evaluateProgram(
    program(id),
    Object.fromEntries(courses.map((code) => [code, weight(code)])),
    new Set(),
  );
}

/** The clause whose text starts with `start`, and how far along it is. */
function clause(id: string, start: string, evaluated: ProgramProgress = progress(id, [])) {
  for (const [s, { label, clauses }] of program(id).completion!.sections.entries()) {
    const c = clauses.findIndex((entry) => entry.text.startsWith(start));
    if (c >= 0) return { ...clauses[c]!, label, progress: evaluated.clauses[`${s}.${c}`] };
  }
  throw new Error(`No clause in ${id} starts with ${start}`);
}

/** The status of each named row when a student has all of these courses. */
function statuses(id: string, starts: string[], courses: string[]) {
  const evaluated = progress(id, courses);
  return starts.map((start) => clause(id, start, evaluated).progress!.status);
}

/** How far these courses alone take the clause that starts with `start`. */
function check(id: string, start: string, courses: string[]) {
  return clause(id, start, progress(id, courses)).progress!;
}

function section(id: string, label: string) {
  return program(id).completion!.sections.find((s) => s.label?.startsWith(label))!;
}

describe("Engineering credit weights", () => {
  // AECERCOM: "minimum of 3 courses from the list outlined below"; TEP320H1 and
  // TEP449H1 are listed at 0.50 but don't run in 2026-27.
  it.each([
    ["AECERCOM", ["TEP320H1", "TEP324H1", "TEP449H1"], 1.5],
    ["AECERLEAD", ["TEP448H1", "TEP449H1", "TEP322H1"], 1.5],
    ["AECERFORE", ["APS441H1", "MIE304H1"], 1],
    ["AECERNUC", ["CHE568H1", "AER507H1"], 1],
    ["AECERPHEN", ["APS470H1", "HST209H1", "CIV577H1"], 1.5],
  ])("counts %s options that have no current offering", (id, courses, credits) => {
    expect(progress(id, courses).earnedCredits).toBe(credits);
  });

  it("uses the clause for a choice that has no weight of its own", () => {
    // "Students are able to substitute MAT186H1 with the online calculus course APS162H1."
    expect(clause("AEINDBASC", "MAT186H1", progress("AEINDBASC", ["APS162H1"])).progress).toMatchObject({
      status: "met",
      earnedCredits: 0.5,
    });
    // AEMINADVM lists CHE488H1 in prose only.
    expect(progress("AEMINADVM", ["CHE488H1"]).earnedCredits).toBe(0.5);
  });

  it("prefers this year's offering and never guesses a weight for an unlisted course", () => {
    const graph = buildRequisiteGraph([
      { code: "TEP320H1", maxCredit: 0.25, sectionCode: "F" } as Course,
    ]);
    expect(engineeringCourseWeight(program("AECERCOM"), graph)("TEP320H1")).toBe(0.25);
    expect(engineeringCourseWeight(program("AECERCOM"), null)("CSC108H1")).toBe(0);
    // A required row still outranks its offering.
    expect(engineeringCourseWeight(program("AECIVBASC"), null)("CIV201H1")).toBe(0.2);
  });
});

describe("Engineering course options", () => {
  it("accepts a course under its former code, but only once", () => {
    // AECERGLOB: "CDN268H1 (formerly UNI268H1)", "ANT204H1 (formerly ANT204Y1)"
    for (const code of ["CDN268H1", "UNI268H1", "ANT204Y1"])
      expect(check("AECERGLOB", "Choose one of:", [code])).toMatchObject({
        status: "met",
        earnedCredits: 0.5,
      });
    // AEMINENV: "GGR223H1 (formerly GGR222H1)"
    expect(check("AEMINENV", "One (1) courses", ["GGR222H1"]).status).toBe("met");
    // AEMINENR: "GGR347H1 (formerly JGE347H1)" is one of four electives.
    expect(check("AEMINENR", "Four (4) other electives", ["JGE347H1"]).earnedCredits).toBe(0.5);
    // AEESCBASEF: "RSM434H1: Financial Trading Strategies (formerly RSM412H1)" is one elective, not two.
    expect(check("AEESCBASEF", "Four (4)", ["RSM434H1", "RSM412H1"]).earnedCredits).toBe(0.5);
    // Taking a course under any other code still doesn't count.
    expect(check("AECERGLOB", "Choose one of:", ["ANT207H1"]).status).toBe("unmet");
    // Lists with a minimum from one half: GGR347H1 (formerly JGE347H1), GGR348H1 (formerly JGE348H1).
    const four = "Four (4) other electives";
    expect(check("AEMINENR", four, ["GGR347H1", "JGE347H1"]).earnedCredits).toBe(0.5);
    expect(check("AEMINENR", four, ["GGR348H1", "JGE348H1"]).earnedCredits).toBe(0.5);
    expect(check("AEMINENR", four, ["GGR347H1", "JGE348H1"]).earnedCredits).toBe(1);
    // AEMINBIO: "PHL281H1 (formerly PHL281Y1)"
    expect(check("AEMINBIO", "At least one of: BME440H1", ["PHL281H1", "PHL281Y1"]).earnedCredits).toBe(0.5);
  });

  it("asks for one elective fewer beside a full-year capstone", () => {
    // AEESCBASER Year 4: "Two (2) ECE Electives and Two (2) ECE or Technical Electives … and one of:
    // BME498Y1 (1.00), ESC472H1 (0.50)"; "Students who choose to take BME498Y1Y will take only one
    // (1) ECE or Technical Elective."
    const judge = (...courses: string[]) => check("AEESCBASER", "Two (2) ECE Electives", courses);
    const ece = ["ECE427H1", "ECE435H1", "ECE417H1"];
    expect(judge("BME498Y1", ...ece)).toMatchObject({ status: "met", earnedCredits: 2.5 });
    expect(judge("BME498Y1", ...ece.slice(1)).status).toBe("partial");
    expect(judge("ESC472H1", ...ece)).toMatchObject({ status: "partial", earnedCredits: 2 });
    expect(judge("ESC472H1", ...ece, "AER507H1").status).toBe("met");
    // Two must be ECE electives either way.
    expect(judge("BME498Y1", ece[0]!, "AER507H1", "APS360H1").status).toBe("partial");
    expect(judge("ESC472H1", ece[0]!, "AER507H1", "APS360H1", "MAT301H1").status).toBe("partial");
    // Either capstone counts before any elective does, and the electives before either capstone.
    expect(judge("BME498Y1")).toMatchObject({ status: "partial", earnedCredits: 1 });
    expect(judge("ESC472H1")).toMatchObject({ status: "partial", earnedCredits: 0.5 });
    expect(judge(...ece)).toMatchObject({ status: "partial", earnedCredits: 1.5 });
  });

  it("gives a full-year thesis the place of two electives", () => {
    // AEMMSBASC prints five elective rows at 0.50 and lists "MSE491Y1: Research Thesis" at 1.00.
    const id = "AEMMSBASC";
    const rows = (...courses: string[]) => {
      const { sections } = program(id).completion!;
      const { clauses } = progress(id, ["MSE401H1", ...courses]);
      return sections.flatMap((s, i) =>
        s.clauses.flatMap((c, k) =>
          !c.advisory && /Technical Elective/.test(c.text) && c.req?.kind !== "text" ? clauses[`${i}.${k}`]!.status : [],
        ),
      );
    };
    // The four rows of electives, and "at least two of which must be from the 400-/500- level".
    const all = ["met", "met", "met", "met", "met"];
    expect(rows("MSE491Y1", "BME331H1", "CHE353H1", "CHE354H1")).toEqual(all);
    expect(rows("MSE438H1", "MSE459H1", "BME331H1", "CHE353H1", "CHE354H1")).toEqual(all);
    expect(rows("MSE491Y1", "BME331H1", "CHE353H1")).toEqual(["met", "met", "met", "unmet", "met"]);
    expect(rows("MSE438H1", "BME331H1", "CHE353H1", "CHE354H1", "MSE343H1").at(-1)).toBe("partial");
  });

  it.each([
    // Two in each term. CME499Y1 (Individual Project) is printed in both lists.
    ["AECIVBASC", ["CIV416H1", "CIV420H1", "CIV510H1", "CIV516H1"], ["CIV416H1", "CIV510H1", "CME499Y1"]],
    // Three in each term, with MIE498Y1 (Research Thesis) in both.
    [
      "AEINDBASC",
      ["APS502H1", "ECE381H1", "MIE435H1", "BME466H1", "MIE424H1", "MIE457H1"],
      ["APS502H1", "ECE381H1", "BME466H1", "MIE424H1", "MIE498Y1"],
    ],
    // "Three courses in" each term, with ESC499Y1 (Thesis) in both.
    [
      "AEESCBASEA",
      ["AER407H1", "AER506H1", "AER507H1", "AER406H1", "AER503H1", "ROB521H1"],
      ["AER407H1", "AER506H1", "AER406H1", "AER503H1", "ESC499Y1"],
    ],
  ])("lets the full-year thesis take one place in each term of %s", (id, halves, thesis) => {
    const start = "Fall: ";
    expect(check(id, start, halves).status).toBe("met");
    expect(check(id, start, thesis).status).toBe("met");
    // One course short either way, or too many from one term.
    expect(check(id, start, halves.slice(1)).status).toBe("partial");
    expect(check(id, start, thesis.slice(1)).status).toBe("partial");
    expect(check(id, start, halves.slice(0, halves.length / 2)).status).toBe("partial");
  });

  it("counts a required course that isn't offered this year", () => {
    // AEMMSBASC: "MSE318H1 (not offered in 2026-2027)"
    expect(check("AEMMSBASC", "MSE318H1", ["MSE318H1"])).toMatchObject({
      status: "met",
      earnedCredits: 0.5,
    });
    expect(check("AEMMSBASC", "MSE318H1", []).status).toBe("unmet");
  });

  it("keeps an approval option beside the courses the calendar names", () => {
    // AECERCYSE: "Relevant capstone or thesis project or (H or Y) with approval of Director"
    const start = "Choose two: APS360H1";
    expect(check("AECERCYSE", start, ["APS360H1", "ECE568H1"]).status).toBe("met");
    expect(JSON.stringify(clause("AECERCYSE", start).req)).toContain("approval of Director");
    expect(check("AECERCYSE", start, ["APS360H1", "ECE496Y1"]).status).toBe("partial");
    // "Only one of ECE345, ECE358, CSC263 and MIE245 may be taken as they are exclusions."
    expect(check("AECERCYSE", start, ["ECE345H1", "MIE245H1"]).status).toBe("partial");
    expect(check("AECERCYSE", start, ["ECE345H1", "ECE361H1"]).status).toBe("met");
  });

  it("names both the course and the way around it", () => {
    // AEESCBASEF: "Students may take a half-year thesis ESC499H1 and an additional 0.5
    // credit from the electives list instead of a full-year thesis ESC499Y1."
    expect(clause("AEESCBASEF", "ESC499Y1: Thesis. Students may take a half-year").credits).toBe(1);
    expect(check("AEESCBASEF", "ESC499Y1", ["ESC499Y1"]).status).toBe("met");
    expect(check("AEESCBASEF", "ESC499Y1", ["ESC499H1"]).status).toBe("partial");
    // AEESCBASER: "students may substitute with a half-year thesis and an ECE or Technical Elective"
    expect(check("AEESCBASER", "ESC499Y1", ["ESC499H1"])).toMatchObject({ status: "partial", earnedCredits: 0.5 });
    expect(check("AEESCBASER", "ESC499Y1", ["ECE427H1"]).status).toBe("unmet");
    // AEMINBME: "BME205H1 can replace CHE353H1" for some transfer students only.
    expect(check("AEMINBME", "CHE353H1 - ", ["CHE353H1"]).status).toBe("met");
    expect(check("AEMINBME", "CHE353H1 - ", ["BME205H1"]).status).toBe("partial");
    // AEESCBASEJ: "Students who completed CIV301H1 … take a technical elective in place of CIV401H1."
    expect(check("AEESCBASEJ", "CIV401H1", ["CIV401H1"]).status).toBe("met");
    expect(check("AEESCBASEJ", "CIV401H1", ["CIV301H1"]).status).not.toBe("met");
    // AEESCBASER: students from before Fall 2025 take an elective "in place of CHE374H1", so
    // CHE374H1 alone doesn't say which rule applies.
    expect(check("AEESCBASER", "CHE374H1", ["CHE374H1"]).status).toBe("partial");
  });

  it.each(["AECPEBASC", "AEELEBASC"])("limits who can use BME498Y1 as the %s capstone", (id) => {
    // "only students registered in the Biomedical Engineering minor are eligible for BME498Y1"
    expect(check(id, "CAPSTONE", ["ECE496Y1"]).status).toBe("met");
    expect(check(id, "CAPSTONE", ["APS490Y1"]).status).toBe("met");
    expect(check(id, "CAPSTONE", ["BME498Y1"]).status).toBe("partial");
  });
});

describe("Engineering electives", () => {
  // Four electives, "at least two must be from the Advanced category".
  it.each([
    ["AEMINRAM", ["AER301H1", "APS360H1", "BME350H1"], ["AER407H1", "CSC384H1"]],
    ["AEMINENR", ["APS380H1", "CME259H1", "CHE260H1"], ["AER507H1", "APS510H1"]],
    ["AEMINENV", ["CHM210H1", "CIV300H1", "CIV375H1"], ["CHE565H1", "CIV531H1"]],
    ["AEMINNANO", ["ECE335H1", "BME346H1", "ECE330H1"], ["CHE562H1", "CHM338H1"]],
  ])("checks the %s electives and their Advanced minimum", (id, introductory, advanced) => {
    const start = id === "AEMINNANO" ? "Four other courses" : "Four (4) other electives";
    const [first, second] = advanced;
    expect(check(id, start, [...introductory.slice(1), ...advanced]).status).toBe("met");
    expect(check(id, start, [...introductory, first!])).toMatchObject({
      status: "partial",
      earnedCredits: 1.5,
    });
    expect(check(id, start, [introductory[0]!, first!, second!]).status).toBe("partial");
  });

  it("applies the other minors' list minimums", () => {
    // AEMINGLOB: "at least 1.0 FCE must come from List A"
    const listB = ["ANT204H1", "CDN268H1", "ENV333H1"];
    // Stated amounts go in a note, where they can't be read as one more thing to complete.
    const text = clause("AEMINGLOB", "Choose 2.0 FCE").text;
    const { clauses } = section("AEMINGLOB", "Course requirements");
    expect(clauses.filter((c) => c.text === text).map((c) => c.advisory)).toEqual([false, true]);
    expect(check("AEMINGLOB", "Choose 2.0 FCE", ["APS420H1", "APS510H1", ...listB.slice(1)]).status).toBe("met");
    expect(check("AEMINGLOB", "Choose 2.0 FCE", ["APS420H1", ...listB]).status).toBe("partial");
    // AEMINBIO: a project course, then up to three more "as needed to bring credit weight to 3.0"
    const more = ["APS470H1", "BME330H1", "BME350H1", "BME395H1"];
    expect(check("AEMINBIO", "At least one of: BME440H1", ["BME440H1", ...more.slice(1)]).status).toBe("met");
    expect(check("AEMINBIO", "At least one of: BME440H1", more).status).toBe("partial");
    // "It is highly recommended to complete 2 of" BME331H1, BME412H1, BME455H1 and CHE354H1.
    // The themes list them as electives too, so the second one counts.
    const two = progress("AEMINBIO", ["CHE353H1", "BME331H1", "BME455H1", "BME440H1", ...more.slice(0, 2)]);
    expect(two).toMatchObject({ metClauses: 3, earnedCredits: 3 });
  });

  it.each([
    ["AEMINENV", "Of the 6 half year environmental engineering courses"],
    ["AEMINENR", "Of the 6 half year sustainable energy courses"],
    ["AEMINRAM", "Of the 6 half year courses required"],
    ["AEMINNANO", "Of the courses required, one course"],
    ["AEESCBASEL", "Students enrolled in the Machine Intelligence Major may take a maximum"],
    ["AEESCBASEZ", "Students enrolled in the Robotics Major may take a maximum"],
  ])("doesn't ask %s students to complete a limit or an allowance", (id, start) => {
    expect(clause(id, start)).toMatchObject({ advisory: true, req: null });
  });

  it("shows the approvals that matching a course with the list can't confirm", () => {
    for (const id of ["AEMINENR", "AEMINENV", "AEMINNANO"]) {
      expect(clause(id, "Some Departments may require").advisory).toBe(true);
      expect(program(id).completion!.sections[1]!.clauses.map((c) => c.text).join(" ")).toMatch(
        /Arts and Science courses listed below.*approval of their home program/i,
      );
    }
    expect(clause("AEMMSBASC", "Other courses can also be considered").advisory).toBe(true);
  });

  it("still asks about a rule on course prefixes", () => {
    // AEMINRAM: "Of the six Minor courses required, not all can have the same course prefix."
    expect(clause("AEMINRAM", "Of the six Minor courses").progress?.status).toBe("unknown");
  });

  it("checks the ECE breadth and depth rules against the course groups", () => {
    const id = "AECPEBASC";
    const breadth = ["ECE344H1", "ECE345H1", "ECE361H1", "ECE316H1"];
    const depth = ["ECE444H1", "ECE454H1", "ECE410H1", "ECE421H1"];
    const technical = ["ECE430H1", "ECE552H1", "ECE568H1"];
    const all = progress(id, [...breadth, ...depth, ...technical, "ECE367H1"]);
    for (const rule of ["BREADTH", "MATH/SCIENCE", "DEPTH", "TECHNICAL ELECTIVE"])
      expect(clause(id, rule, all).progress?.status, rule).toBe("met");
    // Four kernel courses from Group C aren't "three from Group C and one from Group B".
    expect(check(id, "BREADTH", [...breadth.slice(0, 3), "ECE342H1"]).status).toBe("partial");
    expect(clause(id, "TECHNICAL", progress(id, [...breadth, ...depth, "ECE367H1"])).progress?.status).toBe("unmet");
    // Electrical swaps Group C for Group A.
    expect(check("AEELEBASC", "BREADTH", breadth).status).toBe("partial");
    expect(check("AEELEBASC", "BREADTH", ["ECE314H1", "ECE331H1", "ECE335H1", "ECE316H1"]).status).toBe("met");
  });

  it("allows two Chemical electives from the second table, or a thesis", () => {
    // "6 Technical Electives (or 4 Technical Electives and CHE499Y1: Thesis)"; "a maximum of 2
    // technical electives may come from Table 2"
    const rule = "In years 3 and 4, students must complete a total of 6";
    const first = ["AER507H1", "APS330H1", "APS360H1", "APS441H1", "APS470H1", "APS502H1"];
    const second = ["CHE353H1", "CHE416H1", "PCL201H1"];
    expect(check("AECHEBASC", rule, first).status).toBe("met");
    expect(check("AECHEBASC", rule, [...first.slice(2), "CHE499Y1"]).status).toBe("met");
    expect(check("AECHEBASC", rule, [...first.slice(3), "CHE499Y1"]).status).toBe("partial");
    expect(check("AECHEBASC", rule, [...first.slice(2), ...second.slice(1)]).status).toBe("met");
    expect(check("AECHEBASC", rule, [...first.slice(3), ...second]).status).toBe("partial");
  });

  it("splits rows open to both kinds of elective by the totals the calendar states", () => {
    // AEESCBASET prints "CS/HSS or Technical Elective" six times and asks for "2.0 credits of
    // Technical Electives, and 1.0 Credit of" CS/HSS electives "in any sequence".
    const technical = ["APS360H1", "ESC384H1", "MAT389H1", "CSB450H1", "CSC343H1"];
    const rows = (courses: string[]) => {
      const { clauses } = progress("AEESCBASET", courses);
      return program("AEESCBASET").completion!.sections.flatMap(({ clauses: entries }, s) =>
        entries.flatMap(({ text }, c) =>
          text === "CS/HSS or Technical Elective" ? [clauses[`${s}.${c}`]!.status] : [],
        ),
      );
    };
    expect(rows(technical)).toEqual(["unknown", "unknown", "met", "met", "met", "met"]);
    expect(rows(["PHL275H1", "APS360H1"])).toEqual(["unknown", "unknown", "met", "unmet", "unmet", "unmet"]);
  });

  // Each has a course that an earlier choice and a later list both offer, and enough others to
  // meet both. `last` is a course that only the later list can use.
  it.each([
    // "Technical Elective (Choose One)" in Year 3, then three a term in Year 4 from lists that repeat APS360H1.
    ["AEINDBASC", "MIE451H1", ["CSC384H1", "MIE345H1", "MIE368H1", "MIE354H1", "MIE469H1", "APS360H1", "MIE369H1"],
      ["Technical Elective (Choose One): APS360H1, CSC384H1", "Technical Elective (Choose One): APS360H1, MIE345H1"],
      "Fall: Technical Electives (Choose Three)"],
    // CHE566H1 is one of three options in Year 3 and a technical elective.
    ["AEESCBASEJ", "MIE407H1", ["CIV375H1", "CHE566H1", "CHE568H1"], ["One of: CHE566H1"], "Three (3) Technical Electives"],
    // ESC384H1 is also in Group A. MAT334H1, taken in place of MAT389H1, isn't.
    ["AEESCBASEP", "PHY484H1",
      ["MAT334H1", "ESC384H1", "MAT301H1", "PHY392H1", "APS360H1", "PHY454H1", "ESS452H1", "ESS445H1", "PHY427H1"],
      ["At least one of: ESC384H1", "Three (3) Group A Electives", "Three (3) Electives from Group B"],
      "Two (2) Electives from Groups A or B"],
    // MIE304H1 is a foundational course and an introductory elective.
    ["AEMINADVM", "CHE562H1", ["MSE351H1", "MIE564H1", "TEP234H1", "MIE304H1", "MIE368H1"],
      ["Choose one (1) of the following foundational", "Choose one (1) of the following focused", "Choose one of the following business"],
      "Three (3) other electives"],
    // ECE448H1 is a math/science course and in Group C, which only the last rule uses. BME331H1 is
    // a math/science course that the depth rule needs for Group B.
    ["AEELEBASC", "ECE467H1",
      ["ECE314H1", "ECE313H1", "ECE331H1", "ECE316H1", "ECE320H1", "ECE424H1", "BME331H1", "ECE381H1", "ECE448H1", "ECE412H1", "ECE444H1"],
      ["BREADTH", "MATH/SCIENCE", "DEPTH"], "TECHNICAL ELECTIVE"],
  ])("leaves a later %s row the courses it needs", (id, last, courses, earlier, later) => {
    const met = earlier.map(() => "met");
    expect(statuses(id, [...earlier, later], [...courses, last])).toEqual([...met, "met"]);
    expect(statuses(id, [...earlier, later], courses)).toEqual([...met, "partial"]);
  });

  it("judges level and group minimums over the electives already counted", () => {
    // AEMMSBASC: "at least two of which must be from the 400-/500- level"
    const rule = "A total of 5 Technical Electives";
    const lower = ["BME331H1", "CHE353H1", "CHE354H1"];
    expect(check("AEMMSBASC", rule, [...lower, "MSE438H1", "MSE459H1"]).status).toBe("met");
    expect(check("AEMMSBASC", rule, [...lower, "MSE343H1", "MSE459H1"]).status).toBe("partial");
    // "If students take both MSE401H1F and MSE543H1F … the other course will be a Technical Elective."
    const both = progress("AEMMSBASC", ["MSE401H1", "MSE543H1"]);
    expect(clause("AEMMSBASC", "One of: MSE401H1", both).progress?.matchedCourses).toEqual(["MSE401H1"]);
    expect(both.earnedCredits).toBe(1);
    // Then it counts towards the minimum as well, but the core course still doesn't.
    expect(check("AEMMSBASC", rule, ["MSE401H1", "MSE543H1", ...lower, "MSE438H1"]).status).toBe("met");
    expect(check("AEMMSBASC", rule, ["MSE401H1", "MSE543H1", ...lower, "MSE343H1"]).status).toBe("partial");
    expect(check("AEMMSBASC", rule, ["MSE543H1", ...lower, "MSE343H1", "MSE438H1"]).status).toBe("partial");
    // AEESCBASET: "a minimum of two technical electives from one focus area"
    const focus = "Students are required to take a minimum of two technical electives";
    expect(check("AEESCBASET", focus, ["CSB450H1", "CSC343H1"]).status).toBe("met");
    expect(check("AEESCBASET", focus, ["CSB450H1", "BME460H1"]).status).toBe("partial");
    // BME530H1 is in one of the areas, and an elective once MIE439H1 is the core course.
    expect(check("AEESCBASET", focus, ["MIE439H1", "BME530H1", "BME445H1", "APS360H1", "ESC384H1"]).status).toBe("met");
    expect(check("AEESCBASET", focus, ["MIE439H1", "BME530H1", "APS360H1", "ESC384H1"]).status).toBe("partial");
    expect(check("AEESCBASET", focus, ["BME530H1", "BME445H1", "APS360H1", "ESC384H1"]).status).toBe("partial");
    // AEESCBASEA: "at least one of AER406H1 or AER407H1"
    expect(check("AEESCBASEA", "Students must take at least one of AER406H1", ["AER407H1"]).status).toBe("met");
    expect(check("AEESCBASEA", "Students must take at least one of AER406H1", ["AER506H1"]).status).toBe("unmet");
  });

  it("doesn't offer a required course as an elective", () => {
    // AEESCBASEJ requires MIE515H1 and lists it with its electives.
    const { clauses } = progress("AEESCBASEJ", ["MIE515H1", "AER507H1", "CHE451H1"]);
    const used = Object.values(clauses).find((c) => c.matchedCourses.includes("AER507H1"));
    expect(used).toMatchObject({ status: "partial", matchedCourses: ["CHE451H1", "AER507H1"] });
  });

  it.each([
    ["AECIVBASC", "CS/HSS Elective"],
    ["AECIVBASC", "Free Elective"],
    ["AEMECBASC", "Elective CS, Natural Science, or Technical Elective"],
    ["AECPEBASC", "COMPLEMENTARY STUDIES REQUIREMENT"],
    ["AECPEBASC", "PRACTICAL EXPERIENCE REQUIREMENT"],
  ])("leaves %s's %s to the student", (id, start) => {
    expect(clause(id, start).progress?.status).toBe("unknown");
  });
});

describe("Engineering credit totals", () => {
  it("totals every certificate", () => {
    for (const p of catalog.programs.filter((p) => p.type === "certificate"))
      expect(p.completion!.totalCredits, p.id).toBe(1.5);
    // AECERMUST prints 0.00 beside DMU111H1 but asks for "3 courses (1.5 FCE)".
    expect(clause("AECERMUST", "DMU111H1").credits).toBe(0.5);
    // AECERJEDI: "at least one course must be FASE affiliated" stays a condition.
    const done = progress("AECERJEDI", ["TEP324H1", "CME259H1", "TEP447H1"]);
    expect(done).toMatchObject({ earnedCredits: 1.5, metClauses: 3, totalClauses: 4 });
  });

  it("leaves degree and major totals open, because the calendar states none", () => {
    for (const p of catalog.programs.filter((p) => p.type === "engineering" || p.type === "major"))
      expect(p.completion!.totalCredits, p.id).toBeNull();
  });

  it("shows no credits for a term whose electives are counted elsewhere", () => {
    for (const label of ["Year 3 · Fall", "Year 3 · Winter", "Year 4 · Fall", "Year 4 · Winter"])
      expect(section("AECHEBASC", label).credits, label).toBeNull();
    expect(section("AELMEBASC", "Year 4 · Fall").credits).toBeNull();
    expect(section("AELMEBASC", "Year 4 · Winter").credits).toBeNull();
    // Terms with every row present keep their total.
    expect(section("AECHEBASC", "Year 2 · Fall").credits).toBe(3);
    expect(section("AELMEBASC", "Year 3 · Fall").credits).toBeGreaterThan(2);
  });

  it("splits Mineral's fourth-year electives into the three kinds it counts", () => {
    // "2 technical electives (1.0 credits) and 2 CS/HSS electives (1.0 credits) and 1 Free Elective (0.50 credits)"
    expect(clause("AELMEBASC", "Year 4: 2 technical electives").credits).toBe(1);
    expect(clause("AELMEBASC", "Year 4: 2 CS/HSS electives")).toMatchObject({
      credits: 1,
      progress: { status: "unknown" },
    });
    expect(clause("AELMEBASC", "Year 4: 1 Free Elective").credits).toBe(0.5);
  });

  it("names every old Mechanical Year 4 row without counting any", () => {
    const notes = program("AEMECBASC")
      .completion!.sections.flatMap((s) => s.clauses)
      .filter((c) => c.text.startsWith("Old curriculum only: "));
    const text = notes.map((c) => c.text).join("\n");
    for (const name of ["MIE491Y1", "MIE422H1", "MIE404H1", "MIE442H1", "MIE515H1", "MIE439H1", "MIE458H1", "CS Elective"])
      expect(text).toContain(name);
    expect(notes.every((c) => c.advisory)).toBe(true);
    expect(progress("AEMECBASC", ["MIE491Y1", "MIE422H1"]).earnedCredits).toBe(0);
    // "at least one of the engineering design courses marked with an asterisk (*)"
    const design = clause("AEMECBASC", "Engineering design courses marked with an asterisk").courses;
    expect(design).toContain("MIE410H1");
    expect(design).not.toContain("MIE304H1");
  });
});

describe("Engineering planning notes", () => {
  const offered = (...entries: [string, SectionCode][]) =>
    entries.map(([code, sectionCode]) => ({ code, sectionCode, cancelInd: "", sections: [] }) as unknown as Course);
  const warnings = (id: string, year: number, ...entries: [string, SectionCode][]) =>
    buildCurriculumPlan(program(id), year, offered(...entries)).warnings;

  it("says when a substitute runs, instead of giving it the replaced course's term", () => {
    // In 2026-27 APS163H1 runs only in Fall and APS162H1 doesn't run.
    const calculus: [string, SectionCode][] = [["MAT186H1", "F"], ["MAT187H1", "S"], ["APS163H1", "F"]];
    for (const p of catalog.programs.filter((p) => p.type === "engineering" && p.id !== "AEESCBASE")) {
      const lines = warnings(p.id, 1, ...calculus);
      expect(lines, p.id).toContain("Fall · Choose MAT186H1 or APS162H1 (no current offering).");
      expect(lines, p.id).toContain("Winter · Choose MAT187H1 or APS163H1 (offered in Fall).");
    }
    expect(warnings("AECPEBASC", 1, ...calculus, ["APS163H1", "S"])).toContain(
      "Winter · Choose MAT187H1 or APS163H1.",
    );
  });

  it("gives fourth-year choices the session the calendar prints", () => {
    const both: [string, SectionCode][] = [["MSE401H1", "F"], ["MSE543H1", "F"]];
    expect(warnings("AEMMSBASC", 4, ...both)).toContain("Fall · One of: MSE401H1, MSE543H1");
    expect(warnings("AEESCBASEL", 4, ["ECE352H1", "F"], ["ECE419H1", "S"])).toContain(
      "One of: ECE352H1 (Fall), ECE419H1 (Winter)",
    );
    expect(warnings("AEESCBASET", 4, ["MIE439H1", "F"], ["BME530H1", "S"])).toContain(
      "One of: MIE439H1 (Fall), BME530H1 (Winter)",
    );
    const line = (id: string, start: string, ...entries: [string, SectionCode][]) =>
      warnings(id, 4, ...entries).some((w) => w.startsWith(start));
    expect(line("AEESCBASEJ", "Winter · CIV401H1: ", ["CIV401H1", "S"])).toBe(true);
    expect(line("AEESCBASER", "Fall · CHE374H1: ", ["CHE374H1", "F"])).toBe(true);
    expect(line("AEESCBASEF", "Full year · ESC499Y1: Thesis. ", ["ESC499Y1", "Y"])).toBe(true);
    expect(line("AECPEBASC", "Full year · Check capstone eligibility")).toBe(true);
  });

  it("keeps a term's choice in that term when the thesis joins the two", () => {
    for (const term of ["Fall", "Winter"]) {
      expect(warnings("AECIVBASC", 4)).toContain(`${term} · Choose two technical electives from the calendar list.`);
      expect(warnings("AEINDBASC", 4)).toContain(`${term} · Technical Electives (Choose Three)`);
    }
  });

  it("names the old Mechanical fourth year but pins none of it", () => {
    const { pins, warnings: lines } = buildCurriculumPlan(
      program("AEMECBASC"), 4, offered(["MIE491Y1", "Y"], ["MIE422H1", "F"]),
    );
    expect(pins).toEqual([]);
    expect(lines).toContain("Full year · Old curriculum: MIE491Y1: Capstone Design");
    expect(lines.find((w) => w.startsWith("Fall · Old curriculum: Stream Courses (two of):"))).toContain("MIE422H1");
    expect(lines).toContain("Winter · Old curriculum: CS Elective");
    expect(lines.join(" ")).toContain("four technical electives");
  });

  it("states how many electives the combined rules ask for", () => {
    for (const id of ["AECPEBASC", "AEELEBASC"])
      for (const year of [3, 4])
        expect(warnings(id, year).join(" ")).toMatch(
          /four kernel courses for breadth, four courses for depth, one math\/science course, three technical electives, one free elective and four complementary/,
        );
    for (const year of [3, 4])
      expect(warnings("AECHEBASC", year).join(" ")).toMatch(
        /six technical electives \(or four and the CHE499Y1 thesis\), four CS\/HSS electives and one free elective/,
      );
  });

  it("finds stream courses and the Chemical thesis among the electives", () => {
    // AEMECBASC: "Stream Courses (two of):"; AECHEBASC: "and one of: CHE499Y1: Thesis"
    const mechanical = programElectiveCodes(program("AEMECBASC"));
    for (const code of ["MIE422H1", "MIE404H1", "MIE442H1", "MIE515H1", "MIE439H1", "MIE458H1"])
      expect(mechanical.has(code), code).toBe(true);
    expect(mechanical.has("MIE491Y1")).toBe(false);
    expect(programElectiveCodes(program("AECHEBASC")).has("CHE499Y1")).toBe(true);
    // Former codes and required rows aren't something to look for.
    expect(programElectiveCodes(program("AECERGLOB")).has("UNI268H1")).toBe(false);
    expect(programElectiveCodes(program("AEMINBME")).has("CHE353H1")).toBe(false);
  });
});
