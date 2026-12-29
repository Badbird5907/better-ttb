import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { courseRequirements } from "./conditions";
import { evaluateEligibility, evaluateRule } from "./eligibility";
import { buildRequisiteGraph } from "./graph";

function offering(code: string, recommendedPreparation = "", prerequisitesText = "", corequisitesText = "", sectionCode = "F"): Course {
  return {
    code, sectionCode, breadths: [], sessions: ["20271"],
    cmCourseInfo: { recommendedPreparation, prerequisitesText, corequisitesText },
  } as unknown as Course;
}

function check(course: Course, others: Course[] = []) {
  return (passed = "", planned: [string, SectionCode][] = [], historyComplete = true) => {
    const graph = buildRequisiteGraph([course, ...others, ...planned.map(([code, term]) => offering(code, "", "", "", term))]);
    const { recprep } = courseRequirements(course, graph);
    const context = {
      completed: Object.fromEntries(passed.split(" ").filter(Boolean).map((code) => [code, null])),
      planned: planned.map(([courseCode, sectionCode]) => ({ courseCode, sectionCode })),
      historyComplete, permissions: new Set<string>(),
    };
    return {
      advice: evaluateRule(recprep.root, "recprep", course, graph, context).status,
      eligibility: evaluateEligibility(course, graph, context).status,
    };
  };
}

describe("timing of recommended preparation", () => {
  it.each([
    ["MAT332H1", "Students are encouraged to take MAT301H1 or MAT347Y1 concurrently or prior to undertaking this course.", "MAT301H1", ""],
    ["HMB265H1", "Recommended Co-requisite: BIO230H1/BIO255H1", "BIO230H1", ""],
    ["TRN410H1", "POL208Y1 or HIS344H1 are recommended as preparation or taken concurrently.", "HIS344H1", ""],
    ["CSC301H1", "CSC263H1/ CSC263H5, CSC309H1/ CSC309H5, CSC343H1/ CSC343H5. Note: While only one of the corequisite courses is required, students are encouraged to take others prior to or concurrently with CSC301H1 or find team members with complementary skill sets.", "CSC343H1", "CSC263H1 CSC309H1"],
  ])("%s allows prior or concurrent study without changing eligibility", (code, raw, companion, passed) => {
    const run = check(offering(code, raw));
    expect(run(passed, [[companion, "F"]])).toEqual({ advice: "on-track", eligibility: "none-listed" });
    expect(run(passed, [[companion, "Y"]]).advice).toBe("on-track");
    expect(run(passed, [[companion, "S"]]).advice).toBe("missing");
    expect(run(passed + " " + companion).advice).toBe("met");
    expect(run(passed)).toEqual({ advice: "missing", eligibility: "none-listed" });
  });

  it.each([
    ["CSB330H1", "BCH311H1/ CSB349H1/ MGY311Y1 taken concurrently", "S", "", "BCH311H1"],
    ["CSB350H1", "BIO251H1 or higher level plant biology course; BCH311H1/ CSB349H1/ MGY311Y1 concurrently", "F", "BIO251H1", "CSB349H1"],
  ] as const)("%s checks the timing of just the slash list", (code, raw, term, passed, companion) => {
    const run = check(offering(code, raw, "", "", term));
    expect(run(passed, [[companion, term]]).advice).toBe("on-track");
    expect(run(passed + " " + companion).advice).not.toBe("met");
    expect(run("", [[companion, term]]).advice).toBe(passed ? "review" : "on-track");
    expect(run(passed, [[companion, term === "S" ? "F" : "S"]]).advice).not.toBe("on-track");
  });

  it.each([
    ["CSC466H1", "If using MAT235H1 to meet prerequisites, completing MAT236H1 as well is recommended.", "prereq"],
    ["PHY250H1", "If students use MAT235H1 to satisfy the Corequisite, enrolling and completing MAT236H1 as well is strongly recommended.", "coreq"],
  ])("%s uses the only qualifying calculus route on a complete history", (code, raw, kind) => {
    const choices = "MAT235H1/ MAT235Y1/ MAT237Y1/ MAT257Y1";
    const run = check(offering(code, raw, kind === "prereq" ? "MAT223H1, " + choices : "", kind === "coreq" ? choices : ""));
    expect(run("MAT223H1 MAT235H1")).toEqual({ advice: "missing", eligibility: "met" });
    expect(run("MAT223H1 MAT237Y1").advice).toBe("none-listed");
    expect(run("MAT223H1 MAT235H1 MAT236H1").advice).toBe("met");
    expect(run("MAT223H1 MAT235H1 MAT237Y1").advice).toBe("review");
    expect(run("MAT223H1 MAT235H1", [], false).advice).toBe("review");
    expect(run("MAT223H1", [["MAT235H1", "F"]]).advice).toBe(kind === "coreq" ? "missing" : "review");
  });

  it("MGT480H5 keeps the replacement prerequisite separate from the offering's recommendation", () => {
    const course = offering("MGT480H5", "", "MGT300H5 and 0.5 credit in MGT/MGM at the 300/400 level", "", "S");
    const content = "Only during 2026-27: MGT300H5 recommended as preparation. Mandatory prerequisite: 0.5 credit in MGT/MGM at the 300/400 level";
    const notes = [{ name: "Course Note", type: "COURSE", content }];
    const run = check({ ...course, notes });
    expect(check({ ...course, notes, sessions: ["20281"] })("MGT301H5").advice).toBe("none-listed");
    expect(run("MGT300H5")).toEqual({ advice: "met", eligibility: "met" });
    expect(run("MGT301H5")).toEqual({ advice: "missing", eligibility: "met" });
    expect(check(course)("MGT301H5")).toEqual({ advice: "none-listed", eligibility: "missing" });
  });
});

describe("evidence for a named field", () => {
  function listed(code: string, title: string, breadthRequirements: string[] = []) {
    const course = offering(code);
    return { ...course, name: title, cmCourseInfo: { ...course.cmCourseInfo!, title, breadthRequirements } };
  }

  it("STA220H1 checks the university breadth separately from school mathematics", () => {
    const run = check(offering("STA220H1", "Grade 12 Mathematics and one University course in BR= 3/ 4/ 5"), [
      listed("PHL100Y1", "Philosophy", ["Thought, Belief and Behaviour (2)"]),
      listed("HIS103Y1", "Strategy and Statecraft", ["Society and its Institutions (3)"]),
      listed("PHL100Y5", "Philosophy", ["Thought, Belief and Behaviour (2)"]),
    ]);
    expect(run().advice).toBe("missing");
    expect(run("PHL100Y1").advice).toBe("missing");
    expect(run("HIS103Y1").advice).toBe("review");
    expect(run("MAT135H1").advice).toBe("review");
    expect(run("PHL100Y5").advice).toBe("review");
  });

  it.each(["REN347H1", "REN442H1"])("%s accepts a course explicitly titled Renaissance Studies", (code) => {
    const run = check(offering(code, "REN240Y1, or another course in Renaissance Studies."), [
      listed("REN392H1", "Renaissance Studies Independent Study"),
    ]);
    expect(run("REN392H1").advice).toBe("met");
    expect(run("REN240Y1").advice).toBe("met");
    expect(run("REN240H1").advice).toBe("review");
  });

  it("HPS245H1 includes the named example and keeps other intersections open", () => {
    const raw = "0.5 credit in any of the following: HPS, history, sociology, economics, political science, anthropology, or another field that intersects with the social sciences such as criminology";
    const run = check(offering("HPS245H1", raw), [listed("CRI205H1", "Introduction to Criminology")]);
    expect(run("CRI205H1").advice).toBe("met");
    expect(run("HIS103Y1").advice).toBe("met");
    expect(run("MAT135H1").advice).toBe("review");
    expect(run("CRI205H5").advice).toBe("review");
  });

  it("SDS279H1 asks for one introduction from any of three fields", () => {
    const raw = "Introductory course in Sexual Diversity Studies, Women and Gender Studies, or Equity Studies";
    const run = check(offering("SDS279H1", raw), [
      listed("WGS160Y1", "Introduction to Women and Gender Studies"),
      listed("WGS434H1", "Advanced Topics in Women and Gender Studies"),
      listed("WGS160Y5", "Introduction to Women and Gender Studies"),
    ]);
    expect(run("WGS160Y1").advice).toBe("met");
    expect(run("", [["WGS160Y1", "Y"]]).advice).toBe("review");
    expect(run("WGS434H1").advice).toBe("review");
    expect(run("WGS160Y5").advice).toBe("review");
  });
});

describe("necessary levels in course descriptions", () => {
  it.each([
    ["RLG442H5", "RLG101H5 and any RLG300- or RLG400-level course in Christianity", "RLG101H5 RLG203H5 RLG205H5 RLG210H5", "RLG310H5", "advice"],
    ["POL404H5", "POL320Y5 or other 300-level coursework relevant to the course theme", "POL200Y5", "POL310H5", "advice"],
    ["SOC305H5", "200-level course on race and ethnicity", "SOC100H5", "SOC210H5", "advice"],
    ["HMB490Y1", "A 300-level science lab course", "BIO120H1", "BIO310H1", "advice"],
    ["AFR450Y1", "AFR150Y1 or any 200-level or 300-level Group A Course.", "ANT100Y1", "ANT207H1", "eligibility"],
    ["ANT462H1", "ANT207H1 and any 300-level course in Society, Culture and Language", "ANT207H1", "ANT310H1", "eligibility"],
    ["EAS415H1", "Completion of a 300-level Korean course with a minimum grade of A- OR any 400-level Korean language course. Short application and interview required.", "ANT100Y1", "EAS410H1", "eligibility"],
    ["ESS491H1", "Completion of the required 300-level courses, and enrollment in a relevant program and permission of the department.", "ANT100Y1", "ESS310H1", "eligibility"],
    ["ESS492Y1", "Completion of the required 300-level courses in an appropriate program and permission of the department.", "ANT100Y1", "ESS310H1", "eligibility"],
  ] as const)("%s needs a stated level but still asks about the topic", (code, raw, low, possible, key) => {
    const run = check(offering(code, key === "advice" ? raw : "", key === "eligibility" ? raw : ""));
    expect(run(low)[key]).toBe("missing");
    expect(run(low + " " + possible)[key]).toBe("review");
    expect(run(low, [], false)[key]).toBe("review");
  });
});
