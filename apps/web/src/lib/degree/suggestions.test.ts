import {
  parseCompletionRequirements,
  type Course,
  type DegreeProgram,
  type SectionCode,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildBreadthIndex } from "./breadth";
import { pinnedInTerm, planningTerms, suggestCourses, type SuggestionInput } from "./suggestions";
import { buildRequisiteGraph } from "@/lib/requisites/graph";

function course(
  code: string,
  sectionCode: SectionCode,
  info: { prereq?: string; excludes?: string; breadth?: number; full?: boolean; name?: string; restricted?: boolean } = {},
): Course {
  return {
    code,
    sectionCode,
    name: info.name ?? code,
    maxCredit: code.includes("Y") ? 1 : 0.5,
    primaryFull: info.full ?? false,
    primaryTeachMethod: "LEC",
    breadths: [],
    sections: [
      {
        teachMethod: "LEC",
        currentEnrolment: info.full ? 100 : 10,
        maxEnrolment: 100,
        enrolmentInd: info.restricted ? "R1" : "",
      },
    ],
    cmCourseInfo: {
      prerequisitesText: info.prereq ?? "",
      corequisitesText: "",
      exclusionsText: info.excludes ?? "",
      breadthRequirements: info.breadth ? [`Category (${info.breadth})`] : [],
    },
  } as unknown as Course;
}

const courses = [
  course("CSC108H1", "F", { excludes: "CSC148H1", breadth: 5 }),
  course("CSC148H1", "F", { prereq: "CSC108H1", excludes: "CSC207H1", breadth: 5 }),
  course("CSC148H1", "S", { prereq: "CSC108H1", excludes: "CSC207H1", breadth: 5 }),
  course("CSC207H1", "F", { prereq: "CSC148H1" }),
  course("CSC207H1", "S", { prereq: "CSC148H1" }),
  course("MAT133Y1", "Y"),
  course("MAT137Y1", "Y"),
  course("STA247H1", "S"),
  course("STA257H1", "S", { full: true }),
  course("CSC299H1", "S", { name: "Research Opportunity Program" }),
  course("SOC100H1", "F", { breadth: 3 }),
  course("SOC100H1", "S", { breadth: 3 }),
  course("PHL100Y1", "Y", { breadth: 2 }),
  course("RSM100H1", "S", { breadth: 4, restricted: true }),
];

const program = {
  id: "P",
  name: "Computing Major",
  completion: parseCompletionRequirements(
    `<p>(4.0 credits)</p>
     <p>1. CSC108H1, CSC148H1, CSC207H1</p>
     <p>2. MAT133Y1/ MAT137Y1</p>
     <p>3. STA247H1/ STA257H1</p>`,
  ),
} as DegreeProgram;

function suggest(input: Partial<SuggestionInput> = {}) {
  return suggestCourses({
    target: planningTerms("winter")[0],
    graph: buildRequisiteGraph(courses),
    programs: [{ program, overrides: new Set() }],
    completed: {},
    historyComplete: true,
    permissions: new Set(),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: 5,
    ...input,
  });
}

const codes = (input?: Partial<SuggestionInput>) => suggest(input).map((pick) => pick.code);
const pin = (courseCode: string, sectionCode: SectionCode) => ({
  courseCode,
  sectionCode,
  chosen: {},
});

describe("planningTerms", () => {
  it("looks past the published timetable after winter", () => {
    expect(planningTerms("fall").map((term) => [term.label, term.published])).toEqual([
      ["Fall 2026", true],
      ["Winter 2027", true],
    ]);
    expect(planningTerms("winter").map((term) => [term.label, term.published])).toEqual([
      ["Winter 2027", true],
      ["Fall 2027", false],
    ]);
  });

  it("only counts pinned courses in the term they run", () => {
    const pinned = [pin("CSC108H1", "F"), pin("MAT137Y1", "Y"), pin("STA247H1", "S")];

    expect(pinnedInTerm(pinned, planningTerms("winter")[0]).map((c) => c.courseCode)).toEqual([
      "MAT137Y1",
      "STA247H1",
    ]);
    expect(pinnedInTerm(pinned, planningTerms("winter")[1])).toEqual([]);
  });
});

describe("suggestCourses", () => {
  it("keeps Engineering offerings out of Arts & Science degree suggestions", () => {
    const graph = buildRequisiteGraph(courses.map((course) =>
      course.code === "CSC148H1" ? { ...course, faculty: { code: "APSC", name: "Engineering" } } : course,
    ));
    expect(codes({ graph, completed: { CSC108H1: null } })).not.toContain("CSC148H1");
  });

  it("holds a course back until its prerequisites are done", () => {
    expect(codes()).not.toContain("CSC148H1");
    expect(codes({ completed: { CSC108H1: null } })[0]).toBe("CSC148H1");
    // Pinned in the fall, so finished before winter starts.
    expect(codes({ pinned: [pin("CSC108H1", "F")] })[0]).toBe("CSC148H1");
    // Pinned in the same term isn't soon enough.
    expect(
      codes({ completed: { CSC108H1: null }, pinned: [pin("CSC148H1", "S")] }),
    ).not.toContain("CSC207H1");
  });

  it("builds the next term on the picks for this one", () => {
    const next = suggest({
      target: planningTerms("winter")[1],
      completed: { CSC108H1: null },
      assumed: ["CSC148H1"],
    });

    expect(next.map((pick) => pick.code)).toContain("CSC207H1");
    expect(next.map((pick) => pick.code)).not.toContain("CSC148H1");
  });

  it("explains a pick", () => {
    const [pick] = suggest({ completed: { CSC108H1: null } });

    expect(pick).toMatchObject({
      code: "CSC148H1",
      programs: [{ programName: "Computing Major", required: true }],
      breadth: [5],
      leadsTo: ["CSC207H1"],
      check: null,
    });
  });

  it("fills a choice once and lists the other ways to fill it", () => {
    const picks = suggest();
    const stats = picks.filter((pick) => pick.code.startsWith("STA"));

    expect(stats.map((pick) => pick.code)).toEqual(["STA247H1"]);
    expect(stats[0]!.alternatives.map((other) => [other.code, other.full])).toEqual([
      ["STA257H1", true],
    ]);
  });

  it("offers full-year courses only in the fall, and never a second calculus", () => {
    const fall = planningTerms("fall")[0];

    expect(codes()).not.toContain("MAT137Y1");
    expect(codes({ target: fall }).filter((code) => code.startsWith("MAT"))).toHaveLength(1);
    expect(codes({ target: fall, completed: { MAT137Y1: null } })).not.toContain("MAT133Y1");
  });

  it("does not offer an intro course after the course it leads to", () => {
    expect(codes({ completed: { CSC207H1: null } })).not.toContain("CSC148H1");
  });

  it("offers the next French course although its rule mentions a placement into it", () => {
    const prereq =
      "FSL120H1 or placement in FSL122H1 based on the results of the French Placement Test.";
    const french = {
      graph: buildRequisiteGraph([course("FSL122H1", "S", { prereq })]),
      programs: [
        {
          program: {
            ...program,
            completion: parseCompletionRequirements("<p>1. FSL122H1</p>"),
          } as DegreeProgram,
          overrides: new Set<string>(),
        },
      ],
    };
    const [pick] = suggest({ ...french, completed: { FSL120H1: 90 } });

    expect(pick?.code).toBe("FSL122H1");
    expect(pick?.check).toBeNull();
    expect(suggest({ ...french, completed: {} })[0]?.check).toBe("Check its prerequisites");
  });

  it.each([
    ["60% or higher in CSC148H1", "Needs 60% in CSC148H1"],
    ["60% or higher in (CSC148H1/ CSC148H5)", "Needs 60% in CSC148H1"],
    ["A minimum grade of 78% is required in CSC148H1", "Needs 78% in CSC148H1"],
    // IRE395H1's wording
    ["at least 68% in 0.5 credit in CSC", "Prerequisite: at least 68% in 0.5 credit in CSC"],
  ])("explains the prerequisite %s", (prereq, check) => {
    const graded = [...courses, course("CSC258H1", "S", { prereq })];
    const pick = suggest({
      graph: buildRequisiteGraph(graded),
      programs: [
        {
          program: {
            ...program,
            completion: parseCompletionRequirements("<p>1. CSC258H1</p>"),
          } as DegreeProgram,
          overrides: new Set(),
        },
      ],
      completed: { CSC148H1: null },
    }).find(({ code }) => code === "CSC258H1");

    expect(pick!.check).toBe(check);
  });

  it("leaves restricted courses out of breadth picks", () => {
    expect(codes()).toContain("SOC100H1");
    expect(codes()).not.toContain("RSM100H1");
  });

  it("adds breadth until the requirement is met", () => {
    const soc = suggest().find((pick) => pick.code === "SOC100H1");
    expect(soc).toMatchObject({ programs: [], breadth: [3] });

    const breadthAssignments = {
      AAA100Y5: 1, BBB100Y5: 2, CCC100Y5: 4, DDD100Y5: 5,
    } as const;
    expect(
      codes({
        completed: Object.fromEntries(Object.keys(breadthAssignments).map((code) => [code, null])),
        breadthAssignments,
      }),
    ).not.toContain("SOC100H1");
  });

  it("treats a program's long elective list as options", () => {
    const electives = {
      ...program,
      completion: parseCompletionRequirements(
        `<p>(0.5 credits)</p><p>STA247H1, STA257H1, CSC108H1</p>`,
      ),
    } as DegreeProgram;
    const pick = suggest({
      target: planningTerms("fall")[0],
      programs: [{ program: electives, overrides: new Set() }],
    }).find(({ code }) => code === "CSC108H1");

    expect(pick!.programs[0]!.required).toBe(false);
  });
});
