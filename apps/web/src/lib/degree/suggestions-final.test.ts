import { parseCompletionRequirements, type Course, type DegreeProgram, type SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { buildBreadthIndex } from "./breadth";
import { planningTerms, suggestCourses, type SuggestionInput } from "./suggestions";

function course(code: string, sectionCode: SectionCode, corequisitesText = "", exclusionsText = "") {
  return {
    code,
    sectionCode,
    name: code,
    maxCredit: sectionCode === "Y" ? 1 : 0.5,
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
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: 5,
    ...input,
  });
}

describe("a pair excluded by a pin or an earlier pick", () => {
  const proofs = course("MAT246H1", "S", "", "(MAT158H1, MAT159H1/ MAT157Y1)/ MAT157Y5/ MAT157H5/ MAT159H5");
  const courses = [proofs, course("MAT158H1", "F"), course("MAT159H1", "S")];
  const pinned = [pin("MAT246H1", "S")];

  it("checks MAT246H1 against a completed half and the proposed winter half", () => {
    const pick = (completed: SuggestionInput["completed"]) =>
      suggest(courses, "MAT159H1", { target: winter, pinned, completed })[0]?.code;
    expect(pick({ MAT158H1: 85 })).toBeUndefined();
    expect(pick({})).toBe("MAT159H1");
  });

  it("checks MAT246H1 against an earlier pin and the proposed winter half in either order", () => {
    const both = [...pinned, pin("MAT158H1", "F")];
    for (const pins of [both, [...both].reverse()]) {
      expect(suggest(courses, "MAT159H1", { target: winter, pinned: pins })).toEqual([]);
    }
    expect(suggest(courses, "MAT158H1", { pinned: [...pinned, pin("MAT159H1", "S")] })).toEqual([]);
    expect(suggest(courses, "MAT158H1", { pinned })[0]?.code).toBe("MAT158H1");
  });

  it("does not let an existing MAT246H1 conflict suppress unrelated courses", () => {
    const picks = suggest([...courses, course("PHY131H1", "S")], "PHY131H1", {
      target: winter, pinned, completed: { MAT158H1: 85, MAT159H1: 85 },
    });
    expect(picks[0]?.code).toBe("PHY131H1");
  });

  it("checks BCH242Y1's pair when the planner picks it first", () => {
    const biochemistry = [
      course("BCH242Y1", "Y", "", "BCH210H1 and BCH311H1, CHMB62H3"),
      course("BCH311H1", "F"),
    ];
    const picks = suggest(biochemistry, "BCH242Y1 and BCH311H1", { completed: { BCH210H1: 85 } });
    expect(picks.map((pick) => pick.code)).toEqual(["BCH242Y1"]);
  });
});
