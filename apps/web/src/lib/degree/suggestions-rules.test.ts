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
import { useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { buildBreadthIndex } from "./breadth";
import { FULL_LOAD, planningTerms, suggestCourses, type SuggestionInput } from "./suggestions";

vi.mock("@/components/degree/use-breadth", () => ({ useBreadthIndex: vi.fn() }));
vi.mock("@/lib/use-active-plan", () => ({
  useCoursesByKey: () => new Map(),
}));
vi.mock("@/lib/requisites/use-eligibility", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/requisites/use-eligibility")>(),
  useEligibilityContext: vi.fn(),
}));
vi.mock("@/stores/term", () => ({
  useTermStore: (selector: (state: { term: string }) => unknown) => selector({ term: "fall" }),
}));

type SectionInfo = [method: string, enrolled: number, places: number, extra?: "cancelled" | "closed"];

function course(
  code: string,
  sectionCode: SectionCode,
  {
    prereq = "",
    coreq = "",
    excludes = "",
    sections = [["LEC", 10, 100]],
  }: { prereq?: string; coreq?: string; excludes?: string; sections?: SectionInfo[] } = {},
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
      corequisitesText: coreq,
      exclusionsText: excludes,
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
    historyComplete: true,
    permissions: new Set(),
    pinned: [],
    breadthIndex: buildBreadthIndex(courses),
    breadthAssignments: {},
    count: FULL_LOAD,
    ...input,
  });
}

/** For a student in more than one program. */
const programs = (...html: string[]) =>
  html.map((each) => ({ program: program(each), overrides: new Set<string>() }));

const codes = (...input: Parameters<typeof suggest>) => suggest(...input).map(({ code }) => code);
const pin = (courseCode: string, sectionCode: SectionCode) => ({ courseCode, sectionCode, chosen: {} });

describe("eligibility for the suggested offering", () => {
  it("suggests the substitute when MAT157Y1 rules out MAT246H1", () => {
    const html = "<p>1. MAT223H1, MAT246H1</p><p>Notes:</p><p>Students with MAT157Y1 cannot take MAT246H1 (it is an exclusion). " +
      "Such students can instead substitute any 300-level MAT or APM course to meet the MAT246H1 requirement.</p>";
    const courses = [course("MAT246H1", "F"), course("MAT301H1", "F")];
    // A third-year student is eligible for upper-year elective suggestions.
    const done = ["MAT223H1", "MAT224H1", "ECO101H1", "ECO102H1", "PHY131H1", "PHY132H1",
      "CSC110Y1", "CSC111H1", "ECO206Y1", "ECO208Y1", "ECO227Y1", "MAT237Y1", "HIS101Y1"];
    expect(codes(courses, html, { done: [...done, "MAT137Y1"] })).toEqual(["MAT246H1"]);
    expect(codes(courses, html, { done: [...done, "MAT157Y1"] })).toEqual(["MAT301H1"]);
  });

  it("uses the winter rules for the pick and the courses that lead to it", () => {
    const courses = [
      course("CSC207H1", "F", { prereq: "CSC148H1" }),
      course("CSC207H1", "S", { prereq: "CSC111H1", coreq: "CSC165H1" }),
      course("CSC148H1", "S"),
      course("CSC111H1", "S"),
      course("CSC165H1", "S"),
    ];
    const needs = "<p>1. CSC207H1</p>";
    expect(codes(courses, needs, { target: winter })).toEqual(["CSC111H1"]);
    expect(codes(courses, needs, { target: winter, done: ["CSC148H1"] })).not.toContain("CSC207H1");
    const input = { target: winter, done: ["CSC111H1"] };
    expect(suggest(courses, needs, input)[0]).toMatchObject({
      course: { sectionCode: "S" }, check: "Take it with CSC165H1",
    });
    expect(suggest(courses, needs, { ...input, pinned: [pin("CSC165H1", "S")] })[0]).toMatchObject({
      check: null, eligibility: { status: "on-track" },
    });
  });

  it("resolves CSC398H5's UTM timetable placeholder from the right course note", () => {
    const prereq = "<p>Appropriate prerequisite requirement(s) will be available on the UTM timetable along with the topic title prior to course registration.</p>";
    const offering = (term: SectionCode, content: string): Course => ({
      ...course("CSC398H5", term, { prereq }),
      notes: [{ name: "Course Note", type: "COURSE", content }],
    });
    const courses = [
      offering("F", "<p>Prerequisites: A minimum of 8.0 credits, including CSC207H5</p>"),
      offering("S", "<p>Prerequisite: CSC384H5</p>"),
    ];
    const needs = "<p>1. CSC398H5</p>";
    const done = ["CSC384H5"];
    expect(suggest(courses, needs, { done })).toEqual([]);
    expect(suggest(courses, needs, { target: winter, done })[0]).toMatchObject({
      course: { sectionCode: "S" }, check: null, eligibility: { status: "met" },
    });
    expect(suggest(courses, needs, { target: winter, done: ["CSC207H5"] })).toEqual([]);
  });

  it("offers CSC309H1 through the student's own faculty route", () => {
    const prereq = '<p>CSC209H1/ CSC209H5/ CSCB09H3</p> <p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> <a href="https://engineering.calendar.utoronto.ca/course/ESC180H1">ESC180H1</a>/ <a href="https://engineering.calendar.utoronto.ca/course/ESC190H1">ESC190H1</a>/ (<a href="https://engineering.calendar.utoronto.ca/course/APS105H1">APS105H1</a>, <a href="https://engineering.calendar.utoronto.ca/course/ECE244H1">ECE244H1</a>)</p>';
    const offering = { ...course("CSC309H1", "S", { prereq }), faculty: { code: "ARTSC", name: "Arts & Science" } };
    const pick = (faculty: string | undefined, completed: SuggestionInput["completed"] = { ESC180H1: 75 }) =>
      suggest([offering], "<p>1. CSC309H1</p>", { target: winter, completed, faculty })[0];
    expect(pick("APSC")).toMatchObject({ check: null, eligibility: { status: "met" } });
    expect(pick("ARTSC")).toBeUndefined();
    expect(pick(undefined)).toMatchObject({ check: expect.any(String), eligibility: { status: "review" } });
    expect(pick("APSC", { APS105H1: 80 })).toBeUndefined();
    expect(pick("APSC", { APS105H1: 80, ECE244H1: 75 })?.check).toBeNull();
    expect(pick("ARTSC", { CSC209H1: 75 })?.check).toBeNull();
  });

  it("applies CSC265H1's concurrent note to the CSC240H1 pathway", () => {
    const prereq =
      "<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5/ minimum of 85% in CSCB36H3, MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1) </p> " +
      "<p>Notes: Students who have completed CSC240H1 must enrol in MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1 concurrently with CSC265H1, if they have not already completed one of those courses. Students who have completed additional 200- or 300-level Mathematics courses may submit a prerequisite waiver request for permission to complete the statistics requirement as a co-requisite or to consider other courses as appropriate preparation for CSC265H1.</p>";
    const courses = [course("CSC265H1", "F", { prereq })];
    const needs = "<p>1. CSC265H1</p>";
    const pick = (input: Partial<SuggestionInput>) =>
      suggest([...courses, ...(input.pinned ?? []).map((pin) => course(pin.courseCode, pin.sectionCode))],
        needs, { completed: { CSC240H1: 75 }, ...input })[0];
    const pinned = [pin("STA247H1", "F")];
    expect(pick({})).toBeUndefined();
    expect(pick({ pinned: [pin("STA247H1", "S")] })).toBeUndefined();
    expect(pick({ pinned })?.eligibility.status).toBe("on-track");
    expect(pick({ completed: { CSC240H1: 75, STA247H1: 70 } })?.eligibility.status).toBe("met");
    expect(pick({ pinned, completed: { CSC236H1: 85 } })).toBeUndefined();
    expect(pick({ completed: { CSC236H1: 85, STA247H1: 70 } })?.eligibility.status).toBe("met");
    const picks = suggest([...courses, course("STA247H1", "F")], needs, { completed: { CSC240H1: 75 } });
    expect(picks.map((pick) => pick.code)).toEqual(["STA247H1", "CSC265H1"]);
    expect(picks[1]?.eligibility.status).toBe("on-track");
  });

  it("keeps CSC258H1's grade thresholds and its independent alternative", () => {
    const prereq = "<p>(60% or higher in (CSC148H1/ CSC148H5/ CSCA48H3), 60% or higher in (CSC165H1/ CSC240H1/ MAT102H5/ MATA67H3/ CSCA67H3))/ 60% or higher in CSC111H1</p>";
    const pick = (grade: number | null, input: Partial<SuggestionInput> = {}) =>
      suggest([course("CSC258H1", "S", { prereq }), course("CSC165H1", "F")], "<p>1. CSC258H1</p>", {
        target: winter, completed: { CSC148H1: 65, CSC165H1: grade }, ...input,
      })[0];
    expect(pick(59)).toBeUndefined();
    expect(pick(60)?.check).toBeNull();
    expect(pick(null)?.check).toEqual(expect.any(String));
    expect(pick(null, { completed: { CSC111H1: 60, CSC165H1: null } })?.check).toBeNull();
    expect(pick(null, { completed: { CSC148H1: 65 }, assumed: ["CSC165H1"] })?.eligibility.status)
      .toBe("grade-pending");
  });

  it("keeps earlier picks planned, even across the unpublished fall boundary", () => {
    const courses = [course("CSC207H1", "F", { prereq: "CSC148H1" })];
    const needs = "<p>1. CSC207H1</p>";
    const next = { target: nextFall, assumed: ["CSC148H1"] };
    expect(suggest(courses, needs, next)[0]?.eligibility.status).toBe("on-track");
    expect(suggest(courses, needs, { target: nextFall, pinned: [pin("CSC148H1", "S")] })[0]?.eligibility.status)
      .toBe("on-track");
    expect(suggest([...courses, course("CSC148H1", "F")], needs, { target: nextFall }).map((p) => p.code))
      .toEqual(["CSC148H1"]);
  });

  it("keeps an incomplete history visible for review behind a clear alternative", () => {
    const courses = [course("CSC207H1", "F", { prereq: "CSC148H1" }), course("STA237H1", "F")];
    const needs = "<p>1. CSC207H1/ STA237H1</p>";
    const [pick] = suggest(courses, needs, { historyComplete: false });
    expect(pick?.code).toBe("STA237H1");
    expect(pick?.alternatives[0]).toMatchObject({
      code: "CSC207H1", check: expect.any(String), eligibility: { status: "review" },
    });
    expect(suggest(courses, needs)[0]?.alternatives).toEqual([]);
  });

  it("does not pick two routes to the same future prerequisite", () => {
    const courses = [
      course("CSC207H1", "F", { prereq: "CSC148H1/ CSC111H1" }),
      course("CSC148H1", "F"),
      course("CSC111H1", "F"),
    ];
    const picks = suggest(courses, "<p>1. CSC207H1</p>");
    expect(picks).toHaveLength(1);
    expect(picks[0]?.leadsTo).toEqual(["CSC207H1"]);
    expect(picks[0]?.alternatives).toHaveLength(1);
  });

  it("updates an earlier pick when another suggestion covers its corequisite", () => {
    const courses = [course("STA130H1", "F", { coreq: "CSC108H1" }), course("CSC108H1", "F")];
    const needs = "<p>1. STA130H1</p><p>2. CSC108H1/ CSC110Y1</p>";
    expect(suggest(courses, needs, { count: 1 })[0]?.check).toBe("Take it with CSC108H1");
    const picks = suggest(courses, needs, { count: 2 });
    expect(picks.map((pick) => pick.code)).toEqual(["STA130H1", "CSC108H1"]);
    expect(picks[0]).toMatchObject({ check: null, eligibility: { status: "on-track" } });
  });

  it("only applies a reported permission to the named course", () => {
    const courses = [course("FIN110H1", "S", { prereq: "FIN100H1 or permission of instructor" })];
    const pick = (code: string) => suggest(courses, "<p>1. FIN110H1</p>", {
      target: winter, permissions: new Set([code]),
    })[0];
    expect(pick("FIN110H1")?.check).toBeNull();
    expect(pick("FIN200H1")?.check).toEqual(expect.any(String));
  });

  it("distinguishes unavailable requirements from an empty listing", () => {
    const fall = course("CSC207H1", "F");
    const missing = { ...fall, cmCourseInfo: null };
    const needs = "<p>1. CSC207H1</p>";
    expect(suggest([missing], needs)[0]).toMatchObject({
      check: expect.any(String), eligibility: { status: "review" },
    });
    expect(suggest([fall], needs)[0]).toMatchObject({ check: null, eligibility: { status: "none-listed" } });
  });
});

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

  // Every lecture is full, though the tutorials have places.
  const full: SectionInfo[] = [["LEC", 150, 150], ["TUT", 20, 40]];

  it("lists a full course a program needs last instead of hiding it", () => {
    // Caribbean Studies Major (ASMAJ1545): HIS231H1 S has no places left in its lecture.
    const needs = "<p>2. 1.0 credit from CAR215H1, HIS230H1, HIS231H1</p><p>3. SOC210H1/ RLG217H1</p>";
    const courses = [course("HIS231H1", "S", { sections: full }), course("SOC210H1", "S")];

    expect(suggest(courses, needs, { target: winter }).map(({ code, full }) => [code, full])).toEqual([
      ["SOC210H1", false],
      ["HIS231H1", true],
    ]);
    // Too advanced for a first-year student whether it's full or not.
    expect(
      codes([course("HIS431H1", "S", { sections: full })], "<p>1. 0.5 credit from HIS430H1/ HIS431H1</p>", {
        target: winter,
      }),
    ).toEqual([]);
  });

  it("does not suggest a full course that rules out one the program requires", () => {
    // Drama Major (ASMAJ2148) offers UNI102H1 as one option among many.
    const courses = [
      course("UNI102H1", "S", { sections: full }),
      course("DRM101Y1", "Y", { excludes: "UNI102H1" }),
    ];
    const needs = "<p>1. DRM101Y1</p><p>2. 0.5 credit from UNI102H1/ UNI106H1/ DRM286H1</p>";

    expect(codes(courses, needs, { target: winter })).toEqual([]);
    // Without DRM101Y1 to lose, it's worth listing.
    expect(codes(courses, "<p>1. 0.5 credit from UNI102H1/ UNI106H1</p>", { target: winter })).toEqual([
      "UNI102H1",
    ]);
  });
});

describe("one calculus start", () => {
  const CALCULUS =
    "MAT133Y1/ (MAT130H1/ MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1)/ MAT137Y1/ (MAT158H1, MAT159H1)/ MAT157Y1";
  const calculus = [
    course("MAT130H1", "F"),
    course("MAT133Y1", "Y"),
    course("MAT136H1", "F", { prereq: "MAT130H1/ MAT135H1" }),
    course("MAT137Y1", "Y"),
    course("MAT148H1", "F"),
    course("MAT149H1", "F", { prereq: "MAT148H1" }),
    course("MAT158H1", "F"),
    course("MAT159H1", "F", { prereq: "MAT158H1" }),
  ];
  const starts = ["MAT130H1", "MAT133Y1", "MAT137Y1", "MAT148H1", "MAT158H1"];
  const math = (picked: string[]) => picked.filter((code) => code.startsWith("MAT1"));

  it("suggests one way into a prerequisite, with the others as alternatives", () => {
    // ASFOC1689D needs MAT235H1 and nothing else from first-year calculus.
    const courses = [...calculus, course("MAT235H1", "S", { prereq: CALCULUS })];
    const picks = suggest(courses, "<p>1. MAT235H1</p>");
    const [start] = picks;

    expect(math(picks.map(({ code }) => code))).toHaveLength(1);
    expect([start!.code, ...start!.alternatives.map(({ code }) => code)].sort()).toEqual(starts);
  });

  it("carries on with the sequence a student has started", () => {
    const courses = [...calculus, course("MAT235H1", "S", { prereq: CALCULUS })];
    const next = (...done: string[]) =>
      math(codes(courses, `<p>1. ${CALCULUS}</p><p>2. MAT235H1</p>`, { done }));

    expect(next("MAT148H1")).toEqual(["MAT149H1"]);
    expect(next("MAT130H1")).toEqual(["MAT136H1"]);
    // Nothing is left of it for a student who moved to another calculus.
    expect(next("MAT130H1", "MAT137Y1")).toEqual([]);
    expect(math(codes(courses, "<p>1. MAT235H1</p>", { done: ["MAT148H1"] }))).toEqual(["MAT149H1"]);
  });

  it("learns from one prerequisite that another's options are the same thing", () => {
    // Economics Specialist (ASSPE1478). ECO326H1 names only the second half of a sequence.
    const courses = [
      ...calculus,
      course("ECO208Y1", "Y", { prereq: CALCULUS }),
      course("ECO326H1", "S", { prereq: "MAT133Y1/ MAT136H1/ MAT137Y1/ MAT157Y1" }),
    ];
    const needs = "<p>1. ECO208Y1</p><p>2. ECO326H1</p>";

    expect(math(codes(courses, needs, { done: ["MAT148H1"] }))).toEqual(["MAT149H1"]);
    expect(math(codes(courses, needs, { done: ["MAT130H1"] }))).toEqual(["MAT136H1"]);
    expect(math(codes(courses, needs, { done: ["MAT148H1", "MAT149H1"] }))).toEqual([]);
  });

  it("does not take one of several accepted courses for a repeat of the next", () => {
    // ENV346H1 takes any of these first-year sciences. CHM217H1 needs both halves.
    const courses = [
      course("CHM136H1", "F"),
      course("ENV346H1", "S", { prereq: "BIO120H1/ CHM135H1/ CHM136H1/ PHY131H1" }),
      course("CHM217H1", "S", { prereq: "CHM136H1/ CHM139H1" }),
    ];

    const needs = "<p>1. ENV346H1, CHM217H1, HMB265H1</p>";
    const genetics = (prereq: string) => course("HMB265H1", "S", { prereq });

    expect(codes(courses, needs, { done: ["CHM135H1"] })).toContain("CHM136H1");
    // Nor when another option met a list that has a sequence in it.
    expect(
      codes([...courses, genetics("BIO120H1/ (CHM135H1, CHM136H1)")], needs, {
        done: ["BIO120H1", "CHM135H1"],
      }),
    ).toContain("CHM136H1");
  });

  it("treats the sequences in a credit list as alternatives, but not its single courses", () => {
    // Statistics Major (ASMAJ2289).
    const courses = [
      ...calculus,
      ...["STA130H1", "CSC108H1", "CSC148H1"].map((code) => course(code, "F")),
    ];
    const pick = (credits: string) =>
      codes(
        courses,
        `<p>1. ${credits} credits from STA130H1, CSC108H1/ CSC148H1, (MAT130H1/ MAT135H1, MAT136H1)/
          (MAT148H1, MAT149H1)/ MAT137Y1/ (MAT158H1, MAT159H1)/ MAT157Y1.</p>`,
        { done: ["MAT130H1"] },
      );

    // Its 2.0 credits take one course from each group, so one CSC course is enough.
    expect(pick("2.0 to 2.5").sort()).toEqual(["CSC108H1", "MAT136H1", "STA130H1"]);
    // With more credits to fill, the single courses all count.
    expect(math(pick("3.0"))).toEqual(["MAT136H1"]);
    expect(pick("3.0")).toEqual(expect.arrayContaining(["STA130H1", "CSC108H1", "CSC148H1"]));
  });

  it("still suggests another calculus when a course or the program insists on it", () => {
    // STA257H1 wants proofs, which (MAT130H1, MAT136H1) does not give.
    const statistics = course("STA257H1", "S", {
      prereq: "(MAT148H1, MAT149H1)/ MAT137Y1/ (MAT158H1, MAT159H1)/ MAT157Y1",
    });
    expect(
      math(codes([...calculus, statistics], "<p>1. STA257H1</p>", { done: ["MAT130H1", "MAT136H1"] })),
    ).toHaveLength(1);

    // Mathematics and Physics Specialist (ASSPE0397) asks for this sequence itself.
    const courses = [
      ...calculus,
      course("PHY224H1", "S", { prereq: CALCULUS }),
      course("MAT257Y1", "Y", { prereq: "(MAT158H1, MAT159H1)/ MAT157Y1" }),
    ];
    const pick = suggest(
      courses,
      "<p>1. Analysis: (MAT158H1, MAT159H1)/ MAT157Y1, MAT257Y1</p><p>2. PHY224H1</p>",
      { done: ["MAT148H1"] },
    ).find(({ code }) => code === "MAT158H1");
    expect(pick!.leadsTo).toContain("MAT257Y1");
  });
});

describe("the next course after the one taken", () => {
  const computing = [
    course("CSC108H1", "F"),
    course("CSC110Y1", "F"),
    course("CSC148H1", "F", { prereq: "CSC108H1/ (equivalent programming experience)" }),
    course("CSC207H1", "S", { prereq: "CSC148H1" }),
  ];
  const minor = "<p>1. CSC148H1, CSC207H1</p>";

  it("is not a repeat when a credit list ends in the courses it recommends", () => {
    // Astronomy & Astrophysics Major (ASMAJ1423).
    const physics = [
      course("PHY131H1", "S", { excludes: "PHY151H1" }),
      course("PHY132H1", "S", { prereq: "PHY131H1/ PHY151H1", excludes: "PHY152H1" }),
      course("PHY152H1", "S", { prereq: "PHY131H1/ PHY151H1", excludes: "PHY132H1" }),
      course("PHY252H1", "F", { prereq: "PHY132H1/ PHY152H1" }),
    ];
    const needs = `<p>2. 1.0 credit from PHY131H1/ PHY151H1, PHY132H1/ PHY152H1 (PHY151H1, PHY152H1
      recommended)</p><p>3. PHY252H1</p>`;

    for (const first of ["PHY151H1", "PHY131H1"]) {
      const [pick] = suggest(physics, needs, { target: winter, done: [first] });

      expect([pick!.code, ...pick!.alternatives.map(({ code }) => code)].sort()).toEqual([
        "PHY132H1",
        "PHY152H1",
      ]);
    }
    expect(codes(physics, needs, { target: nextFall, done: ["PHY151H1"], assumed: ["PHY152H1"] })).toEqual(
      ["PHY252H1"],
    );
  });

  it.each([
    // Astronomy & Astrophysics Major (ASMAJ1423): the remark names a single course.
    `0.5 credit from CSC108H1/ CSC110Y1/ CSC148H1 or another course that gives a foundation in computer
      programming approved by the Undergraduate Chair (CSC108H1 recommended for non-Computer Science majors)`,
    // Cognitive Science Major (ASMAJ1445A).
    "COG100H1, CSC108H1/ CSC110Y1/ CSC148H1, PSY100H1",
  ])("stays open to another program: %s", (start) => {
    const picked = codes(computing, minor, {
      programs: programs(`<p>1. ${start}</p>`, minor),
      done: ["CSC108H1"],
    });

    expect(picked).toEqual(["CSC148H1"]);
  });

  it("can be the next sequence in the same list", () => {
    // European Affairs Major (ASMAJ1626), with a program that takes any beginner's French.
    const french = [
      course("FSL100H1", "F", { excludes: "FSL102H1, FSL120H1, FSL122H1" }),
      course("FSL120H1", "F", { prereq: "FSL102H1" }),
      course("FSL122H1", "S", { prereq: "FSL120H1" }),
    ];

    expect(
      codes(french, "", {
        programs: programs(
          "<p>1. 1.0 credit from the following: (FSL100H1, FSL102H1)/ (FSL120H1, FSL122H1)</p>",
          "<p>1. FSL100H1/ FSL120H1</p>",
        ),
        done: ["FSL102H1"],
      }),
    ).toEqual(["FSL120H1"]);
    // Certificate in International Affairs (ASCER1469): this sequence starts over instead.
    expect(
      codes(
        [course("SPA101H1", "F"), course("PRT101H1", "F")],
        "<p>1. 2.0 credits from PRT100Y1/ (PRT101H1, PRT102H1), SPA100Y1/ (SPA101H1, SPA102H1)</p>",
        { done: ["SPA100Y1"] },
      ),
    ).toEqual(["PRT101H1"]);
  });

  it("is not held back by another course of the subject in the same credit list", () => {
    // Statistical Science Specialist (ASSPE2290): linear algebra is not a way to do calculus.
    const courses = [
      course("MAT149H1", "F", { prereq: "MAT148H1" }),
      course("MAT158H1", "F"),
      course("MAT224H1", "F", { prereq: "MAT223H1" }),
    ];
    const picked = codes(
      courses,
      `<p>1. 2.5 to 3.0 credits from STA130H1, (MAT148H1, MAT149H1)/ MAT137Y1/ (MAT158H1, MAT159H1)/
        MAT157Y1, MAT223H1/ MAT224H1/ MAT240H1</p>`,
      { done: ["MAT148H1", "MAT223H1"] },
    );

    expect(picked.sort()).toEqual(["MAT149H1", "MAT224H1"]);
  });
});

describe("a course another program asks for by name", () => {
  it("is suggested although a list elsewhere would settle for the one taken", () => {
    // Cognitive Science Major (ASMAJ1446B) with a life science program.
    const biology = [course("BIO120H1", "F"), course("BIO130H1", "F")];
    const both = programs("<p>1. BIO120H1/ BIO130H1</p>", "<p>1. BIO120H1, BIO130H1</p>");

    expect(codes(biology, "", { programs: both, done: ["BIO120H1"] })).toEqual(["BIO130H1"]);
    expect(codes(biology, "", { programs: both.slice(0, 1), done: ["BIO120H1"] })).toEqual([]);
  });

  it("stays a repeat when that program takes the course done in its place", () => {
    // Mathematics Specialist (ASSPE1165) with Mathematics & Its Applications (ASSPE1890).
    const analysis = [course("MAT158H1", "F"), course("MAT159H1", "F", { prereq: "MAT158H1" })];
    const both = programs(
      "<p>1. Analysis: (MAT158H1, MAT159H1/ MAT157Y1), MAT257Y1</p>",
      "<p>1. 2.5 credits from (MAT158H1, MAT159H1)/ MAT157Y1/ ((MAT148H1, MAT149H1)/ MAT137Y1, MAT246H1)</p>",
    );

    expect(codes(analysis, "", { programs: both, done: ["MAT148H1"] })).toContain("MAT158H1");
    expect(codes(analysis, "", { programs: both, done: ["MAT157Y1"] })).toEqual([]);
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
    vi.mocked(useEligibilityContext).mockReturnValue({
      planned: pinned, completed: {}, historyComplete: true, permissions: new Set(),
    });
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
