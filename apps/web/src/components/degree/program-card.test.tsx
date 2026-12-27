import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DegreeProgram, ProgramCatalog } from "@better-ttb/shared";
import { evaluateProgram, parseCompletionRequirements } from "@better-ttb/shared";

import { creditWeightsFromCompleted } from "@/components/completed-courses/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as completedStore from "@/stores/completed-courses";
import { ProgramCard, ProgramProgressSummary } from "./program-card";
import { ProgramYearDialog } from "./program-year-dialog";

// Render dialog contents inline because the server has no portal target.
vi.mock("@/components/ui/dialog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/dialog")>()),
  DialogContent: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

const program: DegreeProgram = {
  id: "TEST0001",
  code: "TEST0001",
  slug: "test",
  title: "Test Program",
  name: "Test Program",
  degree: null,
  type: "major",
  sections: [],
  changed: "2026-01-01T00:00:00+00:00",
  url: "https://example.invalid/program/test",
  enrolmentRawHtml: null,
  completion: parseCompletionRequirements(
    // A one-course clause caps even a misread grade at the course's weight.
    // Leave enough room here to actually detect the raw-grade regression.
    "<p>(4.0 credits)</p> <p>1. 4.0 credits from PHL courses</p>",
  ),
  courseCodes: [],
};

/**
 * The completed-courses store holds grades; `evaluateProgram` reads numbers as
 * credit weights. The two maps have the same shape, so the conversion at the
 * seam is the only thing keeping a graded course from counting as 78 credits.
 */
describe("creditWeightsFromCompleted", () => {
  it("drops grades so courses are weighed by their code", () => {
    expect(creditWeightsFromCompleted({ PHL200Y1: 78, CSC108H1: null })).toEqual({
      PHL200Y1: null,
      CSC108H1: null,
    });
  });

  it("keeps program progress identical whether or not a grade is recorded", () => {
    const graded = evaluateProgram(
      program,
      creditWeightsFromCompleted({ PHL200Y1: 78 }),
      new Set(),
    );
    const ungraded = evaluateProgram(
      program,
      creditWeightsFromCompleted({ PHL200Y1: null }),
      new Set(),
    );

    expect(graded.earnedCredits).toBe(1);
    expect(graded.percent).toBe(25);
    expect(graded).toEqual(ungraded);
  });

  it("guards the regression: raw grades inflate progress to 100%", () => {
    const raw = evaluateProgram(program, { PHL200Y1: 78 }, new Set());

    expect(raw.earnedCredits).toBe(4);
    expect(raw.percent).toBe(100);
  });
});

describe("published Mathematics Major requirements", () => {
  const catalog: ProgramCatalog = JSON.parse(
    readFileSync(new URL("../../../public/programs.json", import.meta.url), "utf8"),
  );
  const major = catalog.programs.find((entry) => entry.id === "ASMAJ1165")!;
  const run = (...codes: string[]) =>
    evaluateProgram(
      major,
      Object.fromEntries(codes.map((code) => [code, null])),
      new Set(),
    );

  it("ships the parser output and counts only the numbered requirements", () => {
    expect(major.completion).toEqual(
      parseCompletionRequirements(major.completion!.rawHtml),
    );
    const progress = run("MAT135H1", "MAT136H1", "MAT223H1", "MAT224H1", "CSC401H1");
    expect(progress).toMatchObject({
      earnedCredits: 2,
      totalCredits: 7.5,
      totalClauses: 7,
    });
    expect(progress.clauses["0.2"]).toMatchObject({
      status: "partial",
      earnedCredits: 1,
    });
    expect(progress.clauses["0.3"]?.status).toBe("met");
    expect(run("MAT223H1", "MAT240H1").clauses["0.3"]?.status).toBe("partial");
  });

  it("only highlights an elective pool when its own pathway claimed the course", () => {
    const initial = completedStore.useCompletedCoursesStore.getInitialState();
    const render = (...codes: string[]) => {
      const courses = Object.fromEntries(codes.map((code) => [code, null]));
      const spy = vi.spyOn(completedStore, "useCompletedCoursesStore")
        .mockImplementation((select) => select({ ...initial, courses }));
      try {
        return renderToStaticMarkup(
          <TooltipProvider>
            <ProgramCard program={major} defaultExpanded graph={null} onOpenCourse={() => {}} />
          </TooltipProvider>,
        );
      } finally {
        spy.mockRestore();
      }
    };

    const pool = "0.5 credits APM/MAT 200+ courses";
    const fulfilled = `Fulfilled:</span>${pool}`;
    const screenshot = render("MAT135H1", "MAT136H1", "MAT223H1", "MAT224H1");
    expect(screenshot).toContain("1.0 / 2.5 cr");
    expect(screenshot).toContain(pool);
    expect(screenshot).not.toContain(fulfilled);
    expect(render("MAT135H1", "MAT136H1", "MAT246H1")).not.toContain(fulfilled);
    expect(render("MAT157Y1", "MAT237Y1")).not.toContain(fulfilled);
    expect(render("MAT157Y1", "MAT237Y1", "APM236H1")).toContain(fulfilled);
  });

  it("does not give advanced electives to an unselected introductory pathway", () => {
    const progress = run("MAT309H1", "MAT363H1", "APM348H1", "MAT401H1");
    expect(progress.clauses["0.10"]).toMatchObject({ status: "met", earnedCredits: 2 });
  });

  it("completes a valid plan once, reserving the required upper-level credit", () => {
    const base = [
      "MAT157Y1",
      "APM236H1",
      "MAT237Y1",
      "MAT223H1",
      "MAT224H1",
      "MAT244H1",
      "CSC300H1",
      "MAT301H1",
      "MAT334H1",
      "MAT309H1",
      "MAT335H1",
      "MAT344H1",
    ];
    expect(run(...base, "MAT363H1")).toMatchObject({ earnedCredits: 7, metClauses: 6 });
    const full = run(...base, "MAT401H1");
    expect(full).toMatchObject({ earnedCredits: 7.5, metClauses: 7, percent: 100 });
    const claimed = Object.values(full.clauses).flatMap(
      (clause) => clause.matchedCourses,
    );
    expect(new Set(claimed).size).toBe(claimed.length);
  });
});

describe("ProgramProgressSummary", () => {
  const props = {
    earnedCredits: 0,
    totalCredits: 4,
    percent: 0,
    metClauses: 0,
    totalClauses: 3,
  };

  it("reports met requirements and a progress bar for a parsed program", () => {
    const html = renderToStaticMarkup(
      React.createElement(ProgramProgressSummary, props),
    );

    expect(html).toContain("0/3 requirements met");
    expect(html).toContain('role="progressbar"');
  });

  it("reports nothing countable when the requirements could not be parsed", () => {
    const html = renderToStaticMarkup(
      React.createElement(ProgramProgressSummary, { ...props, parsed: false }),
    );

    // No "0/3 requirements met" beside requirements we never parsed.
    expect(html).not.toContain("requirements met");
    expect(html).not.toContain('role="progressbar"');
    expect(html).toContain("4.0");
  });
});

it("asks for program enrolment before adding a program and offers a planning option", () => {
  const html = renderToStaticMarkup(
    <ProgramYearDialog program={program} onCancel={() => {}} onAdd={() => {}} />,
  );
  expect(html).toContain("When did you join this program?");
  expect(html).toContain("first enrolled in this program");
  expect(html).toContain('value="2025-26">Mar–Sep 2026 · 2025–26 calendar');
  expect(html).toContain("Just exploring");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Add program/);
});

describe("archived program card", () => {
  it("shows the selected year and links to the printed requirements", () => {
    const archived = {
      ...program,
      id: "TEST0001@2025-26",
      url: "https://artsci.calendar.utoronto.ca/sites/default/files/PDFs/2025-26_ARTSCI_Calendar.pdf#page=975",
    };
    const html = renderToStaticMarkup(
      <ProgramCard program={archived} defaultExpanded graph={null} onOpenCourse={() => {}} />,
    );
    expect(html).toContain("Requirements year for Test Program");
    expect(html).toContain('value="2025-26" selected=""');
    expect(html).toContain("2025–26 calendar PDF");
    expect(html).toContain("2025–26 · Mar–Sep 2026 intake");
    expect(html).toContain("when you first enrolled in this program");
    expect(html).toContain("Degree Explorer");
    expect(html).toContain(archived.url);
  });
});
