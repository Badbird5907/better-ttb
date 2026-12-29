import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";
import { creditWeightsFromCompleted } from "@/components/completed-courses/utils";
import { evaluateEligibility } from "./eligibility";
import { buildRequisiteGraph } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq, type CompletedCourses } from "./satisfies";

function check(prerequisitesText: string, completed: CompletedCourses, retake = false) {
  const course = { code: "BCH210H1", sectionCode: "S", cmCourseInfo: { prerequisitesText } } as Course;
  return evaluateEligibility(course, buildRequisiteGraph([course, { code: "CHM135H1", sectionCode: "F" } as Course]), {
    completed, historyComplete: true, permissions: new Set(),
    planned: retake ? [{ courseCode: "CHM135H1", sectionCode: "F" }] : [],
  });
}

describe("passing marks in manually entered or restored history", () => {
  const chemistry = "Successful completion of (CHM135H1, CHM136H1)/CHM151Y1";
  it.each([0, 49])("keeps a %i%% record out of single, grouped and credit rules", (mark) => {
    const completed = Object.freeze({ CHM151Y1: mark, CHM135H1: 80, CHM136H1: mark });
    for (const raw of ["CHM151Y1", chemistry, "1.0 credit in CHM", "1.0 credit from CHM135H1, CHM136H1, CHM151Y1"]) {
      expect(check(raw, completed).status, raw).toBe("missing");
      expect(evaluateReq(parseRequisite(raw).root, completed), raw).toBe("unmet");
    }
    expect(creditWeightsFromCompleted(completed)).toEqual({ CHM135H1: null });
    expect(check(chemistry, { ...completed, CHM136H1: 50 }).status).toBe("met");
    expect(check(chemistry, { ...completed, CHM151Y1: null }).status).toBe("met");
    expect(check("minimum of 60% in CHM151Y1", { CHM151Y1: null }).status).toBe("grade-pending");
    expect(completed.CHM151Y1).toBe(mark);
  });

  it("allows an earlier planned retake to replace a failed attempt without conferring a pass", () => {
    expect(check(chemistry, { CHM135H1: 49, CHM136H1: 65 }, true).status).toBe("on-track");
    expect(check("minimum of 60% in CHM135H1", { CHM135H1: 49 }, true).status).toBe("grade-pending");
  });
});
