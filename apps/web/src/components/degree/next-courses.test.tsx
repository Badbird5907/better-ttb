// @vitest-environment happy-dom
import { parseCompletionRequirements, type Course, type DegreeProgram } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { buildBreadthIndex } from "@/lib/degree/breadth";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { NextCoursesPanel } from "./next-courses";
import { useBreadthIndex } from "./use-breadth";

vi.mock("./use-breadth", () => ({ useBreadthIndex: vi.fn() }));
vi.mock("@/lib/requisites/use-eligibility", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/requisites/use-eligibility")>(),
  useEligibilityContext: vi.fn(),
}));
vi.mock("@/stores/term", () => ({
  useTermStore: (select: (state: { term: string }) => unknown) => select({ term: "fall" }),
}));

it("shows both checks and opens the offering whose requirements were checked", async () => {
  const courses = ["F", "S"].map((sectionCode) => ({
    code: "FSL226H1",
    name: "French",
    sectionCode,
    maxCredit: 0.5,
    primaryTeachMethod: "LEC",
    breadths: [],
    sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
    cmCourseInfo: {
      prerequisitesText: "FSL221Y1/ FSL222H1",
      corequisitesText: sectionCode === "S"
        ? "FSL321Y1/FSL320H1/FSL322H1, as determined by the French Placement Test"
        : "",
    },
  })) as unknown as Course[];
  const program = {
    id: "P", name: "French", completion: parseCompletionRequirements("<p>1. FSL226H1</p>"),
  } as DegreeProgram;
  vi.mocked(useEligibilityContext).mockReturnValue({
    planned: Array.from({ length: 5 }, (_, i) => ({ courseCode: `HIS20${i}H1`, sectionCode: "F" })),
    completed: { FSL320H1: 75 }, historyComplete: false, permissions: new Set(),
  });
  vi.mocked(useBreadthIndex).mockReturnValue(buildBreadthIndex(courses));
  const open = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await React.act(() => root.render(
      <NextCoursesPanel programs={[program]} graph={buildRequisiteGraph(courses)} onOpenCourse={open} />,
    ));
    expect(container.textContent).toContain("Needs review");
    expect(container.textContent).toContain("Check its prerequisites");
    expect(container.textContent).toContain("Check its corequisites");
    expect(container.textContent).toContain("French Placement Test");
    await React.act(() => container.querySelector<HTMLButtonElement>('button[title="French"]')!.click());
    expect(open).toHaveBeenCalledWith("FSL226H1", "S");
  } finally {
    await React.act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
