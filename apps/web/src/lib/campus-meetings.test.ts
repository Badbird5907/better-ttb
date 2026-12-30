import { generate, meetingsConflict } from "@better-ttb/generator";
import { type Course, type DayNumber, type MeetingTime, type Section } from "@better-ttb/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { CourseDetailBody } from "@/components/course/course-detail-sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { BUILDING_INDEX } from "./buildings";
import { buildDayItinerary } from "./itinerary";
import { buildIcsCalendar } from "./ics";
import { createScheduleFitFilter, createScheduleFitFinder } from "./schedule-fit";
import { buildAlternativeDraftBlocks, linkageImpact } from "./section-alternatives";
import { getSectionAvailability } from "./section-status";
import {
  buildTermBlocks, courseKey, meetingRecurrenceLabel, planSelectedFromTimetableSections,
  sectionConflictsWithPlan, type SelectedTimetableSection,
} from "./timetable";

const base = csc108Course.sections[0]!;
const note = (content: string) => ({ type: "COURSE", name: "Note", content });

function slot(day: DayNumber, start: number, end: number, buildingCode = "DV"): MeetingTime {
  return {
    ...base.meetingTimes[0]!,
    start: { day, millisofday: start * 3_600_000 },
    end: { day, millisofday: end * 3_600_000 },
    building: { buildingCode, buildingName: null, buildingRoomNumber: "", buildingRoomSuffix: "", buildingUrl: "" },
  };
}

function section(name: string, time: MeetingTime, ...links: string[]): Section {
  return {
    ...base, name, sectionNumber: name.slice(3), teachMethod: name.slice(0, 3), meetingTimes: [time],
    linkedMeetingSections: links.map((link) => ({
      teachMethod: link.slice(0, 3), sectionNumber: link.slice(3), type: null,
    })),
  };
}

vi.mock("@/lib/idb", () => ({
  getCatalogCache: async () => null,
  putCatalogCache: async () => {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  useCatalogStore.setState(useCatalogStore.getInitialState());
});

async function load(course: Course) {
  const sessions = ["20269"];
  const scrapedAt = "2026-07-10T12:00:00.000Z";
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(String(url).includes("/api/catalog/updates")
      ? { sessions, courses: [], nextCursor: { updatedAt: scrapedAt, id: "" }, hasMore: false }
      : { sessions, scrapedAt, total: 1, courses: [course] }),
  );
  await useCatalogStore.getState().loadCatalog(sessions);
  return useCatalogStore.getState().catalog!.courses[0]!;
}

function prepare(code: string, sections: Section[], text = "") {
  return load({
    ...csc108Course, code, sections, notes: [note(text)],
    faculty: { code: code.endsWith("5") ? "ERIN" : "SCAR", name: "" },
  });
}

function select(course: Course): SelectedTimetableSection[] {
  return course.sections.map((s) => ({
    key: course.code + s.name, courseKey: course.code, course, section: s, teachMethod: s.teachMethod,
    pinned: { courseCode: course.code, sectionCode: course.sectionCode, chosen: {} },
  }));
}

function calendar(course: Course) {
  return buildIcsCalendar({ calendarName: "Term", selectedSections: select(course) }).replaceAll("\r\n ", "");
}

function details(course: Course, existing: SelectedTimetableSection[] = [], chosen = {}) {
  return renderToStaticMarkup(createElement(TooltipProvider, {
    children: createElement(CourseDetailBody, {
      course: { ...course, cmCourseInfo: null }, chosen, planSelectedSections: planSelectedFromTimetableSections(existing),
      onChoose: () => {}, onClearChoice: () => {},
    }),
  }));
}

const alternation = "TUT and PRA sections are delivered at the same time on alternating weeks.";
const lecture = section("LEC0101", slot(1, 10, 11));
const tut = section("TUT0101", slot(1, 15, 16, "MN"), "LEC0101");
const pra = section("PRA0101", slot(1, 14, 17), "TUT0101");

it("checks the whole rotation before offering an overlapping lecture", async () => {
  const monday = section("LEC0101", slot(1, 14, 16));
  const tuesday = section("LEC0102", slot(2, 14, 16));
  const course = await prepare("PHY136H5", [
    monday, tuesday, section("PRA0101", slot(1, 14, 16)), section("TUT0101", slot(1, 14, 16)),
  ], "Lectures meet every other week. Practicals and Tutorials take place in alternating weeks.");
  const fits = [...createScheduleFitFinder([])(course)];
  expect(fits).toHaveLength(1);
  expect(fits[0]!.map(s => s.name)).toContain(tuesday.name);
  expect(generate([{ course }], { rules: [] }).stats.feasible).toBe(1);
  expect(generate([{ course, locked: { LEC: monday.name } }], { rules: [] }).stats.feasible).toBe(0);
  const locked = planSelectedFromTimetableSections([select(course)[0]!]);
  expect(createScheduleFitFilter(locked)(course)).toBe(false);

  const onlyMonday = { ...course, sections: course.sections.filter(s => s.name !== tuesday.name) };
  expect(createScheduleFitFilter([])(onlyMonday)).toBe(true);
  expect(generate([{ course: onlyMonday }], { rules: [] }).unavoidableOverlaps).toEqual([course.code]);
});

it("PHY136H5 schedules the official trio without choosing which week starts", async () => {
  const course = await prepare("PHY136H5", [lecture, tut, pra], alternation);
  const locked = { LEC: "LEC0101", TUT: "TUT0101", PRA: "PRA0101" };
  const result = generate([{ course, locked }], { rules: [] });
  expect(result.stats.feasible).toBe(1);
  expect(result.unavoidableOverlaps).toBeUndefined();
  expect(createScheduleFitFilter([])(course)).toBe(true);
  const grid = buildTermBlocks(select(course), "fall");
  expect(grid.blocks.every((block) => !block.conflict)).toBe(true);
  expect(grid.possibleConflicts).toEqual([]);
  expect(buildDayItinerary(select(course), BUILDING_INDEX, "fall", 1).transfers)
    .toMatchObject([{ from: { sectionName: "LEC0101" }, to: { sectionName: "TUT0101" } }]);
  expect(grid.blocks[1]?.room).toContain("Biweekly (weeks unknown)");
  expect(calendar(course).match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(details(course)).toContain("Omitted from calendar export");
  expect(buildTermBlocks(select(await prepare("PHY136H5", [lecture, tut, pra])), "fall").blocks[1]?.conflict)
    .toBe(true);
});

it("PHY136H5 allows a practical after a lecture and switches just the tutorial", async () => {
  const course = await prepare("PHY136H5", [
    lecture, tut, pra,
    section("TUT0102", slot(1, 15, 16), "LEC0101"),
    section("PRA0102", slot(1, 14, 17), "TUT0102"),
  ], alternation);
  expect(getSectionAvailability(pra, [lecture]).disabled).toBe(false);
  expect(linkageImpact(course, course.code, { LEC: lecture.name, TUT: tut.name, PRA: pra.name },
    "PRA", course.sections[4]!, [])).toEqual({
    clears: ["TUT"], autoPicks: [{ teachMethod: "TUT", sectionName: "TUT0102" }], conflict: null,
  });
});

it("BIO202H5 enforces explicit pairs over the broad links on PRA0123", async () => {
  const course = await prepare("BIO202H5", [
    lecture, section("TUT0101", slot(2, 15, 16), "LEC0101", "PRA0123"),
    section("PRA0101", slot(2, 14, 17), "TUT0101"),
    section("PRA0123", slot(2, 9, 12), "TUT0101", "LEC0101"),
  ], alternation + "<br>Student enrol in TUT0101 must enrol in <b>PRA0101</b>");
  expect(generate([{ course }], { rules: [] }).candidates[0]?.selections.map((s) => s.sectionName))
    .toEqual(["LEC0101", "TUT0101", "PRA0101"]);
  expect(generate([{ course, locked: { PRA: "PRA0123" } }], { rules: [] }).stats.feasible).toBe(0);
  expect(getSectionAvailability(course.sections[3]!, [course.sections[1]!]).disabled).toBe(true);
});

it("CHMB23H3 recommends both named pairs and allows crossed and unmentioned sections", async () => {
  const course = await prepare("CHMB23H3", [
    lecture, section("PRA0001", slot(2, 13, 16)), section("PRA0002", slot(2, 13, 16)),
    section("PRA0005", slot(3, 13, 16)), section("TUT0001", slot(2, 18, 20)),
    section("TUT0002", slot(4, 19, 21)),
  ], "Practicals and Tutorials take place in alternating weeks. Students should enroll in either PRA0001 &amp; TUT0001 or PRA0002 &amp; TUT0002.");
  const unlocked = generate([{ course }], { rules: [] });
  expect(unlocked.stats.feasible).toBe(6);
  // PRA0001 and PRA0002 share times. Prefer the recommended pair when deduplicating.
  expect(unlocked.candidates.every((c) => !c.pairingAdvice)).toBe(true);
  for (const PRA of ["PRA0001", "PRA0002", "PRA0005"]) {
    for (const TUT of ["TUT0001", "TUT0002"]) {
      const result = generate([{ course, locked: { PRA, TUT } }], { rules: [] });
      expect(result.stats.feasible).toBe(1);
      const advice = result.candidates[0]!.pairingAdvice;
      if (PRA === "PRA0005" || PRA.slice(3) === TUT.slice(3)) expect(advice).toBeUndefined();
      else expect(advice?.[0]).toContain(`CHMB23H3 recommends pairing ${PRA} with TUT${PRA.slice(3)}`);
    }
  }
  expect((await load({ ...course, notes: [] })).sections.some((s) => s.recommendedPartner)).toBe(false);
});

const hold = slot(4, 19, 21, "ZZ");
const testNote = note("Thursday 19:00 to 21:00 is reserved for Tests/Quizzes for ALL sections on select dates.");
const withTest = { ...lecture, meetingTimes: [...lecture.meetingTimes, hold], notes: [testNote] };

it("CSC108H5 and MAT223H5 share a test hold without weekly events or campus days", async () => {
  const course = await prepare("CSC108H5", [withTest]);
  const other = await prepare("MAT223H5", [{ ...withTest, meetingTimes: [slot(2, 10, 11), hold] }]);
  const result = generate([{ course }, { course: other }], { rules: [] });
  expect(result.candidates[0]?.extras.daysOnCampus.fall).toEqual([1, 2]);
  expect(result.candidates[0]?.possibleConflicts).toBeUndefined();
  expect(buildTermBlocks([...select(course), ...select(other)], "fall").blocks).toHaveLength(2);
  expect(calendar(course)).not.toContain("T190000");
  expect(calendar(course)).toContain("Omitted reserved test times");
  expect(details(course)).toContain(testNote.content);
  expect(details(course)).toContain("Omitted from the weekly grid");
  expect(await load(course)).toEqual(course);
});

it("MGT223H5's own tutorial can occupy the test window, another course gets a warning", async () => {
  const tutorial = section("TUT0101", slot(4, 19, 20));
  const course = await prepare("MGT223H5", [withTest, tutorial]);
  expect(buildTermBlocks(select(course), "fall")).toMatchObject({
    blocks: [{ conflict: false }, { conflict: false }], possibleConflicts: [],
  });
  const other = await prepare("MAT223H5", [tutorial]);
  const grid = buildTermBlocks([select(course)[0]!, ...select(other)], "fall");
  expect(grid.possibleConflicts).toEqual(["MGT223H5 LEC0101 and MAT223H5 TUT0101"]);
  expect(grid.blocks.some((block) => block.conflict)).toBe(false);
});

it("matches an ALL sections hold by the full time, including unannotated UTM lectures", async () => {
  // MGT120H5 has two lectures missing the note.
  const other = section("LEC0102", hold);
  const course = await prepare("MGT120H5", [withTest, { ...other, meetingTimes: [hold, slot(4, 16, 18, "ZZ")] }]);
  expect(buildTermBlocks([select(course)[1]!], "fall").blocks)
    .toMatchObject([{ startMillis: 16 * 3_600_000, room: "TBA" }]);
});

const coded: MeetingTime = { ...slot(1, 9, 12, "SW"), repetitionTime: "SECOND_AND_FOURTH_WEEK" };

it("omits limited BIO357H5 practicals while keeping the lecture with the same note weekly", async () => {
  const dates = note("This course has 4 X 3 hour PRA meetings occurring during the Winter 2027 term. The specific PRA meeting dates will be posted in the course outline.");
  const winter = { ...slot(3, 9, 12), sessionCode: "20271" };
  const course = await load({
    ...csc108Course, code: "BIO357H5", sectionCode: "S", faculty: { code: "ERIN", name: "" },
    sections: [
      { ...section("LEC0101", winter), notes: [dates] },
      { ...section("PRA0101", winter), notes: [note("<li>Labs will take place in weeks 8, 9, 10 &amp; 11.</li>")] },
      { ...section("PRA0102", winter), notes: [dates] },
      { ...section("PRA0103", winter), notes: [dates] },
    ],
  });
  const ics = calendar(course);
  expect(ics.match(/^SUMMARY:.*/gm)).toEqual(["SUMMARY:BIO357H5 LEC0101"]);
  expect(ics).toContain("RRULE:FREQ=WEEKLY");
  for (const section of course.sections.slice(1)) {
    expect(ics).toContain(`BIO357H5 ${section.name} (winter)`);
    expect(meetingRecurrenceLabel(section.meetingTimes[0]!)).not.toBe("Weekly");
  }
  expect(details(course).match(/Omitted from calendar export/g)).toHaveLength(3);
  expect(await load(course)).toEqual(course);
  const updated = await load({ ...course, sections: course.sections.map(s => ({ ...s, notes: [] })) });
  expect(calendar(updated).match(/^SUMMARY:/gm)).toHaveLength(4);
});

it.each(["September 14", "November 9"])("explains a single confirmed UTM meeting starting %s", async start => {
  const course = await prepare("CHM110H5", [section("PRA0101", slot(1, 9, 12))],
    "Practicals meet every other week starting the week of " + start + ".");
  const ics = calendar(course);
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain("Only the first biweekly meeting");
  expect(ics).not.toContain("RRULE:FREQ=WEEKLY");
  expect(ics).not.toContain("reading week");
  expect(details(course)).toContain("Only the first meeting is exported");
});

it("reports an omission when the sole known Monday falls before classes begin", async () => {
  const course = await prepare("CHMB41H3", [section("PRA0003", coded)],
    "Scheduled odd-numbered labs begin week of September 7th.");
  expect(calendar(course)).not.toContain("BEGIN:VEVENT");
  expect(calendar(course)).toContain("Omitted because biweekly dates");
  expect(details(course)).toContain("Omitted from calendar export");
});

it("BIOA01H3 dates odd and even labs from the note, regardless of their identical codes", async () => {
  const course = await prepare("BIOA01H3", [section("PRA0001", coded), section("PRA0002", coded)],
    "Scheduled odd-numbered labs begin week of September 14th. Scheduled even-numbered labs begin week of September 21st.");
  const [odd, even] = course.sections.map((s) => s.meetingTimes[0]!);
  expect(meetingsConflict(odd!, even!)).toBe(false);
  expect(meetingRecurrenceLabel(odd!)).toMatch(/week of Sept? 14/);
  expect(calendar(course)).toContain("20260914T090000");
  expect(calendar(course)).toContain("20260921T090000");
  expect(calendar(course)).toContain("Only the first biweekly meeting");
  expect(calendar(course)).not.toContain("RRULE:FREQ=WEEKLY");
  expect(details(course)).toContain("Check the syllabus for later dates.");
});

it("leaves undated UTSC labs and stale ANTA01H3 group dates unknown", async () => {
  const first = await prepare("ANTA01H3", [section("TUT0001", coded)],
    "Tutorials for this course are offered every other week. Week of September 13th: TUT0001 - 0008");
  const other = await prepare("BIOC37H3", [section("PRA0001", coded)], "Students attend practicals every other week.");
  expect(calendar(first)).not.toContain("BEGIN:VEVENT");
  expect(calendar(other)).not.toContain("BEGIN:VEVENT");
  expect(details(first)).toContain("Biweekly (weeks unknown)");
  expect(details(first, select(other))).toContain("May overlap with BIOC37H3 PRA0001");
  expect(buildTermBlocks([...select(first), ...select(other)], "fall")).toMatchObject({
    blocks: [{ conflict: false }, { conflict: false }],
    possibleConflicts: ["ANTA01H3 TUT0001 and BIOC37H3 PRA0001"],
  });
});

it("EESA01H3 and only the named COPB50H3 groups start in the same teaching week", async () => {
  const first = await prepare("EESA01H3", [section("PRA0001", coded)],
    "Practical sessions start the second week of classes and will run every other week.");
  const other = await prepare("COPB50H3", [section("PRA0002", coded), section("PRA0007", coded), section("LEC01", slot(2, 10, 11))],
    "The Co-op course will begin the first week of classes. All PRA0001-0006 sessions start in 2nd week of classes and meet every other week.");
  const fits = createScheduleFitFilter(planSelectedFromTimetableSections(select(first)));
  expect(fits({ ...other, sections: [other.sections[0]!, other.sections[2]!] })).toBe(false);
  expect(fits(other)).toBe(true);
  expect(generate([{ course: first }, { course: other }], { rules: [] }).stats.feasible).toBe(1);
  expect(buildTermBlocks([...select(first), select(other)[0]!], "fall").blocks.every((b) => b.conflict)).toBe(true);
  expect(buildTermBlocks([...select(first), select(other)[1]!], "fall").possibleConflicts).toHaveLength(1);
  expect(calendar(first)).not.toContain("BEGIN:VEVENT");
  expect(details(first)).toContain("Biweekly from teaching week 2");
  expect(details(first)).toContain("Dates could not be confirmed");
});

it("rejects a third lab when BIOA01H3 and CHMA10H3 already fill both phases in any order", async () => {
  const lab = { ...slot(4, 9, 12), repetitionTime: "FIRST_AND_THIRD_WEEK" as const };
  const bio = await prepare("BIOA01H3", [lecture, section("PRA0051", lab)],
    "Scheduled odd-numbered labs begin week of September 14th.");
  const chem = await prepare("CHMA10H3", [section("LEC01", slot(3, 12, 13)), section("PRA0056", lab)],
    "The even-numbered practical groups have their first lab the week of Sept 21st.");
  const earth = await prepare("EESA01H3", [section("LEC01", slot(1, 11, 12)),
    section("PRA0001", { ...slot(4, 9, 11), repetitionTime: lab.repetitionTime })],
    "Practical sessions start the second week of classes and will run every other week.");
  for (const [a, b, c] of [
    [bio, chem, earth], [chem, bio, earth], [bio, earth, chem],
    [earth, bio, chem], [chem, earth, bio], [earth, chem, bio],
  ] as const) {
    const pair = [...select(a), ...select(b)];
    expect(generate([{ course: a }, { course: b }], { rules: [] }).stats.feasible).toBe(1);
    expect(buildTermBlocks(pair, "fall").possibleConflicts).toHaveLength(a === earth || b === earth ? 1 : 0);
    expect(generate([a, b, c].map((course) => ({ course })), { rules: [] }).stats.feasible).toBe(0);
    expect(createScheduleFitFilter(planSelectedFromTimetableSections(pair))(c)).toBe(false);
    const grid = buildTermBlocks([...pair, ...select(c)], "fall");
    expect(grid.blocks.filter((block) => block.conflict).map((block) => block.teachMethod))
      .toEqual(["PRA", "PRA", "PRA"]);
    expect(grid.possibleConflicts).toEqual([]);
  }
});

it.each([
  ["EESB04H3", "F", "TUT", "Tutorials start the week of September 14th for all sections", "20260916"],
  ["PHYA10H3", "S", "PRA", "Practical sessions start the second week of classes and will run every week.", "20270120"],
  ["CTLA01H3", "F", "PRA", "Practicums start in Week 2.", "20260916"],
  ["HISA01H3", "S", "TUT", "Tutorials will start week 3", "20270127"],
  ["ENGA01H3", "F", "TUT", "This course includes a weekly tutorial component beginning in the second week of the term.", "20260916"],
] as const)("%s starts just the stated weekly activity on its own weekday", async (
  code, sectionCode, method, text, expected,
) => {
  const time = { ...slot(3, 9, 11), sessionCode: sectionCode === "F" ? "20269" : "20271" };
  const course = await load({
    ...csc108Course, code, sectionCode, faculty: { code: "SCAR", name: "" },
    sections: [section(method + "0001", time), section("LEC01", time)], notes: [note(text)],
  });
  const output = calendar(course);
  expect(output.match(/DTSTART;TZID=America\/Toronto:\d+/g)?.map((s) => s.slice(-8)))
    .toEqual([expected, sectionCode === "F" ? "20260909" : "20270113"]);
  expect(output.match(/RRULE:FREQ=WEEKLY;UNTIL/g)).toHaveLength(2);
  expect(await load(course)).toEqual(course);
  expect((await load({ ...course, notes: [] })).sections[0]!.meetingTimes[0]!.weeklyStart).toBeUndefined();
});

it("does not guess a weekly start without term dates or use a group date for another group", async () => {
  const course = await prepare("EESB04H3", [
    section("TUT0001", { ...slot(3, 9, 11), sessionCode: "20279" }),
  ], "Tutorials start in week 2");
  expect(calendar(course)).not.toContain("BEGIN:VEVENT");
  expect(calendar(course)).toContain("unconfirmed start dates");
  const grouped = await prepare("CHMB41H3", [section("TUT0001", slot(3, 9, 11))],
    "Even labs and tutorials will start the week of Sept 14th.");
  expect(calendar(grouped)).toContain("20260909T090000");
});

it.each([
  ["F", "20269", 2, "Sept 7th", "Sept 14th", "20260908", "20260915"],
  ["S", "20271", 4, "Jan 11th", "Jan 18th", "20270114", "20270121"],
] as const)("CHMB41H3 %s starts weekly tutorials with their own lab group", async (
  sectionCode, sessionCode, day, odd, even, first, second,
) => {
  const time = { ...slot(day, 10, 11), sessionCode };
  const course = await load({
    ...csc108Course, code: "CHMB41H3", sectionCode, faculty: { code: "SCAR", name: "" },
    sections: [section("TUT0001", time), section("TUT0002", time), section("LEC0002", time)],
    notes: [note(`Odd Labs and tutorials will start the week of ${odd} and and even labs and tutorials will start the week of ${even}. The course includes weekly tutorials and a four-hour laboratory every other week.`)],
  });
  const output = calendar(course);
  expect(output.match(/DTSTART;TZID=America\/Toronto:\d+/g)?.map((s) => s.slice(-8)))
    .toEqual([first, second, first]);
  expect(output.match(/RRULE:FREQ=WEEKLY;UNTIL/g)).toHaveLength(3);
  expect(await load(course)).toEqual(course);
});

it("CHM110H5 and PHY136H5 occupy the shared part of their rotations every week", async () => {
  const chemistry = await prepare("CHM110H5", [
    section("LEC0101", slot(2, 9, 10)), section("PRA0108", slot(1, 15, 17)),
    section("TUT0108", slot(1, 15, 17)),
  ], alternation);
  const physics = await prepare("PHY136H5", [lecture, tut, pra], alternation);
  for (const [a, b] of [[chemistry, physics], [physics, chemistry]] as const) {
    expect(createScheduleFitFilter(planSelectedFromTimetableSections(select(a)))(b)).toBe(false);
    expect(generate([{ course: a }, { course: b }], { rules: [] }).stats.feasible).toBe(0);
  }
  const grid = buildTermBlocks([...select(chemistry), ...select(physics)], "fall");
  expect(grid.blocks.filter((block) => block.conflict)).toHaveLength(4);
  expect(grid.possibleConflicts).toEqual([]);

  // Just one rotating course suffices, but only over the intersection.
  const lab = await prepare("BIOC37H3", [section("LEC01", slot(3, 9, 10)),
    section("PRA0001", { ...slot(1, 15, 16), repetitionTime: coded.repetitionTime })]);
  const fits = createScheduleFitFilter(planSelectedFromTimetableSections(select(lab)));
  expect(fits(physics)).toBe(false);
  const earlier = await prepare("BIOC37H3", [section("PRA0001", {
    ...slot(1, 14, 15), repetitionTime: coded.repetitionTime,
  })]);
  expect(createScheduleFitFilter(planSelectedFromTimetableSections(select(earlier)))(physics)).toBe(true);
  expect(buildTermBlocks([...select(earlier), ...select(physics)], "fall").possibleConflicts).toHaveLength(1);
});

it("shows the BIO202H5 and BME331H1 clash from either side and drops cleared partners on a switch", async () => {
  const wed = { ...slot(3, 9, 12), sessionCode: "20271" };
  const bio = await load({
    ...csc108Course, code: "BIO202H5", sectionCode: "S", faculty: { code: "ERIN", name: "" },
    sections: [section("PRA0106", wed), section("TUT0106", { ...slot(3, 9, 11), sessionCode: "20271" })],
    notes: [note(alternation + " Student enrol in TUT0106 must enrol in PRA0106")],
  });
  const bme: Course = {
    ...csc108Course, code: "BME331H1", sectionCode: "S",
    sections: [section("PRA0101", { ...wed, repetitionTime: "SECOND_AND_FOURTH_WEEK" })],
  };
  const rows = [...select(bio), ...select(bme)].map((entry) => ({ ...entry, courseKey: courseKey(entry.course) }));
  const plan = planSelectedFromTimetableSections(rows);
  const html = details(bio, rows, { PRA: "PRA0106", TUT: "TUT0106" });
  expect(html.match(/Conflicts with BME331H1 PRA0101/g)).toHaveLength(2);
  expect(details(bme, rows, { PRA: "PRA0101" })).toContain("Conflicts with BIO202H5 PRA0106");
  const switched = { ...bio.sections[0]!, name: "PRA0107", sectionNumber: "0107" };
  expect(sectionConflictsWithPlan(switched, "S", courseKey(bio), plan)).toBeNull();
  expect(sectionConflictsWithPlan(switched, "S", courseKey(bio), plan, "possible")?.courseCode).toBe(bme.code);
});

it("previews the clash only for the BIO202H5 option that also moves its tutorial into BME331H1", async () => {
  const wed = { ...slot(3, 9, 12), sessionCode: "20271" };
  const tue = { ...slot(2, 9, 12), sessionCode: "20271" };
  const bio = await load({
    ...csc108Course, code: "BIO202H5", sectionCode: "S", faculty: { code: "ERIN", name: "" },
    sections: [
      section("PRA0101", tue), section("TUT0101", tue),
      section("PRA0106", wed), section("TUT0106", { ...wed, end: { day: 3, millisofday: 11 * 3_600_000 } }),
      section("PRA0107", wed), section("TUT0107", tue),
    ],
    notes: [note(alternation + ["0101", "0106", "0107"].map(id =>
      ` Student enrol in TUT${id} must enrol in PRA${id}.`).join(""))],
  });
  const bme: Course = {
    ...csc108Course, code: "BME331H1", sectionCode: "S",
    sections: [section("PRA0101", { ...wed, repetitionTime: "SECOND_AND_FOURTH_WEEK" })],
  };
  const chosen = { PRA: "PRA0101", TUT: "TUT0101" };
  const rows = [...select(bio).slice(0, 2), ...select(bme)].map(entry => ({ ...entry, courseKey: courseKey(entry.course) }));
  const plan = planSelectedFromTimetableSections(rows);
  const draft = buildAlternativeDraftBlocks(bio, courseKey(bio), "PRA", chosen, "winter", plan);
  expect(draft).toMatchObject([{ draftOptions: ["PRA0106", "PRA0107"], conflict: true }]);
  const impact = (index: number) => linkageImpact(bio, courseKey(bio), chosen, "PRA", bio.sections[index]!, plan);
  expect(impact(2).conflict?.courseCode).toBe("BME331H1");
  expect(impact(4).conflict).toBeNull();
});

it("ENV100Y5 keeps a reserved in-person midterm separate from online delivery", async () => {
  const course = await prepare("ENV100Y5", [{
    ...section("LEC9999", slot(6, 10, 12, "ZZ")),
    notes: [note("In-person midterm and final exam. Saturday 10:00 to 12:00 is reserved for Tests/Quizzes for ALL sections.")],
    deliveryModes: [{ mode: "ASYNC", session: "20269" }],
  }]);
  expect(details(course)).toContain("In person · Room TBA");
  const hybrid = await prepare("PHL245H5", [{
    ...withTest, meetingTimes: [slot(3, 10, 11, ""), hold],
    deliveryModes: [{ mode: "SYNC", session: "20269" }],
  }]);
  expect(details(hybrid)).toContain(">Room TBA<");
  expect(details(hybrid).match(/>Online</g)).toHaveLength(1);
});

it("CHM396H5 separates each room suffix from the building code in section details", async () => {
  const room = (suffix: string) => {
    const time = slot(5, 13, 17);
    time.building.buildingRoomSuffix = suffix;
    return time;
  };
  const course = await prepare("CHM396H5", [{
    ...pra, meetingTimes: [room("B"), room("C")],
  }]);
  expect(details(course)).toContain("UTM-DV B / UTM-DV C");
});
