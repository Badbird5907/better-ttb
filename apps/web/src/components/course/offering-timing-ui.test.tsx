// @vitest-environment happy-dom
import type { Course } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { CoursePathView } from "@/components/degree/course-path-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import * as eligibility from "@/lib/requisites/use-eligibility";
import { RequisiteView } from "./requisite-view";
import { checkCourse } from "./rule-view";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));

const context = {
  completed: { BIOB90H3: 85, BIOC12H3: 90 }, historyComplete: true, planned: [], permissions: new Set<string>(),
};

async function show(course: Course, kind: "prereq" | "coreq", verify: (details: HTMLElement, path: HTMLElement) => void | Promise<void>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(eligibility, "useEligibilityContext").mockReturnValue(context);
  const host = document.createElement("div");
  const root = createRoot(host);
  const check = checkCourse(course, buildRequisiteGraph([course]), context);
  const html = course.cmCourseInfo?.[kind === "prereq" ? "prerequisitesText" : "corequisitesText"] ?? null;
  try {
    await React.act(() => root.render(
      <TooltipProvider>
        <div><RequisiteView check={check} kind={kind} title="Rules" html={html} /></div>
        <div><CoursePathView code={course.code} courses={[course]} /></div>
      </TooltipProvider>,
    ));
    await verify(host.children[0] as HTMLElement, host.children[1] as HTMLElement);
  } finally {
    await React.act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
}

it("BIOC90H3 shows the concurrent deadline even beside a recorded grade", async () => {
  const content = "Students must be concurrently enrolled in at least one of the following co-requisites [BIOC12H3, BIOC20H3, BIOC32H3, or BIOC61H3].";
  const course = {
    code: "BIOC90H3", sectionCode: "F", cmCourseInfo: { prerequisitesText: "BIOB90H3" }, notes: [{ content }],
  } as unknown as Course;
  await show(course, "coreq", (details, path) => {
    for (const view of [details, path]) {
      expect(view.textContent).toContain("90% · Missing");
      expect(view.textContent).toContain("Take concurrently");
      expect(view.textContent).toContain(content);
      expect(view.textContent).not.toContain("Complete beforehand or take together");
    }
  });
});

it("MGT325H5 distinguishes the prior exemption in both views", async () => {
  const course = {
    code: "MGT325H5", sectionCode: "F", cmCourseInfo: {
      corequisitesText: "<p>MGT321H5 and MGT322H5* and MGT323H5</p><p>*Students who have completed MGT225H5 do not require MGT322H5 as corequisite or prerequisite.</p>",
    },
  } as unknown as Course;
  await show(course, "coreq", (details, path) => {
    for (const view of [details, path]) {
      expect(view.textContent).toContain("Complete beforehand");
      expect(view.textContent).not.toContain("Complete beforehand or take together");
      expect(view.textContent).toContain("MGT225H5");
    }
  });
});

it("keeps HLTA20H3's substitute visible beside the original school prerequisite", async () => {
  const note = "Students that have not taken Grade 12 Biology must enroll and successfully pass BIOA11H3 before enrolling in HLTA20H3.";
  const course = {
    code: "HLTA20H3", sectionCode: "S", cmCourseInfo: { prerequisitesText: "Grade 12 Biology", note },
  } as unknown as Course;
  await show(course, "prereq", async (details, path) => {
    for (const view of [details, path]) {
      expect(view.textContent).toContain(note);
      const original = view.querySelector<HTMLButtonElement>('button[aria-label^="Show original"]');
      expect(original).toBeTruthy();
      await React.act(() => original!.click());
      expect(view.textContent).toContain(note);
      expect(view.textContent).toContain("Grade 12 Biology");
    }
  });
});
