import { FALL_2026, WINTER_2027, type Course, type SectionCode } from "@better-ttb/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { checkPlan } from "./plan-check";
import { evaluateEligibility } from "./requisites/eligibility";
import type { EligibilityContext, EligibilityResult, EligibilityStatus } from "./requisites/eligibility-types";
import { buildRequisiteGraph } from "./requisites/graph";
import { courseKey } from "./timetable";

vi.mock("./requisites/eligibility", () => ({ evaluateEligibility: vi.fn() }));

function offering(code: string, sectionCode: SectionCode, exclusionsText = ""): Course {
  const session = sectionCode === "S" ? WINTER_2027 : FALL_2026;
  const lecture = csc108Course.sections[0]!;
  return {
    ...csc108Course, code, sectionCode,
    cmCourseInfo: { ...csc108Course.cmCourseInfo!, exclusionsText },
    sections: [{
      ...lecture,
      meetingTimes: [{ ...lecture.meetingTimes[0]!, sessionCode: session }],
      deliveryModes: [{ session, mode: "INPER" }],
    }],
  };
}

const pin = ({ code, sectionCode }: Course) => ({ courseCode: code, sectionCode });
const context = (...courses: Course[]): EligibilityContext => ({
  planned: courses.map(pin), completed: {}, historyComplete: true, permissions: new Set(),
});

function result(status: EligibilityStatus, options: string[] = [], kind = "prereq"): EligibilityResult {
  const rule = { status, options, reasons: [`Check ${kind}`] };
  const none = { status: "none-listed" as const, options: [], reasons: [] };
  return { ...rule, prereq: none, coreq: none, [kind]: rule };
}

const evaluate = vi.mocked(evaluateEligibility);
beforeEach(() => {
  evaluate.mockReset().mockReturnValue(result("none-listed"));
});

describe("saved plan requirements", () => {
  it("checks the exact pins in both terms and full year with all the student's evidence", () => {
    const fall = offering("CSC258H1", "F");
    const winter = offering("CSC258H1", "S");
    const year = offering("ECO220Y1", "Y");
    const graph = buildRequisiteGraph([fall, winter, year]);
    const evidence = {
      ...context(winter, year, fall), completed: { CSC165H1: null }, faculty: "APSC",
      historyComplete: false, permissions: new Set(["ECO220Y1"]),
    };
    evaluate.mockImplementation((course) => {
      if (course === winter) return result("grade-pending");
      if (course === year) return result("review", [], "coreq");
      return result("met");
    });
    const checks = checkPlan(graph, evidence, []);
    expect(evaluate.mock.calls).toEqual([winter, year, fall].map((course) => [course, graph, evidence]));
    expect(checks.map(({ issues }) => issues)).toEqual([
      [{ label: "Prerequisites", status: "grade-pending", reasons: ["Check prereq"], options: [] }],
      [{ label: "Corequisites", status: "review", reasons: ["Check coreq"], options: [] }],
      [],
    ]);
  });

  it("does not substitute another term for missing or cancelled offerings", () => {
    const fall = offering("CSC258H1", "F");
    const winter = offering("CSC258H1", "S");
    const cancelled = { ...offering("ECO220Y1", "Y"), cancelInd: "Y" };
    const checks = checkPlan(buildRequisiteGraph([fall, cancelled]), context(winter, cancelled), []);
    expect(checks.map(({ course }) => course)).toEqual([undefined, cancelled]);
    expect(checks.map(({ issues }) => issues[0]?.status)).toEqual(["review", "review"]);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("flags timed exclusions across the plan and against history without rejecting a valid order", () => {
    const stats = "Any of STA220H1/ STA255H1/ STA238H1/ ECO220Y1 taken previously or concurrently";
    const early = offering("STA130H1", "F", stats);
    const later = offering("STA238H1", "S");
    const year = offering("ECO220Y1", "Y");
    const graph = buildRequisiteGraph([early, later, year]);
    expect(checkPlan(graph, context(early, later), []).flatMap((row) => row.issues)).toEqual([]);
    const overlap = checkPlan(graph, context(early, year), []);
    expect(overlap[0]?.issues[0]?.reasons[0]).toContain(year.code);
    expect(overlap[1]?.issues[0]?.reasons[0]).toContain(early.code);
    const retake = checkPlan(graph, { ...context(early, later), completed: { STA238H1: 70 } }, []);
    expect(retake[0]?.issues[0]?.reasons[0]).toContain(later.code);
    const history = checkPlan(graph, { ...context(early), completed: { STA238H1: null } }, []);
    expect(history[0]?.issues[0]?.reasons[0]).toContain(later.code);
  });
});

describe("course options", () => {
  it("tries each offering as planned, without converting a pin to a pass or editing the plan", () => {
    const target = offering("CSC148H1", "S");
    const first = offering("CSC108H1", "F");
    const same = offering("CSC108H1", "S");
    const year = offering("CSC110Y1", "Y");
    const evidence = context(target);
    const original = structuredClone(evidence);
    evaluate.mockImplementation((course, _, trial) => {
      if (course !== target) return result("none-listed");
      expect(trial.completed).toEqual({});
      expect(trial.planned[0]).toEqual(pin(target));
      return trial.planned[1]?.sectionCode === "F"
        ? result("on-track")
        : result("missing", [year.code, same.code, first.code]);
    });
    const graph = buildRequisiteGraph([target, year, same, first]);
    expect(checkPlan(graph, evidence, [])[0]?.issues[0]?.options).toEqual([first]);
    expect(evidence).toEqual(original);
  });

  it("allows an explicit concurrent path within prerequisites only when the engine confirms it", () => {
    const target = offering("CSC265H1", "F");
    const winter = offering("STA237H1", "S");
    const fall = offering("STA237H1", "F");
    const graph = buildRequisiteGraph([target, winter, fall]);
    evaluate.mockImplementation((course, _, trial) => {
      if (course !== target) return result("met");
      return trial.completed.CSC240H1 && trial.planned[1]?.sectionCode === "F"
        ? result("on-track") : result("missing", [fall.code]);
    });
    const check = (completed: Record<string, number>) =>
      checkPlan(graph, { ...context(target), completed }, [])[0]?.issues[0]?.options;
    expect(check({ CSC240H1: 75 })).toEqual([fall]);
    expect(check({ CSC236H1: 85 })).toEqual([]);
  });

  it("does not lose a concurrent exclusion when the same code is pinned again in winter", () => {
    const target = offering("STA238H1", "S");
    const option = offering("STA130H1", "F", "Any of STA220H1/ STA255H1 taken previously or concurrently");
    const fall = offering("STA220H1", "F");
    const winter = offering("STA220H1", "S");
    const graph = buildRequisiteGraph([target, option, fall, winter]);
    evaluate.mockImplementation((course, _, trial) => {
      if (course !== target) return result("none-listed");
      return trial.planned.some(({ courseCode }) => courseCode === option.code)
        ? result("on-track") : result("missing", [option.code]);
    });
    const options = (...courses: Course[]) => checkPlan(graph, context(target, ...courses), [])[0]?.issues[0]?.options;
    expect(options(winter)).toEqual([option]);
    expect(options(fall, winter)).toEqual([]);
    expect(options(winter, fall)).toEqual([]);
  });

  it("filters ineligible, excluded, closed, already counted and clashing options", () => {
    const target = offering("STA238H1", "S");
    const peer = offering("MAT135H1", "F", "CSC110Y1");
    const fall = offering("CSC108H1", "F");
    const winter = offering("CSC108H1", "S");
    const blocked = offering("CSC110Y1", "Y");
    const closed = offering("CSC148H1", "S");
    closed.sections[0]!.openLimitInd = "C";
    const historical = offering("STA220H1", "S", "STA255H1");
    const candidates = [blocked, closed, historical, ...["CSC111H1", "CSC120H1", "CSC121H1", "STA255H1"]
      .map((code) => offering(code, "S")), peer, fall, winter];
    const graph = buildRequisiteGraph([target, peer, ...candidates.filter((course) => course !== peer)]);
    const evidence = { ...context(target, peer), completed: { STA255H1: null } };
    evaluate.mockImplementation((course, _, trial) => {
      if (course === target) return trial.planned.length > 2
        ? result("on-track", [], "coreq")
        : result("missing", candidates.map((c) => c.code), "coreq");
      if (course.code === "CSC111H1") return result("review");
      if (course.code === "CSC120H1") return result("grade-pending");
      if (course.code === "CSC121H1") return result("missing");
      return result("none-listed");
    });
    const selected = { ...pin(peer), courseKey: courseKey(peer), section: peer.sections[0]!, teachMethod: "LEC" };
    expect(checkPlan(graph, evidence, [selected])[0]?.issues[0]?.options).toEqual([winter]);
    expect(checkPlan(graph, evidence, [])[0]?.issues[0]?.options).toEqual([fall]);
  });
});
