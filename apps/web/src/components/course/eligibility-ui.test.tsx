// @vitest-environment happy-dom
import { FALL_2026, type Course } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CoursePathView } from "@/components/degree/course-path-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import { demoCatalog } from "@/lib/demo/catalog";
import * as engine from "@/lib/requisites/eligibility";
import type { EligibilityContext } from "@/lib/requisites/eligibility-types";
import { getRequisiteGraph } from "@/lib/requisites/use-graph";
import * as eligibility from "@/lib/requisites/use-eligibility";
import { CourseDetailBody } from "./course-detail-sheet";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("./course-history", () => ({ CourseHistoryPanel: () => null }));
vi.mock("./eligibility-settings", () => ({
  EligibilitySettings: ({ courseCode, allowPermission }: { courseCode: string; allowPermission: boolean }) =>
    <div data-settings={courseCode} data-permission={allowPermission} />,
}));

const base = demoCatalog([FALL_2026]).courses[0]!;
function offering(code: string, sectionCode: Course["sectionCode"], prerequisitesText: string, corequisitesText = ""): Course {
  return {
    ...base, code, sectionCode, sections: [],
    cmCourseInfo: { ...base.cmCourseInfo!, prerequisitesText, corequisitesText },
  };
}

let context: EligibilityContext;
let root: Root;
const open = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  context = { historyComplete: true, permissions: new Set(), completed: {}, planned: [] };
  vi.spyOn(eligibility, "useEligibilityContext").mockImplementation(() => context);
  vi.spyOn(engine, "evaluateEligibility");
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.innerHTML = "";
  open.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(view: "path" | "details", course: Course, courses = [course], bare = false) {
  await React.act(() => root.render(
    <TooltipProvider>
      {view === "path" ? (
        <CoursePathView
          code={course.code}
          sectionCode={bare ? undefined : course.sectionCode}
          courses={courses}
          onOpenCourse={open}
        />
      ) : (
        <CourseDetailBody
          course={course}
          graph={getRequisiteGraph(courses)}
          chosen={{}}
          planSelectedSections={[]}
          onChoose={vi.fn()}
          onClearChoice={vi.fn()}
          onOpenCourse={open}
        />
      )}
    </TooltipProvider>,
  ));
  return document.body.textContent!;
}

describe.each(["details", "path"] as const)("%s eligibility", (view) => {
  it("uses the selected offering in the rules and tree and preserves the original", async () => {
    const fall = offering("CSC309H1", "F", "CSC207H1");
    const winter = offering("CSC309H1", "S",
      '<p>CSC209H1</p><p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> ESC180H1</p>');
    const text = await show(view, winter, [fall, winter]);
    expect(text).toContain("CSC209H1");
    expect(text).not.toContain("CSC207H1");
    expect(engine.evaluateEligibility).toHaveBeenCalledWith(winter, expect.anything(), context);
    const toggle = document.querySelector<HTMLButtonElement>('button[aria-label="Show original prerequisites"]')!;
    await React.act(() => toggle.click());
    expect(document.querySelector("section strong")?.textContent).toContain("Applied Science and Engineering");
    expect(document.querySelector('button[aria-label="Show parsed prerequisites"]')).not.toBeNull();
    if (view === "details") {
      expect(document.querySelector('[data-settings="CSC309H1"]')?.getAttribute("data-permission")).toBe("false");
    }
  });

  it("shows both routes without an explicit faculty, then only the matching rules", async () => {
    const course = offering("CSC309H1", "S",
      "<p>CSC209H1/ CSC209H5/ CSCB09H3</p><p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> ESC180H1/ ESC190H1/ (APS105H1, ECE244H1)</p>");
    context.completed = { ESC180H1: 75 };
    const both = await show(view, course);
    expect(both).toContain("Prerequisites and corequisitesNeeds review");
    expect(both).toContain("Select your faculty");
    expect(both).toContain("By faculty");
    expect(both).toContain("Except Engineering");
    expect(both).toContain("CSC209H1");
    expect(both).toContain("ESC180H1");

    context = { ...context, faculty: "APSC" };
    const specialized = await show(view, course, [
      course, offering("APS105H1", "F", ""), offering("ECE244H1", "F", ""),
    ]);
    expect(specialized).not.toContain("CSC209H1");
    expect(specialized).toContain("All of");
    expect(specialized).toContain("APS105H1");
    expect(specialized).toContain("ECE244H1");
    expect(specialized).toContain("Prerequisites and corequisitesMet");
    expect(specialized).toContain("Prerequisite for Faculty of Applied Science and Engineering students");
    context = { ...context, faculty: "ARTSC" };
    const ordinary = await show(view, course);
    expect(ordinary).toContain("CSC209H1");
    expect(ordinary).toContain("Prerequisites and corequisitesMissing");
    // The original note stays visible for reference, without any Engineering chips.
    expect(ordinary).toContain("Engineering students: ESC180H1");
    const chips = [...document.querySelectorAll(".font-mono")].map((item) => item.textContent);
    expect(chips).toContain("CSC209H1");
    expect(chips).not.toContain("ESC180H1");
  });

  it("does not show an empty checklist for a different faculty's corequisite", async () => {
    const course = offering("MUN221H1", "F", "ECO105Y1",
      "<p>For students in the Faculty of Applied Science and Engineering: CHE249H1</p>");
    context.faculty = "ARTSC";
    const ordinary = await show(view, course);
    expect(ordinary).toContain("CorequisitesNone listed");
    expect(ordinary).not.toContain("Complete beforehand or take together");
    context = { ...context, faculty: "APSC" };
    const engineering = await show(view, course);
    expect(engineering).toContain("CorequisitesMissing");
    expect(engineering).toContain("CHE249H1");
    if (view === "path") expect(engineering).toContain("Complete beforehand or take together");
  });

  it("keeps a missing corequisite visible even with all prerequisite rows checked", async () => {
    const course = offering("CSC236H1", "F", "CSC148H1", "STA247H1");
    context.completed = { CSC148H1: 75 };
    context.planned = [{ courseCode: "STA247H1", sectionCode: "S" }];
    const text = await show(view, course);
    expect(text).toContain("Prerequisites and corequisitesMissing");
    expect(text).toContain("STA247H1 before or concurrently with CSC236H1");
    expect(text).toContain("CorequisitesMissing");
    context = { ...context, planned: [{ courseCode: "STA247H1", sectionCode: "F" }] };
    expect(await show(view, course, [course, offering("STA247H1", "F", "")])).toContain("Prerequisites and corequisitesOn track");
    expect(text).not.toContain("you can take");
  });

  it("distinguishes a note-only review, no listed rules and unavailable source", async () => {
    const course = offering("HMB496Y1", "Y", "Placement in HMB496Y1");
    const text = await show(view, course);
    expect(text).toContain("Prerequisites and corequisitesNeeds review");
    expect(text).toContain("Placement in HMB496Y1");
    expect(text).not.toContain("you can take");

    const none = await show(view, offering("CSC108H1", "F", ""));
    expect(none).toContain("Prerequisites and corequisitesNone listed");
    expect(none).not.toContain("you can take");

    const unavailable = await show(view, { ...course, cmCourseInfo: null });
    expect(unavailable).toContain("Requirements are unavailable");
    expect(unavailable).not.toContain("you can take");
  });

  it("renders the actual grade beside the minimum and keeps planned grades pending", async () => {
    const course = offering("CSC258H1", "S", "60% or higher in CSC165H1");
    for (const [grade, expected] of [
      [59, "59% · Missing"], [60, "60% · Met"], [undefined, "Fall · Grade pending"],
    ] as const) {
      context = {
        ...context,
        completed: grade === undefined ? {} : { CSC165H1: grade },
        planned: grade === undefined ? [{ courseCode: "CSC165H1", sectionCode: "F" }] : [],
      };
      const text = await show(view, course, [course, offering("CSC165H1", "F", "")]);
      expect(text).toContain("≥60%");
      expect(text).toContain(expected);
    }
  });

  it("checks a concurrent companion as a corequisite only inside its branch", async () => {
    const stats = "MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1";
    const course = offering("CSC265H1", "F",
      `<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5/ minimum of 85% in CSCB36H3, ${stats}) </p>` +
      `<p>Notes: Students who have completed CSC240H1 must enrol in ${stats} concurrently with CSC265H1, if they have not already completed one of those courses. Students who have completed additional 200- or 300-level Mathematics courses may submit a prerequisite waiver request for permission to complete the statistics requirement as a co-requisite or to consider other courses as appropriate preparation for CSC265H1.</p>`);
    context.completed = { CSC240H1: 75 };
    context.planned = [{ courseCode: "STA247H1", sectionCode: "F" }];
    const courses = [course, offering("STA247H1", "F", "")];
    const text = await show(view, course, courses);
    expect(text).toContain("Prerequisites and corequisitesOn track");
    expect(text).toContain("concurrently with CSC265H1");
    expect(text).toContain("Fall · On track");
    expect(text).toContain("Fall · Missing");
    expect(text).toContain("prerequisite waiver request");
    if (view === "details") {
      expect(document.querySelector('[data-settings="CSC265H1"]')?.getAttribute("data-permission")).toBe("false");
    }
    context = { ...context, completed: { CSC236H1: 85 } };
    expect(await show(view, course, courses)).toContain("Prerequisites and corequisitesMissing");
  });

  it("keeps an offering-specific condition when there is no calendar text", async () => {
    const course = offering("BIO400Y5", "Y", "");
    course.cmCourseInfo!.note = "Students must obtain permission of the instructor.";
    const text = await show(view, course);
    expect(text).toContain("Prerequisites and corequisitesNeeds review");
    if (view === "details") {
      expect(document.querySelector('[data-settings="BIO400Y5"]')?.getAttribute("data-permission")).toBe("true");
    }
    context = { ...context, permissions: new Set([course.code]) };
    const reported = await show(view, course);
    expect(reported).toContain("Prerequisites and corequisitesMet");
    expect(reported).toContain("Students must obtain permission of the instructor.");
  });
});

it("uses the pin for bare links, lets students switch terms and never silently substitutes a section", async () => {
  const fall = offering("CSC258H1", "F", "CSC148H1");
  const winter = offering("CSC258H1", "S", "CSC165H1");
  context.planned = [{ courseCode: winter.code, sectionCode: "S" }];
  const text = await show("path", fall, [fall, winter], true);
  expect(text).toContain("CSC165H1");
  expect(text).toContain("In your timetable");
  const fallButton = document.querySelector<HTMLButtonElement>('[role="group"] button[aria-pressed="false"]')!;
  await React.act(() => fallButton.click());
  expect(open).toHaveBeenCalledWith(fall.code, "F");
  const explicit = await show("path", fall, [fall, winter]);
  expect(explicit).toContain("CSC148H1");
  expect(explicit).not.toContain("In your timetable");
  const stale = await show("path", winter, [fall]);
  expect(stale).toContain("Winter is unavailable");
  expect(stale).not.toContain("CSC148H1");
});

it("projects a pin in its term without converting it or other pins into completions", async () => {
  const focus = offering("CSC236H1", "F", "");
  const next = offering("CSC263H1", "S", "CSC236H1", "STA247H1");
  context.planned = [{ courseCode: "STA247H1", sectionCode: "S" }];
  const text = await show("path", focus, [focus, next, offering("STA247H1", "S", "")]);
  expect(text).toContain("Winter · On track");
  expect(text).not.toContain("ready");
  expect(engine.evaluateEligibility).toHaveBeenCalledWith(next, expect.anything(), {
    ...context, completed: {}, planned: [...context.planned, { courseCode: "CSC236H1", sectionCode: "F" }],
  });
  expect(context.planned).toHaveLength(1);
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent === next.code)!;
  await React.act(() => button.click());
  expect(open).toHaveBeenCalledWith(next.code, "S");
});

it.each(["details", "path"] as const)("uses offering notes for the links in %s", async (view) => {
  const first = offering("CSC207H5", "F", "");
  const second = offering("CSC384H5", "F", "");
  const fall = offering("CSC398H5", "F", "CSC207H5");
  const winter = offering("CSC398H5", "S", "");
  winter.cmCourseInfo!.note = "Prerequisite: CSC384H5";
  context.planned = [{ courseCode: "CSC398H5", sectionCode: "S" }];
  const catalog = [first, second, fall, winter];
  expect(await show(view, first, catalog)).not.toContain("CSC398H5");
  const text = await show(view, second, catalog);
  expect(text).toContain("CSC398H5");
  if (view === "path") expect(text).toContain("Winter · On track");
});

it("expands the pinned prerequisite once and stops at a cycle", async () => {
  const focus = offering("CSC309H1", "S", "CSC207H1");
  const fall = offering("CSC207H1", "F", "CSC108H1");
  const winter = offering("CSC207H1", "S", "CSC148H1 and CSC309H1");
  context.planned = [{ courseCode: winter.code, sectionCode: "S" }];
  await show("details", focus, [focus, fall, winter]);
  const toggle = document.querySelectorAll<HTMLButtonElement>('button[aria-label="CSC207H1 prerequisites"]');
  expect(toggle).toHaveLength(1);
  await React.act(() => toggle[0]!.click());
  expect(document.body.textContent).toContain("CSC207H1 · Winter");
  expect(document.body.textContent).toContain("CSC148H1");
  expect(document.body.textContent).not.toContain("CSC108H1");
  expect(document.querySelector('button[aria-label="CSC309H1 prerequisites"]')).toBeNull();
  await React.act(() => toggle[0]!.click());
  expect(document.body.textContent).not.toContain("CSC148H1");
});

it.each([0.15, 0.25])("shows the published Engineering weight of %s credits", async (maxCredit) => {
  const course = { ...offering("APS100H1", "F", ""), maxCredit };
  expect(await show("path", course)).toContain(`${maxCredit} credits`);
});
