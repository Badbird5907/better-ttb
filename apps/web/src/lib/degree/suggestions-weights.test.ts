import {
  parseCompletionRequirements,
  type Course,
  type DegreeProgram,
} from "@better-ttb/shared";
import { expect, it } from "vitest";

import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { buildBreadthIndex } from "./breadth";
import { planningTerms, suggestCourses } from "./suggestions";

function course(code: string, maxCredit: number): Course {
  return {
    code,
    sectionCode: "S",
    primaryTeachMethod: "LEC",
    name: code,
    maxCredit,
    primaryFull: false,
    breadths: [],
    sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
    cmCourseInfo: {
      prerequisitesText: "",
      corequisitesText: "",
      exclusionsText: "",
      breadthRequirements: [],
    },
  } as unknown as Course;
}

// SCMAJ0215 lists "BIOB90H3 ... (CR/NCR 0.0 credit)" among its choices.
it("still suggests a course for a choice that a 0.0-credit project can't fill", () => {
  const courses = [course("BIOB90H3", 0), course("BIOB10H3", 0.5), course("BIOB11H3", 0.5)];
  const program = {
    id: "SCMAJ0215",
    name: "Conservation and Biodiversity",
    completion: parseCompletionRequirements(
      "<p>(8.0 credits)</p> <p>1. 0.5 credit from: BIOB10H3/ BIOB90H3</p>",
    ),
  } as DegreeProgram;
  const suggest = (...completed: string[]) => suggestCourses({
    target: planningTerms("winter")[0],
    graph: buildRequisiteGraph(courses),
    programs: [{ program, overrides: new Set() }],
    completed: Object.fromEntries(completed.map((code) => [code, null])),
    historyComplete: true,
    permissions: new Set(),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: 5,
  }).map((pick) => pick.code);

  expect(suggest("BIOB90H3")).toEqual(["BIOB10H3"]);
  expect(suggest("BIOB10H3")).toEqual([]);
});
