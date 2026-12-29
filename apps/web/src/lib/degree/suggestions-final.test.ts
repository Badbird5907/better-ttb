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
    historyComplete: true,
    permissions: new Set(),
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

describe("corequisite history for the suggested offering", () => {
  const stats = "MAT130H1/ MAT135H1/ MAT136H1/ MAT137Y1, (CSC108H1/ equivalent programming experience)/ CSC110Y1/ CSC148H1";
  const courses = [course("STA130H1", "F", stats), course("STA130H1", "S", stats),
    course("MAT135H1", "F"), course("MAT135H1", "S"), course("MAT137Y1", "Y")];
  const check = (input: Partial<SuggestionInput>) =>
    suggest(courses, "STA130H1", { completed: { CSC108H1: 85 }, ...input })[0]?.check;

  it("keeps STA130H1's fall warning when MAT135H1 starts in winter", () => {
    expect(check({ pinned: [pin("MAT135H1", "S")] })).toBe("Check its corequisites");
    expect(check({ pinned: [pin("MAT135H1", "F")] })).toBeNull();
    expect(check({ completed: { CSC108H1: 85, MAT135H1: 85 } })).toBeNull();
    expect(check({ pinned: [pin("MAT137Y1", "Y")] })).toBeNull();
  });

  it("counts earlier pins, assumed picks and overlapping terms for STA130H1", () => {
    expect(check({ target: winter, pinned: [pin("MAT135H1", "F")] })).toBeNull();
    expect(check({ target: winter, assumed: ["MAT135H1"] })).toBeNull();
    expect(check({ target: planningTerms("winter")[1], pinned: [pin("MAT135H1", "S")] })).toBeNull();
  });

  it("requires a companion by the fall start of full-year CHM151Y1", () => {
    const chemistry = course("CHM151Y1", "Y", "(MAT130H1/ MAT135H1, MAT136H1)/ MAT137Y1");
    const check = (section: SectionCode) => suggest([chemistry, course("MAT136H1", section)], "CHM151Y1", {
      completed: { MAT135H1: 85 }, pinned: [pin("MAT136H1", section)],
    })[0]?.check;
    expect(check("S")).toBe("Check its corequisites");
    expect(check("F")).toBeNull();
  });
});

describe("corequisites that need review", () => {
  it("flags DRM300Y1's conditional Group A requirement but accepts DRM220Y1 for DRM302H1", () => {
    const drama = course("DRM300Y1", "Y", "DRM220Y1 or any course from Group A if DRM220Y1 is complete");
    const alternative = course("DRM302H1", "F", "DRM220Y1 or any course from Group A.");
    const input = { completed: { DRM220Y1: 85 } };
    expect(suggest([drama], drama.code, input)[0]?.check).toBe("Check its corequisites");
    expect(suggest([alternative], alternative.code, input)[0]?.check).toBeNull();
  });

  it("keeps the placement check for FSL226H1 even after FSL320H1", () => {
    const french = course("FSL226H1", "F", "FSL321Y1/FSL320H1/FSL322H1, as determined by the French Placement Test");
    const completed = { FSL320H1: 85, FSL221Y1: 85 };
    expect(suggest([french], french.code, { completed })[0]?.check).toBe("Check its corequisites");
  });

  it("skips CHM220H1's recommendation and BMS390H1's empty corequisite", () => {
    for (const offering of [course("CHM220H1", "F", "Recommended co-requisite: MAT235Y1/ MAT237Y1"),
      course("BMS390H1", "F", "NA")]) {
      expect(suggest([offering], offering.code)[0]?.check).toBeNull();
    }
  });
});
