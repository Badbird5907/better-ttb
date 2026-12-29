import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Course } from "@better-ttb/shared";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("a", { href: "#" }, children),
}));

import { CoursePathView } from "./course-path-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as completedStore from "@/stores/completed-courses";
import { getRequisiteGraph } from "@/lib/requisites/use-graph";
import {
  computeUnlockedCourses,
  flattenRequirementRows,
  summarizeRows,
} from "./path-utils";

function course(
  code: string,
  name: string,
  prerequisitesText: string | null,
  corequisitesText: string | null = null,
): Course {
  return {
    id: code,
    code,
    sectionCode: "F",
    name,
    cmCourseInfo: {
      description: null,
      prerequisitesText,
      corequisitesText,
      exclusionsText: null,
      recommendedPreparation: null,
      levelOfInstruction: "undergraduate",
      breadthRequirements: [],
      distributionRequirements: [],
      division: "ARTSC",
    },
  } as unknown as Course;
}

const catalog: Course[] = [
  course("CSC108H1", "Introduction to Computer Programming", null),
  course("CSC148H1", "Introduction to Computer Science", "CSC108H1"),
  course("MAT135H1", "Calculus I(A)", null),
  course("MAT137Y1", "Calculus with Proofs", null),
  course(
    "CSC236H1",
    "Introduction to the Theory of Computation",
    "CSC148H1; MAT135H1/MAT137Y1",
    "STA247H1",
  ),
  course("CSC263H1", "Data Structures and Analysis", "CSC236H1"),
  course("CSC373H1", "Algorithm Design", "CSC236H1, CSC263H1"),
];

describe("CoursePathView", () => {
  it("renders before/after zones without crashing", () => {
    completedStore.useCompletedCoursesStore.setState({ courses: { CSC108H1: 88 } });

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CoursePathView, {
          code: "CSC236H1",
          courses: catalog,
        }),
      ),
    );

    expect(html).toContain("CSC236H1");
    expect(html).toContain("Before you can take");
    expect(html).toContain("unlocks");
    expect(html).toContain("CSC148H1");
    expect(html).toContain("MAT137Y1");
    expect(html).toContain("CSC263H1");
    expect(html).toContain("Take together");
    // Unmet, in-catalog prerequisites offer an inline "what does THAT need"
    // toggle; leaf courses without prerequisites do not.
    expect(html).toContain("Show prerequisites for CSC148H1");
    expect(html).not.toContain("Show prerequisites for MAT135H1");
  });

  it("shows verified credit progress in the header, summary and requirement row", () => {
    const initial = completedStore.useCompletedCoursesStore.getInitialState();
    const render = (courses: Record<string, number | null>, rule = "0.5 credit in CSC") => {
      const spy = vi.spyOn(completedStore, "useCompletedCoursesStore")
        .mockImplementation((select) => select({ ...initial, courses }));
      try {
        return renderToStaticMarkup(
          <TooltipProvider>
            <CoursePathView
              code="CSC300H1"
              courses={[course("CSC300H1", "Computers and Society", rule)]}
            />
          </TooltipProvider>,
        );
      } finally {
        spy.mockRestore();
      }
    };
    const html = render({ CSC148H1: null, CSC207H1: null });
    expect(html).toContain("Prerequisites met");
    expect(html).toContain("1 requirement · 1 satisfied");
    expect(html).toContain("Requirement 1 satisfied");
    expect(html).toContain("1.0 earned");
    expect(html).not.toContain("unverified");

    const missing = render({ MAT137Y1: null });
    expect(missing).toContain("Prerequisites not met");
    expect(missing).toContain("0.0 earned");
    expect(missing).not.toContain("unverified");

    const unclear = render({ CSC148H1: null }, "0.5 credit in CSC with permission");
    expect(unclear).toContain("Prerequisites need review");
    expect(unclear).toContain("1 unverified");
  });

  it("counts a zero-credit work term as nothing earned", () => {
    const initial = completedStore.useCompletedCoursesStore.getInitialState();
    const courses = { INT300H1: null, HIS101Y1: null, LIN101H1: null };
    const spy = vi.spyOn(completedStore, "useCompletedCoursesStore")
      .mockImplementation((select) => select({ ...initial, courses }));
    const render = (rule: string) =>
      renderToStaticMarkup(
        <TooltipProvider>
          <CoursePathView
            code="CAS413H1"
            courses={[
              course("CAS413H1", "Asia and Globalization", rule),
              { ...course("INT300H1", "Internship", null), maxCredit: 0 },
            ]}
          />
        </TooltipProvider>,
      );
    try {
      expect(render("2.0 credits")).toContain("1.5 earned");
      expect(render("2.0 credits")).toContain("Prerequisites not met");
      expect(render("1.5 credits")).toContain("Prerequisites met");
      // The LIN101H1 that is named does not count again, so no total is shown.
      const additional = render("LIN101H1, 0.5 additional LIN credit");
      expect(additional).toContain("Not met");
      expect(additional).not.toContain("earned");
    } finally {
      spy.mockRestore();
    }
  });

  it("only says there are no prerequisites when the text says so", () => {
    const render = (code: string, rule: string) =>
      renderToStaticMarkup(
        <TooltipProvider>
          <CoursePathView code={code} courses={[course(code, "Course", rule)]} />
        </TooltipProvider>,
      );

    expect(render("LIN104H5", "This course has no prerequisites.")).toContain("No prerequisites");
    // The rule names only the course itself, so nothing is left to check.
    const itself = render("HMB496Y1", "Placement in HMB496Y1");
    expect(itself).toContain("Prerequisites need review");
    expect(itself).not.toContain("No prerequisites");
  });

  it("names the students each list is for", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <CoursePathView
          code="BCH374Y1"
          courses={[
            course(
              "BCH374Y1",
              "Research Project in Biochemistry",
              "For Specialist: BCH242Y1 (75% or higher); BIO230H1. For Major: BCH210H1 (80% or higher); BIO230H1.",
            ),
          ]}
        />
      </TooltipProvider>,
    );

    expect(html).toContain("For Specialist: all of");
    expect(html).toContain("For Major: all of");
  });

  it("summarizes rows and unlocks against completed courses", () => {
    const graph = getRequisiteGraph(catalog);
    const rows = flattenRequirementRows(
      graph.nodes.get("CSC236H1")?.requisites.prereq?.root ?? null,
    );

    expect(rows).toHaveLength(2);
    expect(summarizeRows(rows, {})).toEqual({
      total: 2,
      satisfied: 0,
      unverified: 0,
    });
    expect(
      summarizeRows(rows, { CSC148H1: null, MAT137Y1: null }),
    ).toEqual({ total: 2, satisfied: 2, unverified: 0 });

    const unlocked = computeUnlockedCourses(graph, "CSC236H1", {
      CSC148H1: null,
    });

    expect(unlocked.map((entry) => [entry.code, entry.status])).toEqual([
      ["CSC263H1", "readyAfter"],
      ["CSC373H1", "blocked"],
    ]);

    // CSC373H1 needs CSC263H1 too, so it stays blocked; once both are done it
    // flips to "ready".
    const withBoth = computeUnlockedCourses(graph, "CSC236H1", {
      CSC236H1: null,
      CSC263H1: null,
    });

    expect(
      withBoth.find((entry) => entry.code === "CSC373H1")?.status,
    ).toBe("ready");
  });
});
