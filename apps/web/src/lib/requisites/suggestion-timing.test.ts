import { parseCompletionRequirements, type Course, type DegreeProgram, type SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildBreadthIndex } from "@/lib/degree/breadth";
import { planningTerms, suggestCourses, type SuggestionInput } from "@/lib/degree/suggestions";
import { buildRequisiteGraph } from "./graph";

function course(code: string, sectionCode: SectionCode, exclusionsText = "", corequisitesText = "") {
  return {
    code,
    sectionCode,
    name: code,
    maxCredit: code.includes("Y") ? 1 : 0.5,
    primaryTeachMethod: "LEC",
    breadths: [],
    sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
    cmCourseInfo: { exclusionsText, corequisitesText },
  } as unknown as Course;
}

const [fall, winter] = planningTerms("fall");
const pin = (courseCode: string, sectionCode: SectionCode) => ({ courseCode, sectionCode, chosen: {} });

function suggest(courses: Course[], needs: string, input: Partial<SuggestionInput> = {}) {
  const program = {
    id: "P", name: "Major", completion: parseCompletionRequirements(`<p>1. ${needs}</p>`),
  } as DegreeProgram;
  return suggestCourses({
    target: fall,
    graph: buildRequisiteGraph(courses),
    programs: [{ program, overrides: new Set() }],
    completed: {},
    historyComplete: true,
    permissions: new Set(),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: 4,
    ...input,
  });
}

describe("exclusion timing in suggestions", () => {
  const stats = "Any of STA220H1/ STA255H1/ STA238H1/ ECO220Y1 taken previously or concurrently";
  const physics = "Any PHY course taken previously or concurrently (except PHY196H1/ PHY197H1/ PHY202H1)";

  it.each([
    ["STA130H1", stats, "STA220H1"],
    ["PHY100H1", physics, "PHY131H1"],
  ])("checks %s's exclusion in both directions, but allows the later course afterwards", (first, text, second) => {
    const courses = [course(first, "F", text), course(first, "S", text), course(second, "F"), course(second, "S")];
    expect(suggest(courses, second, { pinned: [pin(first, "F")] })).toEqual([]);
    expect(suggest(courses, first, { pinned: [pin(second, "F")] })).toEqual([]);
    expect(suggest(courses, second, { pinned: [pin(first, "S")] })).toEqual([]);
    expect(suggest(courses, first, { pinned: [pin(second, "S")] })[0]?.code).toBe(first);
    expect(suggest(courses, second, { target: winter, pinned: [pin(first, "F")] })[0]?.code).toBe(second);
    expect(suggest(courses, second, { completed: { [first]: null } })[0]?.code).toBe(second);
    expect(suggest(courses, first, { completed: { [second]: null } })).toEqual([]);
    expect(suggest(courses, `${first} and ${second}`).map((pick) => pick.code)).toEqual([first]);
  });

  it("checks both halves of a full-year ECO220Y1 against STA130H1", () => {
    const courses = [course("STA130H1", "S", stats), course("ECO220Y1", "Y")];
    expect(suggest(courses, "ECO220Y1", { pinned: [pin("STA130H1", "S")] })).toEqual([]);
    expect(suggest(courses, "STA130H1", { target: winter, assumed: ["ECO220Y1"] })).toEqual([]);
    expect(suggest(courses, "ECO220Y1", { target: planningTerms("winter")[1], pinned: [pin("STA130H1", "S")] })[0]?.code)
      .toBe("ECO220Y1");
  });

  it("respects the PHY100H1 exceptions and GER205H1's previous-only limit", () => {
    const courses = [course("PHY100H1", "F", physics), course("PHY202H1", "F"),
      course("GER205H1", "F", "GER300Y1 and GER301H1 taken previously."), course("GER301H1", "F")];
    expect(suggest(courses, "PHY202H1", { pinned: [pin("PHY100H1", "F")] })[0]?.code).toBe("PHY202H1");
    expect(suggest(courses, "GER205H1", { pinned: [pin("GER301H1", "F")] })[0]?.code).toBe("GER205H1");
    expect(suggest(courses, "GER205H1", { completed: { GER301H1: null } })).toEqual([]);
  });
});

describe("corequisite hints", () => {
  it("does not recommend one half of MAT247H1's pair as an alternative to the other", () => {
    const raw = "(MAT158H1, MAT159H1)/ MAT157Y1/ (MAT157H5, MAT159H5)";
    const check = (...done: string[]) => suggest([course("MAT247H1", "S", "", raw)], "MAT247H1", {
      target: winter,
      completed: Object.fromEntries(["MAT240H1", ...done].map((code) => [code, 85])),
    })[0]?.check;
    expect(check()).toBe("Check its corequisites");
    expect(check("MAT158H1")).toBe("Check its corequisites");
    expect(check("MAT159H1")).toBe("Check its corequisites");
    expect(check("MAT158H1", "MAT159H1")).toBeNull();
    expect(check("MAT157Y1")).toBeNull();
    const simple = course("STA238H1", "F", "", "CSC108H1/ CSC110Y1/ CSC148H1");
    expect(suggest([simple], "STA238H1")[0]?.check).toBe("Take it with CSC108H1 or CSC110Y1");
  });
});
