import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { evaluateEligibility } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";

function offering(code: string, name = "", categories: number[] = [], distribution?: string) {
  return {
    code, name, sectionCode: "S", maxCredit: code.at(-2) === "Y" ? 1 : 0.5, breadths: [],
    cmCourseInfo: {
      breadthRequirements: categories.map((n) => `Category (${n})`),
      distributionRequirements: distribution ? [distribution] : [],
    },
  } as unknown as Course;
}

function prerequisite(code: string, prerequisitesText: string, courses: Course[] = []) {
  const host = { ...offering(code), cmCourseInfo: { prerequisitesText } } as Course;
  const graph = buildRequisiteGraph([host, ...courses]);
  return (codes: string, extra: Partial<EligibilityContext> = {}) => evaluateEligibility(host, graph, {
    completed: Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])),
    historyComplete: true, planned: [], permissions: new Set(), ...extra,
  }).prereq;
}

describe("published credit categories", () => {
  const breadth = "Any 1.0 credit combination of courses carrying a breadth requirement (BR) category of 4 or 5.";
  const courses = [
    offering("ANT100Y1", "", [4, 3]), offering("ECO220Y1", "", [5, 3]), offering("BIO120H1", "", [4]),
  ];

  it("CRE247H1 counts the qualifying half of a split full credit", () => {
    const check = prerequisite("CRE247H1", breadth, courses);
    expect(check("ANT100Y1 BIO120H1").status).toBe("met");
    expect(check("ANT100Y1 ECO220Y1").status).toBe("met");
    expect(check("ANT100Y1").status).not.toBe("met");
    expect(check("BIO120H1").status).toBe("missing");
  });

  it("does not choose a category for a half credit or a conflicting offering", () => {
    const check = prerequisite("CRE247H1", breadth, [
      ...courses, offering("ANT100Y1", "", [3]), offering("HIS300H1", "", [3, 4]),
    ]);
    expect(check("HIS300H1 BIO120H1").status).toBe("review");
    expect(check("ANT100Y1 BIO120H1").status).toBe("review");
  });

  it("HPS302H1 applies the split only to the nested breadth minimum", () => {
    const check = prerequisite("HPS302H1", "4.0 credits, including a 0.5 credit in BR= 1/ BR= 2", [
      offering("AFR150Y1", "", [3, 1]), ...courses,
    ]);
    expect(check("AFR150Y1 HIS103Y1 ECO105Y1 ANT100Y1").status).toBe("met");
    expect(check("AFR150Y1 HIS103Y1 ECO105Y1").status).toBe("missing");
  });

  it("GGR379H5 needs separate Science credits in GGR or ENV, plus permission", () => {
    const science = "GGR201H5 GGR214H5 ENV100Y5 GGR112H5 GGR276H5 BIO152H5 BIO153H5 CHM110H5 CHM120H5";
    const check = prerequisite("GGR379H5", "1.0 credits from: (GGR201H5 or GGR214H5 or GGR217H5 or GGR227H5) " +
      "and 1.0 credits from any other GGR/ENV SCi course(s) and 2.0 credits from any science courses and permission of instructor", [
      ...science.split(" ").map((code) => offering(code, "", [], "Science")),
      ...["GGR111H5", "GGR202H5"].map((code) => offering(code, "", [], "Social Science")),
    ]);
    const permission = { permissions: new Set(["GGR379H5"]) };
    const base = "GGR201H5 GGR214H5 BIO152H5 BIO153H5 CHM110H5 CHM120H5 ";
    expect(check(base + "ENV100Y5", permission).status).toBe("met");
    expect(check(base + "GGR112H5 GGR276H5", permission).status).toBe("met");
    expect(check(base + "GGR111H5 GGR202H5", permission).status).toBe("missing");
    expect(check(base + "ENV100Y5").status).toBe("review");
    expect(check("GGR201H5 GGR214H5 ENV100Y5 BIO152H5 BIO153H5", permission).status).not.toBe("met");
  });

  it("FOR310H1 uses Science distribution independently of breadth", () => {
    const check = prerequisite("FOR310H1", "Completion of at least 5.0 Science credits", [
      offering("BIO120H1", "", [4], "Science"), offering("ECO220Y1", "", [3, 5], "Social Science"),
      ...["BIO130H1", "CHM135H1", "CHM136H1", "MAT135H1", "MAT136H1", "PHY131H1", "PHY132H1", "BIO220H1", "BIO230H1"]
        .map((code) => offering(code, "", [], "Science")),
    ]);
    const base = "BIO130H1 CHM135H1 CHM136H1 MAT135H1 MAT136H1 PHY131H1 PHY132H1 BIO220H1 BIO230H1 ";
    expect(check(base + "BIO120H1").status).toBe("met");
    expect(check(base + "ECO220Y1").status).toBe("missing");
    expect(check(base + "MAT137Y1").status).toBe("review");
  });
});

it("AST221H5 requires the named exception pair before consultation can help", () => {
  const check = prerequisite("AST221H5", "[MAT135H5 and MAT136H5) or (MAT137H5 and MAT139H5) or MAT137Y5] and " +
    "[PHY146H5 and PHY147H5 (Exceptions for PHY136H5 and PHY137H5 may be made with consultation of the course instructor)].");
  const math = "MAT135H5 MAT136H5 ";
  expect(check(math).status).toBe("missing");
  expect(check(math + "PHY136H5").status).toBe("missing");
  expect(check(math + "PHY136H5 PHY137H5", { permissions: new Set(["AST221H5"]) }).status).toBe("review");
  expect(check(math + "PHY146H5 PHY147H5").status).toBe("met");
});

it("CSC211H5 recognizes a first-year calculus sequence without inferring equivalents", () => {
  const check = prerequisite("CSC211H5", "CSC148H5 and any first-year calculus.", [
    offering("CSC148H5", "Introduction to Computer Science"),
    offering("MAT135H5", "Differential Calculus"), { ...offering("MAT136H5", "Integral Calculus"), sectionCode: "F" },
    offering("MAT132H5", "Differential Calculus for Life Sciences"), offering("MAT134H5", "Integral Calculus for Life Sciences"),
    offering("MAT135H1", "Calculus I"), offering("MAT136H1", "Calculus II"),
  ]);
  expect(check("CSC148H5 MAT135H5 MAT136H5").status).toBe("met");
  expect(check("CSC148H5 MAT132H5 MAT134H5").status).toBe("met");
  expect(check("CSC148H5").status).toBe("missing");
  expect(check("CSC148H5", { historyComplete: false }).status).toBe("review");
  expect(check("CSC148H5 MAT135H5").status).toBe("review");
  expect(check("CSC148H5 MAT132H5 MAT136H5").status).toBe("review");
  expect(check("CSC148H5 MAT135H1 MAT136H1").status).toBe("review");
  expect(check("CSC148H5 MAT135H5", { planned: [{ courseCode: "MAT136H5", sectionCode: "F" }] }).status).toBe("on-track");
});

it("ACT230H1 accepts Calculus I and II but leaves unlisted titles for review", () => {
  const check = prerequisite("ACT230H1", "First-year Calculus", [
    offering("MAT135H1", "Calculus I"), offering("MAT136H1", "Calculus II"),
  ]);
  expect(check("MAT135H1 MAT136H1").status).toBe("met");
  expect(check("MAT137Y1").status).toBe("review");
});

it("ENV330H5 needs both stated levels even when program and methods content need review", () => {
  const check = prerequisite("ENV330H5", "9.0 credits, including the completion of a 100-level quantitative and basic scientific credit, " +
    "and completion of a 200/300-levek quantitative methods course and enrolment in an Environmental Science program.");
  const first = "ENV100Y5 PSY100Y5 GER100Y5 ITA100Y5 CHM110H5 CHM120H5 BIO152H5 BIO153H5 MAT135H5 MAT136H5 ANT101H5 ANT102H5 CCT109H5 CCT110H5";
  const upper = "ANT200H5 ANT201H5 ANT202H5 ANT203H5 ANT204H5 ANT205H5 ANT206H5 ANT207H5 ANT210H5 ANT211H5 ANT214H5 ANT220H5 ANT221H5 ANT222H5 ANT223H5 ANT241H5 ANT281H5 ANT300H5";
  expect(check(first).status).toBe("missing");
  expect(check(upper).status).toBe("missing");
  expect(check(first + " GGR276H5").status).toBe("review");
});

it.each([
  ["CLA310H5", "Prerequisite for CLA students: (CLA231H5 or CLA233H5) and for RLG students: any pertinent RLG course at the 200+ level.", "RLG101H5", "RLG201H5"],
  ["FSC482H5", "Enrolment in a Forensic Science Specialist Program and completion of the forensic program statistics course(s) requirement and any third level IDENT course and permission of instructor.", "", "FSC300H5"],
  ["AFR450Y1", "AFR150Y1 or any 200-level or 300-level Group A Course.", "MAT135H1", "HIS201H1"],
  ["EAS415H1", "Completion of a 300-level Korean course with a minimum grade of A- OR any 400-level Korean language course.", "MAT135H1", "EAS401H1"],
  ["HMB490Y1", "A 300-level science lab course", "MAT135H1", "BIO300H1"],
])("%s checks explicit levels without guessing topics", (host, text, short, possible) => {
  const check = prerequisite(host, text);
  expect(check(short).status).toBe("missing");
  expect(check(possible).status).toBe("review");
});

it("PSY400Y5 accepts the printed lab examples but keeps the AGPA and unlisted topics open", () => {
  const check = prerequisite("PSY400Y5", 'PSY202H5 (or equivalent) and at least 0.5 credits in advanced laboratory or research courses ' +
    'in Psychology at the 300 or 400 level (e.g., PSY courses ending in "9" at the 300 or 400 level, and PSY403H5) and last AGPA of 3.2.');
  for (const code of ["PSY309H5", "PSY319H5", "PSY403H5"]) {
    expect(check("PSY202H5 " + code).reasons).toEqual(["last AGPA of 3.2."]);
  }
  expect(check("PSY202H5").status).toBe("missing");
  for (const code of ["PSY310H5", "PSY319H1", "BIO309H5"]) {
    expect(check("PSY202H5 " + code).reasons).toHaveLength(2);
  }
});
