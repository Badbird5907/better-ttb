import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Course, DegreeProgram } from "@better-ttb/shared";
import { parseCompletionRequirements } from "@better-ttb/shared";

import {
  creditWeightsFromCompleted,
  totalCredits,
} from "@/components/completed-courses/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as inProgress from "@/lib/degree/in-progress";
import * as catalogStore from "@/stores/catalog";
import * as completedStore from "@/stores/completed-courses";
import { ProgramCard } from "./program-card";

// SCMAJ0215 (Conservation and Biodiversity) lists "BIOC90H3 Integrative
// Multimedia Documentary Project (CR/NCR 0.0 credit)" among its choices.
const biology = {
  id: "SCMAJ0215",
  code: "SCMAJ0215",
  slug: "biology",
  title: "Major Program in Conservation and Biodiversity",
  name: "Conservation and Biodiversity",
  degree: "science",
  type: "major",
  sections: [],
  changed: "2026-01-01T00:00:00+00:00",
  url: "https://example.invalid/program/biology",
  enrolmentRawHtml: null,
  completion: parseCompletionRequirements(
    "<p>(8.0 credits)</p> <p>1. 1.5 credits from: BIOC10H3/ BIOC14H3/ BIOC90H3</p>",
  ),
  courseCodes: [],
} satisfies DegreeProgram;

const published = { BIOC10H3: 0.5, BIOC14H3: 0.5, BIOC90H3: 0 };

function render(completed: string[], pinned: string[] = []): string {
  const courses = Object.entries(published)
    .map(([code, maxCredit]) => ({ code, maxCredit, sectionCode: "F", name: code }) as Course);
  const catalog = catalogStore.useCatalogStore.getInitialState();
  const history = completedStore.useCompletedCoursesStore.getInitialState();
  vi.spyOn(catalogStore, "useCatalogStore").mockImplementation((select) =>
    select({ ...catalog, catalog: { courses } as typeof catalog.catalog }));
  vi.spyOn(completedStore, "useCompletedCoursesStore").mockImplementation((select) =>
    select({ ...history, courses: Object.fromEntries(completed.map((code) => [code, 80])) }));
  vi.spyOn(inProgress, "useInProgressCourseCodes").mockReturnValue(pinned);
  return renderToStaticMarkup(
    <TooltipProvider>
      <ProgramCard program={biology} defaultExpanded graph={null} onOpenCourse={() => {}} />
    </TooltipProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe("published credit weights outside Engineering", () => {
  it("gives a 0.0-credit project no credit towards a program", () => {
    const html = render(["BIOC10H3", "BIOC14H3", "BIOC90H3"]);
    expect(html).toContain("1.0 / 1.5 cr");
    expect(html).not.toContain("1.5 / 1.5 cr");
  });

  it("gives a pinned 0.0-credit project none either", () => {
    expect(render(["BIOC10H3"], ["BIOC90H3"])).not.toContain("in progress");
    expect(render(["BIOC10H3"], ["BIOC14H3"])).toContain("+0.5 in progress");
  });

  it("uses the course code only when nothing is published", () => {
    const weightFor = (code: string) => new Map(Object.entries(published)).get(code) ?? null;
    expect(creditWeightsFromCompleted({ BIOC90H3: 85, BIOC99H3: 85 }, weightFor))
      .toEqual({ BIOC90H3: 0, BIOC99H3: null });
  });

  it("leaves co-op work terms out of the credit total, offered or not", () => {
    expect(totalCredits(["COPC01H3", "COPB50H3", "BIOC99H3", "BIOD98Y3"], new Map([["COPB50H3", 0]])))
      .toBe(1.5);
  });
});
