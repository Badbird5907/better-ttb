import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import {
  createCourseSearch,
  DEFAULT_SEARCH_FILTERS,
  searchCourses,
} from "@/lib/search";
import { normalizeLibrary } from "@/lib/sync/library";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { campusProgress } from "./campus-credits";

type Campus = "ERIN" | "SCAR";

/** A course as the feed has it: the calendar's categories, and each campus's timetable tags. */
function offering(
  code: string,
  calendar: string[] | null,
  tags: Partial<Record<Campus, string[]>>,
  overrides: Partial<Course> = {},
): Course {
  const division = code.endsWith("5") ? "ERIN" : code.endsWith("3") ? "SCAR" : "ARTSC";
  return {
    ...csc108Course,
    id: code,
    code,
    faculty: { ...csc108Course.faculty, code: division },
    maxCredit: code.at(-2) === "Y" ? 1 : 0.5,
    breadths: Object.entries(tags).map(([org, codes]) => ({
      org: { code: org },
      breadthTypes: codes.map((tag) => ({ code: tag })),
    })),
    // The feed has null, not an empty list, where the calendar says nothing.
    cmCourseInfo: {
      ...csc108Course.cmCourseInfo!,
      distributionRequirements: (division === "SCAR" ? null : calendar) as string[],
      breadthRequirements: (division === "SCAR" ? calendar : null) as string[],
    },
    ...overrides,
  };
}

const SOCIAL_BEHAVIOURAL = "Social & Behavioural Sciences";
const HISTORY_PHILOSOPHY = "History, Philosophy & Cultural Studies";

function credits(...args: Parameters<typeof campusProgress>) {
  const { rows } = campusProgress(...args);
  return Object.fromEntries(rows.filter((row) => row.credits > 0).map((row) => [row.label, row.credits]));
}

describe("the calendar's category", () => {
  it.each([
    ["SCAR", "PSYC16H3", [SOCIAL_BEHAVIOURAL], ["NatSci"]],
    ["SCAR", "LINC35H3", ["Quantitative Reasoning"], ["Arts"]],
    ["ERIN", "GGR384H5", ["Science"], ["SSc"]],
  ] as const)("wins over a different timetable tag (%s %s)", (campus, code, calendar, tags) => {
    const course = offering(code, [...calendar], { [campus]: [...tags] });
    expect(credits(campus, [course], [code])).toEqual({ [calendar[0]]: 0.5 });
  });

  it.each([
    ["ERIN", "GRK101H5", "Humanities", []],
    ["SCAR", "CSCD94H3", "Quantitative Reasoning", []],
    ["ERIN", "WGS367H5", "Humanities", ["Hum", "SSc"]],
  ] as const)("counts when the timetable has no tag, or an extra one (%s %s)", (campus, code, category, tags) => {
    const course = offering(code, [category], { [campus]: [...tags] });
    const progress = campusProgress(campus, [course], [code]);
    expect(credits(campus, [course], [code])).toEqual({ [category]: 0.5 });
    expect(progress.unassigned).toEqual([]);
  });

  it("decides which courses the category filter finds (PSYC16H3)", () => {
    const course = offering("PSYC16H3", [SOCIAL_BEHAVIOURAL], { SCAR: ["NatSci"] });
    const find = (...breadthCodes: string[]) =>
      searchCourses(createCourseSearch([course]), "", { ...DEFAULT_SEARCH_FILTERS, breadthCodes });
    expect(find("SocBeh")).toEqual([course]);
    expect(find("NatSci")).toEqual([]);
  });

  it("leaves the timetable tag in charge where the calendar is silent (CHMA12H3)", () => {
    const course = offering("CHMA12H3", null, { SCAR: ["NatSci"] });
    expect(credits("SCAR", [course], ["CHMA12H3"])).toEqual({ "Natural Sciences": 0.5 });
  });

  it("does not read Arts & Science distribution as UTM's (ANT339H1)", () => {
    const course = offering("ANT339H1", ["Science"], { ERIN: ["SSc"] });
    expect(credits("ERIN", [course], ["ANT339H1"])).toEqual({ "Social Science": 0.5 });
  });

  it("settles a course it lists under None (ISP299H5), as zero credits do (UTM010H5)", () => {
    const courses = [
      offering("ISP299H5", ["None"], {}),
      offering("UTM010H5", null, {}, { maxCredit: 0 }),
    ];
    const progress = campusProgress("ERIN", courses, ["ISP299H5", "UTM010H5"]);
    expect(progress.uncounted).toEqual(["ISP299H5", "UTM010H5"]);
    expect(progress.unsettled).toEqual([]);
  });
});

describe("a course listed in two categories", () => {
  // "Some courses have two assigned distributions. In these cases, the course will count
  // towards one distribution requirement, but cannot fulfill two requirements simultaneously."
  const dts201 = offering("DTS201H5", ["Humanities", "Social Science"], { ERIN: ["Hum", "SSc"] });
  const eco101 = offering("ECO101H5", ["Social Science"], { ERIN: ["SSc"] });
  const taken = ["ECO101H5", "DTS201H5"];

  it("asks which one, and offers no other (DTS201H5)", () => {
    const progress = campusProgress("ERIN", [dts201, eco101], taken);
    expect(progress.unsettled).toEqual([{
      code: "DTS201H5",
      reason: "several",
      options: [{ category: 1, label: "Humanities" }, { category: 3, label: "Social Science" }],
      assigned: undefined,
    }]);
    expect(progress.unassigned).toEqual(["DTS201H5"]);
    expect(credits("ERIN", [dts201, eco101], taken)).toEqual({ "Social Science": 0.5 });
  });

  it("counts toward the student's choice only", () => {
    expect(credits("ERIN", [dts201, eco101], taken, { "ERIN:DTS201H5": 3 })).toEqual({ "Social Science": 1 });
    expect(credits("ERIN", [dts201, eco101], taken, { "ERIN:DTS201H5": 1 })).toEqual({ Humanities: 0.5, "Social Science": 0.5 });
    expect(campusProgress("ERIN", [dts201, eco101], taken, { "ERIN:DTS201H5": 3 }).unassigned).toEqual([]);
  });

  it("ignores a choice the calendar rules out", () => {
    const answers = { "ERIN:DTS201H5": 2 as const };
    expect(credits("ERIN", [dts201], ["DTS201H5"], answers)).toEqual({});
    expect(campusProgress("ERIN", [dts201], ["DTS201H5"], answers).unassigned).toEqual(["DTS201H5"]);
  });

  it("keeps a full-year course whole (JEG417Y5)", () => {
    const course = offering("JEG417Y5", ["Social Science", "Science"], { ERIN: ["Sci", "SSc"] });
    expect(credits("ERIN", [course], ["JEG417Y5"], { "ERIN:JEG417Y5": 2 }))
      .toEqual({ Science: 1 });
  });

  it("works the same at UTSC (GGRD38H3)", () => {
    const course = offering("GGRD38H3", [HISTORY_PHILOSOPHY, SOCIAL_BEHAVIOURAL], { SCAR: ["HisPhil", "SocBeh"] });
    expect(campusProgress("SCAR", [course], ["GGRD38H3"]).unassigned).toEqual(["GGRD38H3"]);
    expect(credits("SCAR", [course], ["GGRD38H3"], { "SCAR:GGRD38H3": 3 }))
      .toEqual({ [SOCIAL_BEHAVIOURAL]: 0.5 });
  });
});

describe("a course with no category on record", () => {
  it.each([
    ["SCAR", "PSYB07H3", 5, "Quantitative Reasoning", 0.5],
    ["SCAR", "CHMD39H3", 2, HISTORY_PHILOSOPHY, 0.5],
    ["ERIN", "ANT299H5", 1, "Humanities", 0.5],
    ["ERIN", "MAT137Y5", 2, "Science", 1],
  ] as const)("can be placed by hand when it isn't offered this year (%s %s)", (campus, code, answer, label, weight) => {
    const open = campusProgress(campus, [], [code]);
    expect(open.unsettled).toMatchObject([{ code, reason: "missing", assigned: undefined }]);
    expect(open.unsettled[0]!.options).toHaveLength(open.rows.length);
    expect(credits(campus, [], [code], { [`${campus}:${code}`]: answer })).toEqual({ [label]: weight });
  });

  it("asks, and accepts that there is none (PHLD90H3)", () => {
    const course = offering("PHLD90H3", null, { SCAR: [] });
    expect(campusProgress("SCAR", [course], ["PHLD90H3"]).unsettled).toMatchObject([
      { reason: "unlisted", assigned: undefined },
    ]);
    const answered = campusProgress("SCAR", [course], ["PHLD90H3"], { "SCAR:PHLD90H3": 0 });
    expect(answered.unsettled).toMatchObject([{ assigned: 0 }]);
    expect(answered.unassigned).toEqual([]);
    expect(answered.rows.every((row) => row.credits === 0)).toBe(true);
  });

  // No code does this in 2026-27, but special topics can.
  it("asks which offering was taken when their categories differ", () => {
    const fall = offering("XYZ100H5", ["Science"], {});
    const winter = offering("XYZ100H5", ["Humanities"], {});
    expect(campusProgress("ERIN", [fall, winter], ["XYZ100H5"]).unsettled).toMatchObject([
      { reason: "offerings", options: [{ label: "Humanities" }, { label: "Science" }] },
    ]);
  });

  it("asks which offering was taken when only one of them carries credit", () => {
    const courses = [0, 0.5].map((maxCredit) => offering("XYZ100H5", ["Science"], {}, { maxCredit }));
    const open = campusProgress("ERIN", courses, ["XYZ100H5"]);
    expect(open.uncounted).toEqual([]);
    expect(open.unsettled).toMatchObject([
      { reason: "offerings", options: [{ label: "Science" }], assigned: undefined },
    ]);
    expect(credits("ERIN", courses, ["XYZ100H5"], { "ERIN:XYZ100H5": 2 })).toEqual({ Science: 0.5 });
    expect(credits("ERIN", courses, ["XYZ100H5"], { "ERIN:XYZ100H5": 0 })).toEqual({});
  });

  it("counts no more than the smallest offering when their weights differ", () => {
    const courses = [1, 0.5].map((maxCredit) => offering("XYZ100Y5", ["Science"], {}, { maxCredit }));
    expect(credits("ERIN", courses, ["XYZ100Y5"])).toEqual({ Science: 0.5 });
  });
});

describe("the student's answers", () => {
  // Written out, because saved answers depend on this key staying the same.
  const answers = { "ERIN:ITA499H5": 2 as const };

  it("stay with one campus and never reach a course the calendar settles", () => {
    const eco101 = offering("ECO101H5", ["Social Science"], {});
    expect(credits("SCAR", [], ["ITA499H5"], answers)).toEqual({});
    expect(credits("ERIN", [], ["ITA499H5"], { ITA499H5: 2 })).toEqual({ Humanities: 0.5 });
    expect(credits("ERIN", [eco101], ["ECO101H5"], { "ERIN:ECO101H5": 1 }))
      .toEqual({ "Social Science": 0.5 });
  });

  it("sync with an account like Arts & Science ones", () => {
    const { breadth } = normalizeLibrary({ version: 1, breadth: answers });
    expect(credits("ERIN", [], ["ITA499H5"], breadth)).toEqual({ Science: 0.5 });
  });
});

describe("calendar courses absent from the timetable", () => {
  it.each([
    ["ERIN", "ITA499H5", "Humanities", 0.5],
    ["ERIN", "ARA305Y5", "Humanities", 1],
    ["ERIN", "ANT218H5", "Science", 0.5],
    ["ERIN", "CCT273H5", "Social Science", 0.5],
    ["SCAR", "ANTB35H3", "Arts, Literature & Language", 0.5],
    ["SCAR", "WSTB25H3", HISTORY_PHILOSOPHY, 0.5],
    ["SCAR", "ACMB10H3", SOCIAL_BEHAVIOURAL, 0.5],
    ["SCAR", "ANTC49H3", "Natural Sciences", 0.5],
    ["SCAR", "CSCD25H3", "Quantitative Reasoning", 0.5],
  ] as const)("counts %s %s once under %s", (campus, code, label, weight) => {
    expect(credits(campus, [], [code, code])).toEqual({ [label]: weight });
    expect(campusProgress(campus, [], [code]).unsettled).toEqual([]);
  });

  it("uses the actual offering even if its category is blank or different", () => {
    const code = "ITA499H5";
    const blank = offering(code, null, {});
    expect(campusProgress("ERIN", [blank], [code]).unassigned).toEqual([code]);
    expect(credits("ERIN", [offering(code, ["Science"], {})], [code])).toEqual({ Science: 0.5 });
  });

  it("keeps saved choices editable, including a deliberate no category", () => {
    const code = "WSTB25H3";
    const progress = campusProgress("SCAR", [], [code], { "SCAR:WSTB25H3": 0 });
    expect(progress.unsettled).toMatchObject([{ assigned: 0, calendarLabel: HISTORY_PHILOSOPHY }]);
    expect(progress.unassigned).toEqual([]);
    expect(progress.rows.every(row => row.credits === 0)).toBe(true);
    expect(credits("SCAR", [], [code], { "SCAR:WSTB25H3": 3 })).toEqual({ [SOCIAL_BEHAVIOURAL]: 0.5 });
  });

  it("asks which listed category to count and keeps the full weight together", () => {
    const open = campusProgress("ERIN", [], ["ANT397Y5"]);
    expect(open.unassigned).toEqual(["ANT397Y5"]);
    expect(open.unsettled).toMatchObject([{
      reason: "several", options: [{ label: "Science" }, { label: "Social Science" }],
    }]);
    expect(credits("ERIN", [], ["ANT397Y5"], { "ERIN:ANT397Y5": 3 })).toEqual({ "Social Science": 1 });
    expect(campusProgress("SCAR", [], ["HLTB30H3"]).unsettled).toMatchObject([{
      reason: "several", options: [{ category: 1 }, { category: 3 }],
    }]);
  });

  it("leaves missing credit fields, retired codes and other campuses for the student", () => {
    const codes = ["ENG309H5", "WRI203H5", "WSTB25H3", "CSC108H1"];
    expect(campusProgress("ERIN", [], codes).unassigned).toEqual(codes);
  });

  it("never credits a zero-credit course, even with a label or saved choice", () => {
    expect(campusProgress("ERIN", [], ["MGT010H5"], { "ERIN:MGT010H5": 3 }).uncounted).toEqual(["MGT010H5"]);
    expect(campusProgress("ERIN", [], ["UTM010H5"], { "ERIN:UTM010H5": 1 }).uncounted).toEqual(["UTM010H5"]);
    const codes = ["BIOB90H3", "BIOC90H3", "COPB31H3"];
    expect(campusProgress("SCAR", [], codes).uncounted).toEqual(codes);
  });
});
