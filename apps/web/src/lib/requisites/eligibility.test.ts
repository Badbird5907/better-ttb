import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import type { ReqNode, RequisiteKind } from "./ast";
import { evaluateEligibility, evaluateRule } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";
import type { CompletedCourses } from "./satisfies";

function offering(code: string, sectionCode: SectionCode, prerequisitesText = "", corequisitesText = "") {
  return {
    id: `${code}-${sectionCode}`, code, sectionCode, maxCredit: code.includes("Y") ? 1 : 0.5,
    cmCourseInfo: { prerequisitesText, corequisitesText },
  } as Course;
}

const complete: EligibilityContext = { completed: {}, historyComplete: true, planned: [], permissions: new Set() };
const plan = (courseCode: string, sectionCode: SectionCode) => ({ courseCode, sectionCode });
function check(course: Course, completed: CompletedCourses = {}, context: Partial<EligibilityContext> = {}) {
  const planned = context.planned?.map(({ courseCode, sectionCode }) => offering(courseCode, sectionCode)) ?? [];
  return evaluateEligibility(course, buildRequisiteGraph([course, ...planned]), { ...complete, completed, ...context });
}

it("keeps the BCH210H1 transfer pair together and leaves the ordinary route open", () => {
  const course = offering("BCH210H1", "F", "(CHM135H1, CHM136H1)/CHM151Y1 NOTE: UTM students who have completed " +
    "CHM110H5 (exclusion to CHM135H1) &amp; CHM242H5 (exclusion to CHM136H1) will be permitted to enrol in BCH210H1.");
  const pair = { CHM110H5: 70, CHM242H5: 70 };
  expect(check(course, pair, { faculty: "ERIN" }).status).toBe("met");
  expect(check(course, pair, { faculty: "ARTSC" }).status).toBe("missing");
  expect(check(course, pair).status).toBe("review");
  expect(check(course, { CHM110H5: 70 }, { faculty: "ERIN" }).status).toBe("missing");
  expect(check(course, { CHM151Y1: 70 }, { faculty: "ERIN" }).status).toBe("met");
});

// Wording from the 2026–27 timetable, including the second paragraphs.
describe("CSC309H1 engineering alternative", () => {
  const course = offering("CSC309H1", "S",
    '<p>CSC209H1/ CSC209H5/ CSCB09H3</p> <p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> ' +
    '<a href="https://engineering.calendar.utoronto.ca/course/ESC180H1">ESC180H1</a>/ ' +
    '<a href="https://engineering.calendar.utoronto.ca/course/ESC190H1">ESC190H1</a>/ ' +
    '(<a href="https://engineering.calendar.utoronto.ca/course/APS105H1">APS105H1</a>, ' +
    '<a href="https://engineering.calendar.utoronto.ca/course/ECE244H1">ECE244H1</a>)</p>');

  it("uses the student's faculty in both directions", () => {
    const esc = { ESC180H1: 75 };
    expect(check(course, esc, { faculty: "APSC" }).status).toBe("met");
    const regular = check(course, esc, { faculty: "ARTSC" });
    expect(regular.status).toBe("missing");
    expect(regular.options).toEqual(["CSC209H1", "CSC209H5", "CSCB09H3"]);
    expect(regular.reasons.join(" ")).not.toMatch(/ESC180|APS105/);
    expect(check(course, { CSC209H1: null }, { faculty: "APSC" }).status).toBe("missing");
    expect(check(course, { CSC209H1: null }, { faculty: "ARTSC" }).status).toBe("met");
  });

  it("requires both halves of the paired route", () => {
    const partial = check(course, { APS105H1: 75 }, { faculty: "APSC" });
    expect(partial.status).toBe("missing");
    expect(partial.options).toEqual(["ESC180H1", "ESC190H1", "ECE244H1"]);
    expect(check(course, { APS105H1: 75, ECE244H1: null }, { faculty: "APSC" }).status).toBe("met");
  });

  it("checks ESC180 against the whole plan and the selected term", () => {
    const planned = [plan("CSC309H1", "S"), plan("ESC180H1", "F"), plan("CSC209H1", "S")];
    expect(check(course, {}, { planned, faculty: "APSC" }).status).toBe("on-track");
    expect(check(course, {}, { planned, faculty: "ARTSC" }).status).toBe("missing");
    expect(check(course, {}, { planned }).status).toBe("review");
    expect(check(course, {}, { planned: [plan("ESC180H1", "S")], faculty: "APSC" }).status).toBe("missing");
  });

  it("only needs the faculty for the verdict if the outcome changes", () => {
    const unknown = check(course, { ESC180H1: 75 });
    expect(unknown.status).toBe("review");
    expect(unknown.reasons.join(" ")).toMatch(/faculty/i);
    expect(unknown.options).toEqual([]);
    expect(check(course, { CSC209H1: null }).status).toBe("review");
    expect(check(course, { ESC180H1: 75, CSC209H1: null }).status).toBe("met");
    expect(check(course).status).toBe("missing");
  });
});

describe("CSC265H1 conditional companion", () => {
  const course = offering("CSC265H1", "F",
    "<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5/ minimum of 85% in CSCB36H3, MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1) </p> " +
    "<p>Notes: Students who have completed CSC240H1 must enrol in MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1 concurrently with CSC265H1, if they have not already completed one of those courses. " +
    "Students who have completed additional 200- or 300-level Mathematics courses may submit a prerequisite waiver request for permission to complete the statistics requirement as a co-requisite or to consider other courses as appropriate preparation for CSC265H1.</p>");
  const sameTerm = { planned: [plan("STA247H1", "F")] };

  it("checks the concurrent note and the 70% boundary", () => {
    const missing = check(course, { CSC240H1: 75 });
    expect(missing.status).toBe("missing");
    expect(missing.reasons.join(" ")).toMatch(/concurrent/i);
    expect(missing.options).toContain("STA247H1");
    expect(missing.options).not.toContain("CSC240H1");
    expect(check(course, { CSC240H1: 75, STA247H1: null }).status).toBe("met");
    expect(check(course, { CSC240H1: 70 }, sameTerm).status).toBe("on-track");
    expect(check(course, { CSC240H1: 69 }, sameTerm).status).toBe("missing");
    expect(check(course, { CSC240H1: 75 }, { planned: [plan("STA247H1", "S")] }).status).toBe("missing");
  });

  it("does not extend concurrent enrolment to the 85% route", () => {
    expect(check(course, { CSC236H1: 85 }, sameTerm).status).toBe("missing");
    expect(check(course, { CSC236H1: 85, STA247H1: null }).status).toBe("met");
    expect(check(course, { CSC236H1: 84, STA247H1: null }).status).toBe("missing");
  });

  it("respects the previous year's pending grade and an unconfirmed companion history", () => {
    const planned = [{ ...plan("CSC240H1", "S"), previousYear: true }, plan("MAT377H1", "Y")];
    expect(check(course, {}, { planned }).status).toBe("grade-pending");
    expect(check(course, { CSC240H1: 70 }, { planned }).status).toBe("on-track");
    expect(check(course, { CSC240H1: 70 }, { historyComplete: false }).status).toBe("review");
    expect(check(course, { CSC240H1: 70 }, { permissions: new Set([course.code]) }).status).toBe("missing");
  });
});

describe("course marks and averages", () => {
  const course = offering("CSC258H1", "S",
    "<p>(60% or higher in (CSC148H1/ CSC148H5/ CSCA48H3), 60% or higher in (CSC165H1/ CSC240H1/ MAT102H5/ MATA67H3/ CSCA67H3))/ 60% or higher in CSC111H1</p>");

  it("keeps known grades, missing marks and unrecorded courses distinct", () => {
    const done = { CSC148H1: 65 };
    expect(check(course, { ...done, CSC165H1: 60 }).status).toBe("met");
    const low = check(course, { ...done, CSC165H1: 59 });
    expect(low.status).toBe("missing");
    expect(low.reasons.join(" ")).toMatch(/CSC165H1.*60%/);
    expect(low.options).not.toContain("CSC165H1");
    const pending = check(course, { ...done, CSC165H1: null });
    expect(pending.status).toBe("grade-pending");
    expect(pending.reasons.join(" ")).toMatch(/CSC165H1.*60%/);
    expect(pending.options).toEqual([]);
    expect(check(course, done, { planned: [plan("CSC165H1", "F")] }).status).toBe("grade-pending");
    expect(check(course, done, { planned: [plan("CSC165H1", "S")] }).status).toBe("missing");
    expect(check(course, { ...done, CSC165H1: null, CSC111H1: 60 })).toMatchObject({
      status: "met", reasons: [], options: [],
    });
  });

  it("checks both 60% groups independently across campuses", () => {
    expect(check(course, { CSCA48H3: 60, MAT102H5: 60 }).status).toBe("met");
    expect(check(course, { CSCA48H3: 59, MAT102H5: 95 }).status).toBe("missing");
    expect(check(course, { CSC148H5: 95, CSCA67H3: 59 }).status).toBe("missing");
    expect(check(course, { CSC148H5: 95, CSCA67H3: 59 }, { historyComplete: false }).status).toBe("review");
    expect(check(course, { CSC111H1: 59 }).status).toBe("missing");
  });

  it("keeps STA357H1's average across both courses", () => {
    const stats = offering("STA357H1", "F",
      "<p>STA257H1/ STA237H1(80%), MAT257Y1/ MAT237Y1/ MAT235Y1(80%)/ [(MAT235H1, MAT236H1) (average of both must be 80%)]</p>");
    const first = { STA257H1: null, MAT235H1: 90 };
    expect(check(stats, { ...first, MAT236H1: 70 }).status).toBe("met");
    expect(check(stats, { ...first, MAT236H1: 69 }).status).toBe("missing");
    const pending = check(stats, { ...first, MAT236H1: null });
    expect(pending.status).toBe("grade-pending");
    expect(pending.reasons.join(" ")).toMatch(/average.*80%/i);
    expect(check(stats, first).status).toBe("missing");
  });
});

describe("plan timing", () => {
  const node: ReqNode = { type: "course", code: "MAT157Y1" };
  const graph = buildRequisiteGraph(["F", "S", "Y"].map((term) => offering("MAT157Y1", term as SectionCode)));
  function status(target: SectionCode, section: SectionCode, kind: RequisiteKind, previousYear = false) {
    return evaluateRule(node, kind, offering("MAT247H1", target), graph, {
      ...complete, planned: [{ ...plan("MAT157Y1", section), previousYear }],
    }).status;
  }

  it.each([
    ["F", "F", "missing", "on-track"],
    ["F", "Y", "missing", "on-track"],
    ["F", "S", "missing", "missing"],
    ["S", "F", "on-track", "on-track"],
    ["S", "Y", "missing", "on-track"],
    ["S", "S", "missing", "on-track"],
    ["Y", "F", "missing", "on-track"],
    ["Y", "Y", "missing", "on-track"],
    ["Y", "S", "missing", "missing"],
  ] as const)("checks target %s with planned %s at the start of the target", (target, section, prior, companion) => {
    expect(status(target, section, "prereq")).toBe(prior);
    expect(status(target, section, "coreq")).toBe(companion);
    expect(status(target, section, "prereq", true)).toBe("on-track");
  });

  it("keeps previous-year marks pending and never replaces a transcript grade with a plan", () => {
    const course = offering("CSC207H1", "F", "60% or higher in CSC148H1");
    const planned = [{ ...plan("CSC148H1", "S"), previousYear: true }];
    expect(check(course, {}, { planned }).status).toBe("grade-pending");
    expect(check(course, { CSC148H1: 59 }, { planned }).status).toBe("missing");
    expect(check(course, { CSC148H1: 60 }, { planned }).status).toBe("met");
  });

  it("requires corequisites as well as prerequisites and drops an entire satisfied alternative", () => {
    const course = offering("MAT247H1", "S", "<p>MAT240H1/ MAT240H5</p>",
      "<p>(MAT158H1, MAT159H1)/ MAT157Y1/ (MAT157H5, MAT159H5)</p>");
    const partial = { MAT240H1: 80, MAT158H1: null };
    const missing = check(course, partial);
    expect(missing.prereq.status).toBe("met");
    expect(missing.coreq.status).toBe("missing");
    expect(missing.status).toBe("missing");
    expect(missing.options).toEqual(["MAT159H1", "MAT157Y1", "MAT157H5", "MAT159H5"]);
    expect(check(course, partial, { planned: [plan("MAT157Y1", "Y")] })).toMatchObject({
      status: "on-track", reasons: [], options: [],
    });
    expect(check(course, { MAT157Y1: 75 }).status).toBe("missing");
  });
});

describe("evidence and applicability", () => {
  it("distinguishes absent history from a known gap without weakening known results", () => {
    const course = offering("ACT391H1", "S", "ACT390H1");
    const unknown = check(course, {}, { historyComplete: false });
    expect(unknown.status).toBe("review");
    expect(unknown.reasons.join(" ")).toMatch(/completed.*ACT390H1/i);
    expect(unknown.options).toEqual(["ACT390H1"]);
    expect(check(course).status).toBe("missing");
    expect(check(course, { ACT390H1: null }, { historyComplete: false }).status).toBe("met");
    expect(check(course, {}, { historyComplete: false, planned: [plan("ACT390H1", "F")] }).status).toBe("on-track");
    const graded = offering("CSC207H1", "F", "60% or higher in CSC148H1");
    expect(check(graded, { CSC148H1: 59 }, { historyComplete: false }).status).toBe("missing");
  });

  it("uses only an explicit permission option for this course", () => {
    const either = offering("DRE202H5", "S", "<p>DRE201H5 or permission of the instructor.</p>");
    const both = offering("SLA321H1", "F", "SLA220Y1 and permission of instructor");
    const gpa = offering("MGT401H5", "F", "Cumulative GPA of at least 2.70");
    const granted = { permissions: new Set([either.code, both.code, gpa.code]) };
    const unresolved = check(either, {}, { permissions: new Set([both.code]) });
    expect(unresolved.status).toBe("review");
    expect(unresolved.reasons.join(" ")).toMatch(/permission/i);
    expect(check(either, {}, granted).status).toBe("met");
    expect(check(either, { DRE201H5: null }).status).toBe("met");
    expect(check(both).status).toBe("missing");
    expect(check(both, {}, granted).status).toBe("missing");
    expect(check(both, { SLA220Y1: null }).status).toBe("review");
    expect(check(both, { SLA220Y1: null }, granted).status).toBe("met");
    expect(check(gpa, {}, granted).status).toBe("review");
    expect(evaluateRule({ type: "text", text: "Permission may be needed" }, "prereq", gpa,
      buildRequisiteGraph([]), { ...complete, ...granted }).status).toBe("review");
  });

  it("does not let an uncertain condition change a decisive AND, OR or count", () => {
    const target = offering("RSM301H1", "F", "9.0 credits, Cumulative GPA of at least 2.70 ");
    expect(check(target).status).toBe("missing");
    const known: ReqNode = { type: "course", code: "BIO260H1" };
    const absent: ReqNode = { type: "course", code: "HMB265H1" };
    const unknown: ReqNode = { type: "text", condition: "equivalence", text: "or equivalent" };
    const test = (node: ReqNode) => evaluateRule(node, "prereq", target, buildRequisiteGraph([]), {
      ...complete, completed: { BIO260H1: null }, permissions: new Set([target.code]),
    });
    expect(test({ type: "or", children: [unknown, known] })).toEqual({ status: "met", reasons: [], options: [] });
    expect(test({ type: "and", children: [unknown, absent] }).status).toBe("missing");
    expect(test({ type: "nOf", n: 2, children: [unknown, absent, known] }).status).toBe("review");
    expect(test({ type: "nOf", n: 2, children: [unknown, absent] }).status).toBe("missing");
  });

  it("skips a non-applicable rule, including a nested conditional path", () => {
    const target = offering("MUN220H1", "S");
    const only: ReqNode = { type: "or", children: [{ type: "course", code: "CHE249H1", faculties: ["APSC"] }] };
    const test = (context: Partial<EligibilityContext>) =>
      evaluateRule(only, "coreq", target, buildRequisiteGraph([]), { ...complete, ...context });
    expect(test({ faculty: "ARTSC" }).status).toBe("none-listed");
    expect(test({ faculty: "APSC" }).status).toBe("missing");
    expect(test({}).status).toBe("review");
    expect(test({ completed: { CHE249H1: null } }).status).toBe("met");
  });

  it("uses the selected offering, independently of the graph's preferred term", () => {
    const fall = offering("ACT391H1", "F", "ACT390H1");
    // Deliberately vary the second offering to exercise the lookup.
    const winter = offering("ACT391H1", "S", "ACT390H1", "ACT240H1");
    const graph = buildRequisiteGraph([winter, fall]);
    const student = { ...complete, completed: { ACT390H1: null } };
    expect(evaluateEligibility(fall, graph, student).status).toBe("met");
    expect(evaluateEligibility(winter, graph, student)).toMatchObject({ status: "missing", options: ["ACT240H1"] });
  });

  it("distinguishes missing source data from no listed rules and ignores preparation and exclusions", () => {
    const empty = offering("ACT391H1", "F");
    const missing = { ...empty, cmCourseInfo: null } as Course;
    expect(check(missing).status).toBe("review");
    expect(check(missing).reasons.join(" ")).toMatch(/unavailable/i);
    expect(check({ ...empty, cmCourseInfo: { description: "Course" } } as Course).status).toBe("review");
    expect(check({ ...empty, cmCourseInfo: { prerequisitesText: null, corequisitesText: null } } as Course).status).toBe("none-listed");
    expect(check(empty).status).toBe("none-listed");
    const advice = {
      ...empty,
      cmCourseInfo: { ...empty.cmCourseInfo, recommendedPreparation: "ACT390H1", exclusionsText: "ACT240H1" },
    } as Course;
    expect(check(advice, { ACT240H1: null }).status).toBe("none-listed");
  });
});

describe("credit and count rules", () => {
  it("preserves the number of courses required and offers only unresolved choices", () => {
    const course = offering("CSB427H1", "S", "BIO260H1/HMB265H1, two of CSB328H1/CSB331H1/CSB349H1/MGY350H1");
    const one = { BIO260H1: null, CSB328H1: null };
    expect(check(course, one)).toMatchObject({ status: "missing", options: ["CSB331H1", "CSB349H1", "MGY350H1"] });
    expect(check(course, one, { planned: [plan("CSB331H1", "F")] }).status).toBe("on-track");
    expect(check(course, { ...one, CSB331H1: null }).status).toBe("met");
  });

  it("uses published weights for a list as well as a plain total", () => {
    const course = offering("CRI364H1", "F", "1.0 credit from: CRI205H1, CRI210H1, CRI215H1, CRI225H1");
    const first = offering("CRI205H1", "F");
    const done = { CRI205H1: null, CRI210H1: null };
    expect(check(course, done).status).toBe("met");
    // Deliberately reduce a listed course's weight so two H courses no longer suffice.
    const graph = buildRequisiteGraph([course, { ...first, maxCredit: 0.25 }]);
    const student = { ...complete, completed: done };
    const short = evaluateEligibility(course, graph, student);
    expect(short.status).toBe("missing");
    expect(short.options).toEqual(["CRI215H1", "CRI225H1"]);
    expect(evaluateEligibility(course, graph, {
      ...student, planned: [{ ...plan("CRI215H1", "S"), previousYear: true }],
    }).status).toBe("on-track");
    const total: ReqNode = { type: "credits", raw: "1.0 credit" };
    expect(evaluateRule(total, "prereq", course, graph, student).status).toBe("missing");
  });

  it("does not reuse the required courses for additional credits", () => {
    const course = offering("CIN349H1", "Y", "CIN105Y1, CIN201Y1, and 2.0 additional CIN credits");
    const short = { CIN105Y1: null, CIN201Y1: null, CIN301Y1: null };
    expect(check(course, short).status).toBe("missing");
    expect(check(course, { ...short, CIN302Y1: null }).status).toBe("met");
    expect(check(course, short, { planned: [plan("CIN302Y1", "Y")] }).status).toBe("missing");
    expect(check(course, short, { planned: [{ ...plan("CIN302Y1", "Y"), previousYear: true }] }).status).toBe("on-track");
  });

  it("retains each minimum grade in a credit pool", () => {
    const course = offering("STA496H1", "S", "At least 1.0 STA credit at the 300+ level with a minimum grade of 80% in each course");
    const first = { STA302H1: 85 };
    expect(check(course, { ...first, STA303H1: 80 }).status).toBe("met");
    expect(check(course, { ...first, STA303H1: 79 }).status).toBe("missing");
    expect(check(course, { ...first, STA303H1: null }).status).toBe("grade-pending");
    expect(check(course, first, { planned: [plan("STA303H1", "F")] }).status).toBe("grade-pending");
  });

  it("checks a credit ceiling against the plan, even if the current transcript is below it", () => {
    const course = offering("MGY280H1", "S", "Students cannot have completed more than 8.5 credits");
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`HIS10${i}Y1`, null]));
    expect(check(course, eight).status).toBe("met");
    expect(check(course, eight, { historyComplete: false }).status).toBe("review");
    const planned = [plan("BIO120H1", "F"), plan("BIO130H1", "F")];
    expect(check(course, eight, { planned }).status).toBe("missing");
    expect(check(course, { ...eight, MAT137Y1: null }, { historyComplete: false }).status).toBe("missing");
  });
});

describe("combinations of annotated rules", () => {
  const target = offering("MUN220H1", "S");
  const graph = buildRequisiteGraph([]);
  const test = (node: ReqNode, context: Partial<EligibilityContext> = {}) =>
    evaluateRule(node, "prereq", target, graph, { ...complete, ...context });

  it("checks the whole rule for each faculty, including the default path", () => {
    const exclusive: ReqNode = {
      type: "and",
      children: [
        { type: "course", code: "ECO105Y1", exceptFaculties: ["APSC"] },
        { type: "course", code: "CHE249H1", faculties: ["APSC"] },
      ],
    };
    expect(test(exclusive).status).toBe("missing");
    expect(test(exclusive, { completed: { ECO105Y1: null } }).status).toBe("review");
    expect(test(exclusive, { completed: { ECO105Y1: null, CHE249H1: null } }).status).toBe("met");
    expect(test(exclusive, { faculty: "ERIN" }).options).toEqual(["ECO105Y1"]);
  });

  it("preserves reserved courses and grades in an additional weighted list", () => {
    const reserve: ReqNode = { type: "course", code: "HMB306H1" };
    const extra: ReqNode = {
      type: "nOf", n: 1, credits: 0.5, additional: true, besides: [reserve],
      children: [reserve, { type: "course", code: "PHL281H1", minGrade: 70 }],
    };
    const first = { HMB306H1: null };
    expect(test(extra, { completed: first })).toMatchObject({ status: "missing", options: ["PHL281H1"] });
    expect(test(extra, { completed: { ...first, PHL281H1: 69 } }).status).toBe("missing");
    expect(test(extra, { completed: { ...first, PHL281H1: 70 } }).status).toBe("met");
  });

  it("neither counts the target itself nor invents evidence for an unknown credit category", () => {
    const course = offering("ACT391H1", "S");
    const coreq: ReqNode = { type: "credits", raw: "0.5 credit" };
    expect(evaluateRule(coreq, "coreq", course, graph, {
      ...complete, planned: [plan(course.code, "S")],
    }).status).toBe("missing");
    const breadth: ReqNode = { type: "credits", raw: "0.5 credit in BR=1/ BR=2" };
    expect(test(breadth, { completed: { PHL100Y1: null } }).status).toBe("review");
    expect(test(breadth).status).toBe("missing");
  });
});

it("does not give a stale or cancelled pin credit for a concurrent requirement", () => {
  const target = offering("CSC265H1", "F", "CSC240H1", "STA247H1");
  const stats = offering("STA247H1", "F");
  const evidence = { ...complete, completed: { CSC240H1: 75 }, planned: [plan(stats.code, "F")] };
  const status = (...courses: Course[]) =>
    evaluateEligibility(target, buildRequisiteGraph([target, ...courses]), evidence).status;
  expect(status()).toBe("missing");
  expect(status(offering("STA247H1", "S"))).toBe("missing");
  expect(status({ ...stats, cancelInd: "Y" })).toBe("missing");
  expect(status(stats)).toBe("on-track");
});

it("honors the explicit same-term exception for ECE361H1", () => {
  const course = offering("ECE361H1", "F", "ECE302H1/MIE286H1",
    "ECE302H1. (Students must take the co-requisite, ECE302H1 in the same term as ECE361H, OR in a term before taking ECE361H1.)");
  expect(check(course, {}, { planned: [plan("ECE302H1", "F")] }).status).toBe("on-track");
  expect(check(course, {}, { planned: [plan("ECE302H1", "S")] }).status).toBe("missing");
  expect(check(course, { ECE302H1: 75 }).status).toBe("met");
});

it("keeps both approvals for PSY402H1 when the prerequisite field is empty", () => {
  const content = "Permission must be obtained through: 1) the instructor of the grad course; and, 2) the Graduate Administrator.";
  const course = { ...offering("PSY402H1", "F"), notes: [{ type: "COURSE", name: "Course Note", content }] };
  const result = check(course);
  expect(result.status).toBe("review");
  expect(result.reasons.join(" ")).toContain("Graduate Administrator");
  expect(check(course, {}, { permissions: new Set([course.code]) }).status).toBe("met");
});
