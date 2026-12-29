import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Course, DegreeProgram, ProgramCatalog } from "@better-ttb/shared";
import { evaluateProgram, parseCompletionRequirements } from "@better-ttb/shared";

import { creditWeightsFromCompleted } from "@/components/completed-courses/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as inProgress from "@/lib/degree/in-progress";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import * as completedStore from "@/stores/completed-courses";
import * as degreeStore from "@/stores/degree";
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
  const shipped = catalog.programs.find((entry) => entry.id === "ASMAJ1165")!;
  const major = { ...shipped, completion: parseCompletionRequirements(shipped.completion!.rawHtml) };
  const run = (...codes: string[]) =>
    evaluateProgram(
      major,
      Object.fromEntries(codes.map((code) => [code, null])),
      new Set(),
    );

  it("counts the program-wide minimum once", () => {
    const progress = run("MAT135H1", "MAT136H1", "MAT223H1", "MAT224H1", "CSC401H1");
    expect(progress).toMatchObject({
      earnedCredits: 2,
      totalCredits: 7.5,
      totalClauses: 8,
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
    expect(run(...base, "MAT363H1")).toMatchObject({ earnedCredits: 7, metClauses: 7 });
    const full = run(...base, "MAT401H1");
    expect(full).toMatchObject({ earnedCredits: 7.5, metClauses: 8, percent: 100 });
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

describe("Engineering program card", () => {
  const catalog: ProgramCatalog = JSON.parse(
    readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
  );
  const civil = catalog.programs.find((entry) => entry.id === "AECIVBASC")!;
  const certificate = catalog.programs.find((entry) => entry.id === "AECERCYSE")!;
  // Synthetic choice to exercise fractional weights inside a nested requirement.
  const choice: DegreeProgram = {
    ...civil,
    completion: {
      ...civil.completion!,
      sections: [{
        label: "Year 1",
        credits: null,
        clauses: [{
          index: null,
          advisory: false,
          credits: 1,
          text: "Civil Engineering courses",
          courses: ["CIV100H1", "CIV191H1", "CIV201H1"],
          req: {
            kind: "allOf",
            items: [
              { kind: "course", code: "CIV100H1" },
              {
                kind: "chooseCredits",
                credits: 0.5,
                from: [
                  { kind: "course", code: "CIV191H1" },
                  { kind: "course", code: "CIV201H1" },
                ],
              },
            ],
          },
        }],
      }],
    },
  };
  const graph = buildRequisiteGraph(
    Object.entries({ APS100H1: 0.15, CIV191H1: 0.15, CIV201H1: 0.2 }).map(
      ([code, maxCredit]) => ({ code, maxCredit, sectionCode: "F" } as Course),
    ),
  );

  function render(
    entry: DegreeProgram,
    courses: Record<string, number | null> = {},
    pinned: string[] = [],
  ) {
    const initial = completedStore.useCompletedCoursesStore.getInitialState();
    const completed = vi.spyOn(completedStore, "useCompletedCoursesStore")
      .mockImplementation((select) => select({ ...initial, courses }));
    const pending = vi.spyOn(inProgress, "useInProgressCourseCodes").mockReturnValue(pinned);
    try {
      return renderToStaticMarkup(
        <TooltipProvider>
          <ProgramCard program={entry} defaultExpanded graph={graph} onOpenCourse={() => {}} />
        </TooltipProvider>,
      );
    } finally {
      pending.mockRestore();
      completed.mockRestore();
    }
  }

  it("links to the current calendar and reports checks without a degree total", () => {
    const html = render(civil, { APS100H1: 85 }, ["APS100H1", "CIV191H1", "CIV282H1"]);
    expect(html).toContain("2026–27 Engineering calendar");
    expect(html).toContain(
      'href="https://engineering.calendar.utoronto.ca/undergraduate-program-civil-engineering-aecivbasc"',
    );
    expect(html).not.toContain("Requirements year");
    expect(html).not.toContain("Degree Explorer");
    expect(html).not.toContain("calendar PDF");
    expect(html).toContain("planning only");
    expect(html).toMatch(/1\/\d+ requirements checked/);
    expect(html).not.toContain("credits counted");
    expect(html).not.toContain('role="progressbar"');
    // The calendar overrides APS100's offering and supplies the missing CIV282 weight.
    expect(html).toContain("0.25 / 0.25 cr");
    expect(html).toContain("+0.35 cr in progress");
  });

  it("keeps approval rules hand-checkable on Engineering certificates", () => {
    const initial = degreeStore.useDegreePlanStore.getInitialState();
    const { overrideKey } = evaluateProgram(certificate, {}, new Set()).clauses["0.1"]!;
    const manualOverrides = { [certificate.id]: [overrideKey, "0.0"] };
    const plan = vi.spyOn(degreeStore, "useDegreePlanStore")
      .mockImplementation((select) => select({ ...initial, manualOverrides }));
    try {
      const html = render(certificate);
      expect(html).toContain("2026–27 Engineering calendar");
      expect(html).toContain("approval of Director");
      expect(html).toContain("1/2 requirements checked");
      expect(html).toContain("Marked done");
      expect(html).toContain("Clear 1 manual check");
    } finally {
      plan.mockRestore();
    }
  });

  it("uses actual offering weights for completed and pinned choices", () => {
    const html = render(choice, { CIV191H1: 76 }, ["CIV201H1"]);
    expect(html).toContain("0.15 / 1.0 cr");
    expect(html).toContain("+0.2 cr in progress");
    // An H course worth 0.15 must not turn the nested 0.5-credit choice green.
    expect(html).not.toContain("Fulfilled:");
  });

  it("takes a choice's weight from the calendar when it has no offering", () => {
    expect(render(choice, {}, ["CIV100H1"])).toContain("+0.5 cr in progress");
  });

  it("does not infer Engineering weights from the H suffix for unlisted courses", () => {
    expect(render(choice, {}, ["CSC108H1"])).not.toContain("cr in progress");
  });

  it("uses the weight an A&S course code implies when the catalog has none", () => {
    const arts = {
      ...program,
      completion: parseCompletionRequirements("<p>1. CIV191H1</p>"),
    };
    expect(render(arts, { CIV191H1: 78 })).toContain("0.5 / 0.5 cr");
    expect(render(arts, {}, ["CIV191H1"])).toContain("+0.5 in progress");
  });
});

describe("manual requirements without individual credit amounts", () => {
  const mixed = {
    ...program,
    completion: parseCompletionRequirements(
      "<p>(4.0 credits)</p><p>1. PHL200Y1</p><p>2. Additional philosophy courses, to a total of 4.0 credits, or equivalent courses with approval.</p>",
    ),
  };
  const run = (keys: string[], entry = mixed) => evaluateProgram(entry, { PHL200Y1: 1 }, new Set(keys));

  it("requires a separate confirmation and ignores it for changed wording or an open rule", () => {
    expect(run([]).creditConfirmation).toBeUndefined();
    const all = run(["0.1"]);
    expect(all).toMatchObject({ metClauses: 2, percent: 25, creditConfirmation: { confirmed: false, counted: 1 } });
    const key = all.creditConfirmation!.overrideKey;
    expect(run([key]).percent).toBe(25);
    const confirmed = run(["0.1", key]);
    expect(confirmed).toMatchObject({ earnedCredits: 4, percent: 100, creditConfirmation: { confirmed: true } });
    expect(confirmed.clauses).toEqual(all.clauses);
    const edited = { ...mixed, completion: { ...mixed.completion, rawHtml: mixed.completion.rawHtml + " (revised)" } };
    expect(run(["0.1", key], edited).percent).toBe(25);
  });

  it("shows the verified total and the amount the checklist could account for", () => {
    const initial = degreeStore.useDegreePlanStore.getInitialState();
    const manualOverrides = { [mixed.id]: ["0.0", "0.1"] };
    const plan = vi.spyOn(degreeStore, "useDegreePlanStore")
      .mockImplementation((select) => select({ ...initial, manualOverrides }));
    try {
      const html = renderToStaticMarkup(
        <TooltipProvider>
          <ProgramCard program={mixed} defaultExpanded graph={null} onOpenCourse={() => {}} />
        </TooltipProvider>,
      );
      expect(html).toContain("I verified all 4.0 credits against the calendar");
      expect(html).toContain("checklist accounts for 1.0 credit.");
    } finally {
      plan.mockRestore();
    }
  });
});
