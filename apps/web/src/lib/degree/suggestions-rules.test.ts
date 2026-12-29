import {
  parseCompletionRequirements,
  type Course,
  type DegreeProgram,
  type SectionCode,
} from "@better-ttb/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NextCoursesPanel } from "@/components/degree/next-courses";
import { useBreadthIndex } from "@/components/degree/use-breadth";
import { useActivePlan } from "@/lib/use-active-plan";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { buildBreadthIndex } from "./breadth";
import { FULL_LOAD, planningTerms, suggestCourses, type SuggestionInput } from "./suggestions";

vi.mock("@/components/degree/use-breadth", () => ({ useBreadthIndex: vi.fn() }));
vi.mock("@/lib/use-active-plan", () => ({
  useActivePlan: vi.fn(),
  useCoursesByKey: () => new Map(),
}));
vi.mock("@/stores/term", () => ({
  useTermStore: (selector: (state: { term: string }) => unknown) => selector({ term: "fall" }),
}));

type SectionInfo = [method: string, enrolled: number, places: number, extra?: "cancelled" | "closed"];

function course(
  code: string,
  sectionCode: SectionCode,
  { prereq = "", sections = [["LEC", 10, 100]] }: { prereq?: string; sections?: SectionInfo[] } = {},
): Course {
  return {
    code,
    sectionCode,
    name: code,
    maxCredit: code.includes("Y") ? 1 : 0.5,
    primaryFull: false,
    primaryTeachMethod: "LEC",
    cancelInd: "N",
    breadths: [],
    sections: sections.map(([teachMethod, currentEnrolment, maxEnrolment, extra]) => ({
      teachMethod,
      currentEnrolment,
      maxEnrolment,
      cancelInd: extra === "cancelled" ? "Y" : "N",
      openLimitInd: extra === "closed" ? "C" : "N",
      enrolmentInd: "P",
    })),
    cmCourseInfo: {
      prerequisitesText: prereq,
      corequisitesText: "",
      exclusionsText: "",
      breadthRequirements: [],
    },
  } as unknown as Course;
}

const program = (html: string) =>
  ({ id: "P", name: "Program", completion: parseCompletionRequirements(html) }) as DegreeProgram;

const [fall, winter] = planningTerms("fall");
const nextFall = planningTerms("winter")[1];

function suggest(
  courses: readonly Course[],
  html: string,
  { done = [], ...input }: Partial<SuggestionInput> & { done?: string[] } = {},
) {
  return suggestCourses({
    target: fall,
    graph: buildRequisiteGraph([...courses]),
    programs: [{ program: program(html), overrides: new Set() }],
    completed: Object.fromEntries(done.map((code) => [code, 80])),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: FULL_LOAD,
    ...input,
  });
}

const codes = (...input: Parameters<typeof suggest>) => suggest(...input).map(({ code }) => code);
const pin = (courseCode: string, sectionCode: SectionCode) => ({ courseCode, sectionCode, chosen: {} });

describe("building on the picks for the term before", () => {
  // MAT235H1's prerequisite, for a Focus in Computer Vision (ASFOC1689D) student.
  const courses = [
    course("MAT133Y1", "Y"),
    course("MAT136H1", "F"),
    course("MAT235H1", "S", { prereq: "MAT133Y1/ (MAT130H1/ MAT135H1, MAT136H1)/ MAT137Y1" }),
    course("MAT235H1", "F", { prereq: "MAT133Y1/ (MAT130H1/ MAT135H1, MAT136H1)/ MAT137Y1" }),
  ];
  const needs = "<p>1. MAT235H1</p>";

  it("does not count a full-year fall pick as finished by the winter", () => {
    expect(codes(courses, needs, { target: winter, assumed: ["MAT133Y1"] })).not.toContain("MAT235H1");
    expect(codes(courses, needs, { target: winter, pinned: [pin("MAT133Y1", "Y")] })).not.toContain(
      "MAT235H1",
    );
  });

  it("counts a fall half course by the winter, and everything by the next fall", () => {
    expect(
      codes(courses, needs, { target: winter, done: ["MAT130H1"], assumed: ["MAT136H1"] }),
    ).toContain("MAT235H1");
    expect(codes(courses, needs, { target: nextFall, assumed: ["MAT133Y1"] })).toContain("MAT235H1");
  });
});

describe("offerings the student can really take", () => {
  it("leaves out a course whose lectures are all cancelled", () => {
    // RSM327H1 S, wanted by the Focus in Data Science (ASFOC2431E): its one lecture is off.
    const offered = (sections: SectionInfo[]) =>
      codes([course("RSM327H1", "S", { sections })], "<p>1. RSM327H1</p>", { target: winter });

    expect(offered([["LEC", 0, 55, "cancelled"]])).toEqual([]);
    // Tutorials are no use without a lecture to go with them.
    expect(offered([["LEC", 0, 55, "cancelled"], ["TUT", 0, 30]])).toEqual([]);
    expect(offered([["LEC", 0, 55, "cancelled"], ["LEC", 12, 55]])).toEqual(["RSM327H1"]);
  });

  it("does not expect an offering cancelled this year to run next fall", () => {
    const cancelled = course("ITA363H1", "F", { sections: [["LEC", 0, 0, "cancelled"]] });

    expect(codes([cancelled], "<p>1. ITA363H1</p>", { target: nextFall })).toEqual([]);
  });

  it.each<[string, SectionInfo[], boolean]>([
    // FAH101H1 S: 500 of 500 in the lecture, places left in the tutorials.
    ["a full lecture with open tutorials", [["LEC", 500, 500], ["TUT", 20, 40]], true],
    ["open lectures with full tutorials", [["LEC", 400, 500], ["TUT", 40, 40]], false],
    ["one open lecture of two", [["LEC", 500, 500], ["LEC", 10, 50]], false],
    // MGY315H1 S: 28 of 30, but closed.
    ["a closed lecture", [["LEC", 28, 30, "closed"]], true],
    ["an open lecture that was cancelled", [["LEC", 0, 50, "cancelled"], ["LEC", 50, 50]], true],
  ])("judges whether it is full on its lectures: %s", (_, sections, full) => {
    const courses = [course("FAH101H1", "S", { sections }), course("FAH101H1", "F", { sections })];
    const [pick] = suggest(courses, "<p>1. FAH101H1</p>", { target: winter });

    expect(pick).toMatchObject({ code: "FAH101H1", full });
    // This year's enrolment says nothing about next year's.
    expect(suggest(courses, "<p>1. FAH101H1</p>", { target: nextFall })[0]!.full).toBe(false);
  });
});

describe("a full-time winter", () => {
  // After the Certificate in Black Canadian Studies (ASCER0828), where the fall
  // fills up with full-year courses.
  const fullYear = ["HIS265Y1", "AFR150Y1", "CAR120Y1", "WGS160Y1"];
  const halves = ["HIS222H1", "HIS230H1", "HIS231H1", "SOC210H1", "RLG217H1"];
  const courses = [
    ...fullYear.map((code) => course(code, "Y")),
    ...halves.map((code) => course(code, "S")),
  ];
  const html = `<p>1. ${fullYear.join(", ")}</p><p>2. 2.5 credits from ${halves.join("/ ")}</p>`;

  beforeEach(() => {
    vi.mocked(useBreadthIndex).mockReturnValue(buildBreadthIndex(courses));
  });

  /** The courses listed under each term, in order. */
  function columns(pinned: ReturnType<typeof pin>[] = []): [string[], string[]] {
    vi.mocked(useActivePlan).mockReturnValue({ pinned } as unknown as ReturnType<typeof useActivePlan>);
    const markup = renderToStaticMarkup(
      createElement(NextCoursesPanel, {
        programs: [program(html)],
        graph: buildRequisiteGraph(courses),
        onOpenCourse: () => {},
      }),
    );
    const [first, second] = markup
      .split("<section")
      .filter((part) => part.includes("<h3"))
      .slice(-2)
      .map((part) => [...part.matchAll(/aria-label="(?:Pin|Unpin) (\w+)"/g)].map((match) => match[1]!));

    return [first!, second!];
  }

  const isYear = (code: string) => fullYear.includes(code);

  it("leaves room for the full-year courses suggested in the fall", () => {
    const [inFall, inWinter] = columns();

    expect(inFall.filter(isYear)).toHaveLength(4);
    expect(new Set([...inFall.filter(isYear), ...inWinter]).size).toBe(FULL_LOAD);
    expect(inWinter.filter(isYear)).toEqual(inFall.filter(isYear));
  });

  it("does not suggest full-year courses a planned winter has no place for", () => {
    const [inFall, inWinter] = columns(halves.slice(0, 4).map((code) => pin(code, "S")));

    expect(inFall.filter(isYear)).toHaveLength(1);
    expect(inWinter).toHaveLength(FULL_LOAD);
  });
});
