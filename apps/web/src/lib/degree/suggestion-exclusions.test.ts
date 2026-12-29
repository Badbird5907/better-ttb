import { parseCompletionRequirements, type Course, type DegreeProgram } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { buildBreadthIndex } from "./breadth";
import { planningTerms, suggestCourses } from "./suggestions";

// Texts are quoted from the 2026-27 calendars, with the course they belong to.

const FIRST_YEAR_SEMINARS = "PHY196H1/ PHY197H1/ PHY198H1/ PHY199H1";

const TEXTS: Record<string, { name?: string; prereq?: string; excludes?: string }> = {
  PHY100H1: {
    excludes: `Any PHY course taken previously or concurrently (except ${FIRST_YEAR_SEMINARS}/ PHY202H1/ PHY205H1/ PHY207H1)`,
  },
  PHY131H1: {},
  PHY202H1: {
    excludes: `Any PHY course taken previously or concurrently (except ${FIRST_YEAR_SEMINARS}/ PHY100H1/ PHY205H1/ PHY207H1).`,
  },
  CSC209H1: { excludes: "CSC369H1, CSC469H1, CSC209H5, CSC369H5, CSC469H5, CSCB09H3, CSCC69H3" },
  CSC369H1: { prereq: "CSC209H1/ CSC209H5/ CSCB09H3; CSC258H1/ CSC258H5/ CSCB58H3" },
  CSC469H1: { prereq: "CSC369H1/ CSC369H5/ CSCC69H3" },
  ANT100Y1: {},
  ANTA01H3: { excludes: "ANT100Y, ANT101H" },
  PSY450H1: { name: "History of Psychology", excludes: "PSYC01H3/ PSYC85H3 (prior to 2025)" },
  RLG216H1: { name: "Religion and Philosophy", excludes: "PHL235H1: Philosophy of Religion" },
  BPM381H1: {
    name: "Buddhist Perspectives on Current Social Issues",
    excludes:
      "NEW214Y1/ NEW336H1 (Special Topics in Buddhism, Psychology and Mental Health: Buddhist Perspectives on Current Social Issues), offered in Winter 2020 or Winter 2021",
  },
  WGS397H1: { name: "The Politics of Girlhood", excludes: "WGS335H1: The Politics of Girlhood" },
  AFR389H1: {
    name: "The Geopolitics and Debates on Africa-China Economic Relations",
    excludes:
      "NEW357H1/AFR357H1 (Special Topics in African Studies: The Geopolitics and Debates on Africa-China Economic Relations), offered in Fall 2020 and Fall 2021",
  },
};

const courses = Object.entries(TEXTS).map(
  ([code, { name, prereq, excludes }]) =>
    ({
      code,
      name: name ?? code,
      sectionCode: code.includes("Y") ? "Y" : "F",
      primaryTeachMethod: "LEC",
      maxCredit: code.includes("Y") ? 1 : 0.5,
      breadths: [],
      sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
      cmCourseInfo: { prerequisitesText: prereq ?? null, exclusionsText: excludes ?? null },
    }) as unknown as Course,
);

// 400-level courses are only suggested to students who are well into their degree.
const THREE_YEARS = Array.from({ length: 15 }, (_, index) => `HIS${200 + index}Y1`);

/** Whether `code` is suggested for a program that asks for it. */
function isSuggested(code: string, ...done: string[]): boolean {
  const program = {
    id: "P",
    name: "Major",
    completion: parseCompletionRequirements(`<p>(0.5 credits)</p><p>1. ${code}</p>`),
  } as DegreeProgram;

  return suggestCourses({
    target: planningTerms("fall")[0],
    graph: buildRequisiteGraph(courses),
    programs: [{ program, overrides: new Set() }],
    completed: Object.fromEntries(done.map((taken) => [taken, null])),
    historyComplete: true,
    permissions: new Set(),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: 5,
  }).some((pick) => pick.code === code);
}

describe("suggestions and exclusions", () => {
  it("offers PHY202H1 after PHY100H1, which its exclusion makes an exception for", () => {
    expect(isSuggested("PHY202H1", "PHY100H1")).toBe(true);
    expect(isSuggested("PHY202H1", "PHY131H1")).toBe(false);
  });

  it("offers CSC469H1 although CSC209H1, the start of its sequence, excludes it", () => {
    expect(isSuggested("CSC469H1", "CSC209H1", "CSC369H1", ...THREE_YEARS)).toBe(true);
    expect(isSuggested("CSC209H1", "CSC469H1", ...THREE_YEARS)).toBe(false);
  });

  it("does not offer ANT100Y1 after ANTA01H3, which excludes \"ANT100Y\"", () => {
    expect(isSuggested("ANT100Y1", "ANTA01H3")).toBe(false);
    expect(isSuggested("ANT100Y1")).toBe(true);
  });

  it.each([
    ["PSY450H1", "PSYC01H3"],
    ["PSY450H1", "PSYC85H3"],
    ["RLG216H1", "PHL235H1"],
    ["BPM381H1", "NEW214Y1"],
  ])("does not offer %s after %s, whatever title or term stands beside it", (code, taken) => {
    expect(isSuggested(code, taken, ...THREE_YEARS)).toBe(false);
    expect(isSuggested(code, ...THREE_YEARS)).toBe(true);
  });

  it.each([
    ["WGS397H1", "WGS335H1"],
    ["AFR389H1", "NEW357H1"],
    ["AFR389H1", "AFR357H1"],
  ])("still offers %s after %s, where only one topic is excluded", (code, taken) => {
    expect(isSuggested(code, taken, ...THREE_YEARS)).toBe(true);
  });
});
