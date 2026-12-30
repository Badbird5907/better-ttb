import { readFileSync } from "node:fs";
import type { Course, DegreeProgram, ProgramCatalog, Section } from "@better-ttb/shared";
import { expect, it } from "vitest";

import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { createScheduleFitFinder } from "@/lib/schedule-fit";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { FALL_2026, WINTER_2027 } from "@better-ttb/shared";

import { electiveList, listElectives } from "./elective-options";
import { pickElectives, type PickerInput } from "./elective-picker";
import { minorConflict } from "./minors";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);
const program = (id: string) => catalog.programs.find((entry) => entry.id === id)!;

function section(name: string, day: 1 | 2 | 3 | 4 | 5, hour: number, changes: Partial<Section> = {}): Section {
  const [lecture] = csc108Course.sections;
  return {
    ...lecture!,
    name, teachMethod: name.slice(0, 3), sectionNumber: name.slice(3),
    linkedMeetingSections: [], enrolmentInd: "", enrolmentControls: [], notes: [],
    cancelInd: "N", openLimitInd: "N", currentEnrolment: 10, maxEnrolment: 100,
    deliveryModes: [{ session: FALL_2026, mode: "INPER" }, { session: WINTER_2027, mode: "INPER" }],
    meetingTimes: [FALL_2026, WINTER_2027].map((sessionCode) => ({
      ...lecture!.meetingTimes[0]!, sessionCode,
      start: { day, millisofday: hour * 3_600_000 }, end: { day, millisofday: (hour + 1) * 3_600_000 },
    })),
    ...changes,
  };
}

function course(code: string, sections: Section[], changes: Partial<Course> & { tags?: string[]; prereq?: string; excl?: string } = {}): Course {
  const { tags = [], prereq = "", excl = "", ...rest } = changes;
  return {
    ...csc108Course, id: code + (rest.sectionCode ?? "F"), code, name: `${code} name`, sectionCode: "F",
    minCredit: 0.5, maxCredit: 0.5, primaryTeachMethod: "LEC", notes: [], cancelInd: "N", sections,
    breadths: tags.length ? [{ org: { code: "APSC" }, breadthTypes: tags.map((tag) => ({ kind: "ELECTIVE", code: tag })) }] : [],
    cmCourseInfo: { ...csc108Course.cmCourseInfo!, prerequisitesText: prereq, corequisitesText: "", exclusionsText: excl, recommendedPreparation: "" },
    ...rest,
  };
}

const HSS = ["CS", "HSS"];

function pick(ids: string[], courses: Course[], options: Partial<Omit<PickerInput, "context">> & {
  completed?: string[]; planned?: PickerInput["context"]["planned"];
} = {}) {
  const { completed = [], planned = [], ...rest } = options;
  return pickElectives({
    term: "fall", year: 3, selected: [], excluded: new Set(), count: 5, courses,
    graph: buildRequisiteGraph(courses),
    programs: ids.map((id) => ({ program: program(id), overrides: new Set<string>() })),
    context: {
      completed: Object.fromEntries(completed.map((code) => [code, 80])), planned,
      faculty: "APSC", historyComplete: true, permissions: new Set(),
    },
    ...rest,
  });
}
const codes = (result: ReturnType<typeof pick>) => result.picks.map((entry) => entry.course.code).sort();

it("picks for open degree and minor requirements, and says which", () => {
  const result = pick(["AECPEBASC", "AEMINBUS"], [
    course("JRE300H1", [section("LEC0101", 1, 9)], { tags: ["CS"] }),
    course("HIS100H1", [section("LEC0101", 2, 9)], { tags: HSS }),
    course("ECE316H1", [section("LEC0101", 3, 9)]),
    course("BIO100H1", [section("LEC0101", 4, 9)]),
  ]);
  expect(codes(result)).toEqual(["ECE316H1", "HIS100H1", "JRE300H1"]);
  const [minor] = result.picks.filter((entry) => entry.course.code === "JRE300H1");
  expect(minor).toMatchObject({ programId: "AEMINBUS", requirement: "Required course JRE300H1", alsoListed: ["Computer Engineering"] });
  expect(result.picks.find((entry) => entry.hss)?.requirement).toBe("Complementary studies requirement");
});

it("only takes sections with seats that fit, and reports the rest", () => {
  const core = course("ECE335H1", [section("LEC0101", 1, 9)]);
  const selected = [{ courseKey: "ECE335H1:F", courseCode: "ECE335H1", sectionCode: "F" as const, teachMethod: "LEC", section: core.sections[0]! }];
  const full = { currentEnrolment: 100 };
  const result = pick(["AECPEBASC"], [
    core,
    course("ECE316H1", [section("LEC0101", 1, 9), section("LEC0201", 2, 9, full), section("LEC0301", 3, 9)]),
    course("ECE311H1", [section("LEC0101", 1, 9)]),
    course("ECE302H1", [section("LEC0101", 2, 11, full)]),
    course("ECE361H1", [section("LEC0101", 2, 12, { enrolmentInd: "E" })]),
  ], { selected, planned: [{ courseCode: "ECE335H1", sectionCode: "F" }] });
  expect(result.picks.map((entry) => entry.sections.map(({ name }) => name))).toEqual([["LEC0301"]]);
  expect(result.skipped).toMatchObject({ conflict: ["ECE311H1"], seats: ["ECE302H1"], restricted: ["ECE361H1"] });
});

it("does not treat a clash as unavoidable because the non-overlapping tutorial filled up", () => {
  const elective = course("JRE300H1", [
    section("LEC0101", 1, 9),
    section("TUT0101", 1, 9),
    section("TUT0201", 1, 11, { currentEnrolment: 100 }),
  ]);
  const result = pick(["AEMINBUS"], [elective]);
  expect(result.picks).toHaveLength(0);
  expect(result.skipped.seats).toContain("JRE300H1");
});

it("checks requisites and exclusions against the whole plan, by term", () => {
  const courses = [
    course("ECE345H1", [section("LEC0101", 1, 9)], { sectionCode: "S", prereq: "ECE244H1" }),
    course("ECE361H1", [section("LEC0101", 2, 9)], { sectionCode: "S", excl: "CSC458H1" }),
    course("ECE244H1", [section("LEC0101", 3, 9)]),
  ];
  const options = { term: "winter" as const };
  expect(pick(["AECPEBASC"], courses, options).skipped.missing).toEqual(["ECE345H1"]);
  expect(codes(pick(["AECPEBASC"], courses, { ...options, planned: [{ courseCode: "ECE244H1", sectionCode: "F" }] }))).toContain("ECE345H1");
  // The same course at the same time comes too late.
  expect(codes(pick(["AECPEBASC"], courses, { ...options, planned: [{ courseCode: "ECE244H1", sectionCode: "S" }] }))).not.toContain("ECE345H1");
  expect(pick(["AECPEBASC"], courses, { ...options, completed: ["CSC458H1"] }).skipped.excluded).toEqual(["ECE361H1"]);
});

it("leaves approvals, other departments' economics and Faculty-only options to the student", () => {
  const at = (day: 1 | 2 | 3 | 4 | 5) => [section("LEC0101", day, 9)];
  const economics = [course("CHE374H1", at(1)), course("ECE472H1", at(2)), course("CHE488H1", at(3), { name: "Supervised Project" })];
  // Engineering Science before Year 3 doesn't settle the economics course.
  const undecided = pick(["AEESCBASE", "AECERBUS"], economics);
  expect(codes(undecided)).toEqual([]);
  expect(undecided.skipped).toMatchObject({ economics: ["CHE374H1", "ECE472H1"], approval: ["CHE488H1"] });
  expect(codes(pick(["AECPEBASC", "AECERBUS"], economics))).toEqual(["ECE472H1"]);
  expect(pick(["AEMINMUSP"], [course("MUS200H1", at(4))])).toMatchObject({ picks: [], skipped: { unofficial: ["MUS200H1"] } });
});

it("keeps room for pinned courses that have no sections yet", () => {
  const waiting = course("ECE335H1", [section("LEC0101", 1, 9)]);
  const result = pick(["AECPEBASC"], [waiting, course("ECE316H1", [section("LEC0101", 1, 9), section("LEC0201", 2, 9)])], {
    planned: [{ courseCode: "ECE335H1", sectionCode: "F" }],
  });
  expect(result.picks.map((entry) => entry.sections[0]!.name)).toEqual(["LEC0201"]);
  expect(result.notes.join()).toContain("leave room");
});

it("swaps one suggestion while keeping the others", () => {
  const courses = ["HIS100H1", "HIS101H1", "HIS102H1"].map((code, i) => course(code, [section("LEC0101", (i + 1) as 1 | 2 | 3, 9)], { tags: HSS }));
  const first = pick(["AECHEBASC"], courses, { count: 2 });
  const [out, stays] = first.picks;
  const next = pick(["AECHEBASC"], courses, { count: 2, kept: [stays!], excluded: new Set([out!.course.code]) });
  expect(next.picks[0]).toBe(stays);
  expect(next.picks).toHaveLength(2);
  expect(codes(next)).not.toContain(out!.course.code);
});

it("reserves JRE420 for the degree and the minor requiring it, leaving the third claim open", () => {
  const courses = [course("JRE420H1", [section("LEC0101", 1, 9)], { tags: ["CS"] })];
  for (const ids of [["AECPEBASC", "AEMINADVM", "AEMINBUS"], ["AEMINBUS", "AEMINADVM", "AECPEBASC"]]) {
    const result = pick(ids, courses, { completed: ["JRE420H1"] });
    expect(result.open.some((row) => row.requirement.includes("business management"))).toBe(true);
    expect(result.open.some((row) => row.requirement.includes("Required course JRE420H1"))).toBe(false);
    expect(result.notes.join()).toMatch(/JRE420H1.*two programs/);
  }
});

it("counts only half a credit of Mechanical core courses toward Advanced Manufacturing", () => {
  const result = pick(["AEMECBASC", "AEMINADVM"], [], { completed: ["MIE221H1", "MIE243H1", "MIE342H1"] });
  expect(result.open.find((row) => row.requirement.includes("other electives"))?.courses).toBe(3);
  expect(result.open.some((row) => row.requirement.includes("foundational"))).toBe(false);
  expect(result.notes.join()).toContain("0.5");
});

it.each(["AECPEBASC", "AEELEBASC"])("fills just one CS slot per term for %s, including pins", (id) => {
  const courses = ["HIS100H1", "HIS101H1"].map((code, i) => course(code, [section("LEC0101", 1, 9 + i)], { tags: HSS }));
  expect(pick([id], courses).picks).toHaveLength(1);
  const courseCode = courses[0]!.code;
  expect(pick([id], courses, { planned: [{ courseCode, sectionCode: "F" }] }).picks).toHaveLength(0);
  expect(pick([id], courses, { year: 4, planned: [{ courseCode, sectionCode: "S" }] }).picks).toHaveLength(1);
});

it("includes Mechanical's Year 2 winter CS in its four electives", () => {
  const courses = ["HIS100H1", "HIS101H1"].map((code, i) => course(code, [section("LEC0101", 1, 9 + i)], { tags: HSS, sectionCode: "S" }));
  const ids = ["AEMECBASC"];
  const term = "winter" as const;
  expect(pick(ids, courses, { year: 2 }).suggested).toBe(0);
  const result = pick(ids, courses, { year: 2, term });
  expect(result.suggested).toBe(1);
  expect(result.picks).toHaveLength(1);
  const code = result.picks[0]!.course.code;
  expect(pick(ids, courses, { year: 2, term, planned: [{ courseCode: code, sectionCode: "S" }] }).picks).toHaveLength(0);
  const later = pick(ids, courses, { year: 3, term, completed: [code], count: 0 });
  expect(later.open.find((row) => row.requirement === "Complementary Studies")?.courses).toBe(3);
});

it("keeps two of the four CS slots available for HSS", () => {
  const courses = ["AAA100H1", "AAA101H1", "AAA102H1"].map((code, i) =>
    course(code, [section("LEC0101", 1, 9 + i)], { tags: ["CS"] }));
  for (const id of ["AECHEBASC", "AEMECBASC"]) {
    expect(pick([id], courses).picks).toHaveLength(2);
  }
});

it.each(["AECIVBASC", "AELMEBASC"])("accepts HSS when the evaluator moves older CS matches between %s slots", (id) => {
  const courses = [
    course("JRE300H1", [section("LEC0101", 1, 9)], { tags: ["CS"] }),
    course("JRE410H1", [section("LEC0101", 1, 10)], { tags: ["CS"] }),
    course("POL101H1", [section("LEC0101", 1, 11)], { tags: HSS, sectionCode: "S" }),
  ];
  const result = pick([id, "AEMINBUS"], courses, {
    year: 4, term: "winter", completed: ["CME259H1", "JRE300H1", "JRE410H1"],
  });
  expect(result.picks).toMatchObject([{ programId: id, course: { code: "POL101H1" } }]);
});

it("keeps Mineral's last CS slot available after CME259 and a second HSS course", () => {
  const courses = ["CME259H1", "POL101H1", "JRE300H1", "MGEA06H3"].map((code, i) =>
    course(code, [section("LEC0101", 1, 9 + i)], { tags: i < 2 ? HSS : ["CS"], sectionCode: "S" }));
  const ids = ["AELMEBASC"];
  const completed = courses.map(c => c.code);
  const options = { year: 4, term: "winter" as const };
  expect(codes(pick(ids, courses, { ...options, completed: completed.slice(0, 3) }))).toEqual(["MGEA06H3"]);
  expect(pick(ids, courses, { ...options, completed }).notes.join()).not.toContain("HSS");
});

it("reserves two of Industrial's three CS slots for HSS and flags a shortfall", () => {
  const courses = [
    course("JRE300H1", [section("LEC0101", 1, 9)], { tags: ["CS"] }),
    course("MGEA02H3", [section("LEC0101", 1, 10)], { tags: ["CS"] }),
    course("POL101H1", [section("LEC0101", 1, 11)], { tags: HSS }),
  ];
  const ids = ["AEINDBASC"];
  const options = { year: 4, completed: ["JRE300H1"] };
  expect(pick(ids, courses.slice(0, 2), options).picks).toHaveLength(0);
  expect(codes(pick(ids, courses, options))).toEqual(["POL101H1"]);
  expect(pick(ids, courses, { year: 4, completed: courses.map(c => c.code) }).notes.join()).toContain("HSS");
});

it("does not silently re-add an offering removed from the plan or hide the other term", () => {
  const courses = [course("JRE300H1", [section("LEC0101", 1, 9)])];
  expect(pick(["AEMINBUS"], courses, { excluded: new Set(["JRE300H1:F"]) }).picks).toHaveLength(0);
  expect(pick(["AEMINBUS"], courses, { excluded: new Set(["JRE300H1:S"]) }).picks).toHaveLength(1);
});

it("waits for the right year, and doesn't fill a term that is already full", () => {
  const courses = [course("HIS100H1", [section("LEC0101", 1, 9)], { tags: HSS })];
  expect(pick(["AECPEBASC"], courses, { year: 1, count: null })).toMatchObject({ picks: [], suggested: 0 });
  const planned = ["ECE231H1", "ECE241H1", "ECE212H1", "ECE244H1", "MAT290H1"].map((courseCode) => ({ courseCode, sectionCode: "F" as const }));
  expect(pick(["AECPEBASC"], courses, { planned, count: null })).toMatchObject({ picks: [], suggested: 0 });
});

it("knows which minors a program can't take or combine", () => {
  const conflict = (minor: string, ...others: string[]) => minorConflict(program(minor), others.map(program) as DegreeProgram[]);
  expect(conflict("AEMINBUS", "AEESCBASEF")).toContain("Not open to");
  expect(conflict("AECERBUS", "AEESCBASEF")).toBeNull();
  expect(conflict("AECERBUS", "AEMINBUS")).toContain("combined");
  expect(conflict("AEMINBME")).toBe("Closed to new students");
  expect(conflict("AEMINBUS", "AECIVBASC")).toBeNull();
});

it("lists a minor's Faculty-only options as unconfirmed", () => {
  const list = electiveList(program("AEMINMUSP"));
  const [option] = listElectives({
    courses: [course("MUS200H1", [section("LEC0101", 1, 9)])], term: "fall", faculty: "APSC", lists: [list], pinned: new Set(),
    fits: createScheduleFitFinder([]), exists: createScheduleFitFinder([]),
  });
  expect(option).toMatchObject({ listed: true, blocked: null });
  expect(option!.lists[0]!.unofficial!.has("MUS200H1")).toBe(true);
});
