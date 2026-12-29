// @vitest-environment happy-dom
import type { Course } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { evaluateEligibility } from "@/lib/requisites/eligibility";
import type { EligibilityContext, RuleResult } from "@/lib/requisites/eligibility-types";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { PlanRequirements } from "./plan-check";

vi.mock("@/lib/requisites/eligibility", () => ({ evaluateEligibility: vi.fn() }));
vi.mock("@/lib/requisites/use-eligibility", () => ({
  useEligibilityContext: vi.fn(),
  eligibilityLabel: (status: string) => ({
    review: "Needs review", missing: "Missing", "grade-pending": "Grade pending",
    "none-listed": "None listed", "on-track": "On track",
  })[status],
}));

const fall = csc108Course;
const winter: Course = {
  ...fall, code: "STA238H1", sectionCode: "S", cmCourseInfo: null,
};
const fullYear: Course = { ...winter, code: "MAT133Y1", sectionCode: "Y" };
const graph = buildRequisiteGraph([fall, { ...winter, sectionCode: "F" }, winter, fullYear]);
const context: EligibilityContext = {
  planned: [{ courseCode: fullYear.code, sectionCode: "Y" }, { courseCode: winter.code, sectionCode: "S" }],
  completed: {}, permissions: new Set(), historyComplete: false,
};
const none: RuleResult = { status: "none-listed", reasons: [], options: [] };
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(container));
  vi.mocked(useEligibilityContext).mockReturnValue(context);
});

afterEach(async () => {
  await React.act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("keeps one collapsed summary, prioritizes missing rules and opens exact offerings without editing pins", async () => {
  const open = vi.fn();
  const original = structuredClone(context.planned);
  vi.mocked(evaluateEligibility).mockImplementation((course, _, trial) => {
    if (course === winter) {
      const prereq: RuleResult = { status: "grade-pending", reasons: ["STA237H1 grade pending"], options: [] };
      const coreq: RuleResult = trial.planned.some((p) => p.courseCode === fall.code)
        ? { ...none, status: "on-track" }
        : { status: "missing", reasons: ["Take a programming course"], options: [fall.code] };
      return { ...coreq, prereq, coreq };
    }
    if (course === fullYear) {
      const review: RuleResult = { ...none, status: "review", reasons: ["Confirm previous study"] };
      return { ...review, prereq: review, coreq: none };
    }
    return { ...none, prereq: none, coreq: none };
  });
  await React.act(() => root.render(<PlanRequirements graph={graph} selected={[]} onOpenCourse={open} />));
  const details = container.querySelector("details")!;
  expect(details.open).toBe(false);
  const summary = details.querySelector("summary")!;
  expect(summary.textContent).toContain("2 of 2");
  expect(summary.textContent).not.toContain("STA237H1");
  await React.act(() => summary.click());
  expect(details.open).toBe(true);
  expect(details.textContent).toContain("unconfirmed");
  const [first, second] = details.querySelectorAll("li");
  expect(first?.textContent).toContain("Prerequisites · Grade pending");
  expect(first?.textContent).toContain("STA237H1 grade pending");
  expect(first?.textContent).toContain("Corequisites · Missing");
  expect(first?.textContent).toContain("Take a programming course");
  expect(second?.textContent).toContain("Needs review");
  expect(second?.textContent).toContain("Confirm previous study");
  const buttons = [...details.querySelectorAll("button")];
  expect(buttons.map((button) => button.textContent)).toEqual([
    "STA238H1 · Winter", "CSC108H1 · Fall", "MAT133Y1 · Full year",
  ]);
  await React.act(() => buttons.forEach((button) => button.click()));
  expect(open.mock.calls).toEqual([["STA238H1:S"], ["CSC108H1:F"], ["MAT133Y1:Y"]]);
  expect(context.planned).toEqual(original);
});

it("does not claim eligibility with incomplete history, and clears stale results when the plan changes", async () => {
  vi.mocked(evaluateEligibility).mockReturnValue({ ...none, prereq: none, coreq: none });
  const render = () => React.act(() => root.render(<PlanRequirements graph={graph} selected={[]} onOpenCourse={vi.fn()} />));
  await render();
  expect(container.querySelector("summary")?.textContent).toContain("History unconfirmed");
  expect(container.textContent).not.toMatch(/eligible|no issues/i);
  expect(container.textContent).toContain("None listed");
  vi.mocked(useEligibilityContext).mockReturnValue({ ...context, historyComplete: true });
  const planned = { ...none, status: "on-track" as const };
  vi.mocked(evaluateEligibility).mockReturnValue({ ...planned, prereq: planned, coreq: none });
  await render();
  expect(container.textContent).toContain("On track");
  expect(container.textContent).not.toContain("History unconfirmed");
  vi.mocked(useEligibilityContext).mockReturnValue({ ...context, planned: [] });
  await render();
  expect(container.textContent).toBe("");
});
