import { generate } from "@better-ttb/generator";
import {
  FALL_2026,
  WINTER_2027,
  YEAR,
  type Course,
  type MeetingTime,
  type Section,
  type SectionCode,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { createScheduleFitFilter, createScheduleFitFinder } from "./schedule-fit";
import { courseKey, type PlanSelectedSection } from "./timetable";

function meeting(
  hour: number,
  sessionCode = FALL_2026,
  repetitionTime: MeetingTime["repetitionTime"] = "ONCE_A_WEEK",
): MeetingTime {
  return {
    ...csc108Course.sections[0]!.meetingTimes[0]!,
    start: { day: 1, millisofday: hour * 3_600_000 },
    end: { day: 1, millisofday: (hour + 1) * 3_600_000 },
    sessionCode,
    repetitionTime,
  };
}

function section(name: string, ...meetingTimes: MeetingTime[]): Section {
  return {
    ...csc108Course.sections[0]!,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    meetingTimes,
    linkedMeetingSections: [],
  };
}

function course(...sections: Section[]): Course {
  return { ...csc108Course, sections };
}

function selected(
  section: Section,
  sectionCode: SectionCode = "F",
  code = "MAT135H1",
): PlanSelectedSection {
  return {
    courseKey: courseKey({ code, sectionCode }),
    courseCode: code,
    sectionCode,
    teachMethod: section.teachMethod,
    section,
  };
}

describe("createScheduleFitFilter", () => {
  const lecture = section("LEC0101", meeting(10));
  const tutorial = section("TUT0101", meeting(11));
  const practical = section("PRA0101", meeting(12));
  const fits = createScheduleFitFilter([]);

  it("lists only complete, mutually linked options around locked sections", () => {
    const other = section("LEC0201", meeting(9));
    const linked = {
      ...tutorial,
      linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: "0201", type: null }],
    };
    const blocked = section("PRA0201", meeting(14));
    const clash = section("PRA0301", meeting(9));
    const later = section("PRA0401", meeting(15));
    const offering = course(lecture, other, linked, practical, blocked, clash, later);
    const find = createScheduleFitFinder([selected(section("LEC0101", meeting(14)))]);
    expect([...find(offering)].map((option) => option.map((s) => s.name).sort())).toEqual([
      ["LEC0201", "PRA0101", "TUT0101"],
      ["LEC0201", "PRA0401", "TUT0101"],
    ]);
    const locked = createScheduleFitFinder([selected(lecture, "F", offering.code)]);
    expect([...locked(offering)]).toEqual([]);
  });

  it("requires every method and considers all meetings against the fixed plan", () => {
    const filter = createScheduleFitFilter([selected(section("LEC0101", meeting(14)))]);
    const blocked = section("PRA0201", meeting(12), meeting(14));
    expect(filter(course(lecture, tutorial, blocked))).toBe(false);
    expect(filter(course(lecture, tutorial, blocked, practical))).toBe(true);
    expect(filter(course(lecture, tutorial, section("SEM0101", meeting(14))))).toBe(false);
  });

  it("backtracks when individually free sections clash with each other", () => {
    const other = section("LEC0201", meeting(9));
    const clash = section("PRA0201", meeting(10));
    expect(fits(course(lecture, other, tutorial, clash))).toBe(true);
    // The lecture that avoids the clash is closed, so nothing is left to choose.
    const closed = { ...other, openLimitInd: "C" };
    expect(fits(course(lecture, closed, tutorial, clash))).toBe(false);
    expect(fits(course(lecture, closed, tutorial, clash, practical))).toBe(true);
  });

  it("lists a course whose official sections always overlap, like the generator does", () => {
    // MIE410H1 F: the only practical and the only tutorial are both Monday 13:00, weeks 2 and 4.
    const monday = meeting(13, FALL_2026, "SECOND_AND_FOURTH_WEEK");
    const mie410 = course(lecture, section("PRA0101", monday), section("TUT0101", monday));
    expect(generate([{ course: mie410 }], { rules: [] }).candidates).toHaveLength(1);
    expect([...createScheduleFitFinder([])(mie410)]).toHaveLength(1);

    // ESC301H1 Y: every tutorial shares a winter hour with the lecture.
    const wednesday = meeting(17, WINTER_2027);
    const esc301: Course = {
      ...course(
        section("LEC0101", meeting(17), wednesday),
        section("TUT0101", meeting(10), wednesday),
        section("TUT0102", meeting(12), wednesday),
      ),
      sectionCode: "Y",
    };
    expect([...createScheduleFitFinder([])(esc301)]).toHaveLength(2);

    // Another course in that hour still rules it out.
    const busy = selected(section("LEC0101", wednesday), "S");
    expect(createScheduleFitFilter([busy])(esc301)).toBe(false);
  });

  it("allows no more overlap than the course needs", () => {
    // As at CHM110H5 F, each tutorial meets at the same time as its own practical. Only
    // the first pair also leaves the lecture free.
    const pair = (number: string, hour: number) =>
      [section(`TUT${number}`, meeting(hour)), section(`PRA${number}`, meeting(hour))].map(
        (entry, index): Section => ({
          ...entry,
          linkedMeetingSections: [
            { teachMethod: index ? "TUT" : "PRA", sectionNumber: number, type: null },
          ],
        }),
      );
    const find = createScheduleFitFinder([]);
    expect(
      [...find(course(lecture, ...pair("0101", 11), ...pair("0102", 10)))].map((option) =>
        option.map(({ name }) => name).sort(),
      ),
    ).toEqual([["LEC0101", "PRA0101", "TUT0101"]]);

    // The only practical always takes the second lecture hour. TUT0101 would take the first.
    const long = section("LEC0101", meeting(10), meeting(11));
    const offering = course(
      long,
      section("TUT0101", meeting(10)),
      section("TUT0201", meeting(13)),
      section("PRA0101", meeting(11)),
    );
    const options = [...find(offering)];
    expect(options.map((option) => option.map(({ name }) => name).sort())).toEqual([
      ["LEC0101", "PRA0101", "TUT0201"],
    ]);
    expect(generate([{ course: offering }], { rules: [] }).candidates).toHaveLength(options.length);
  });

  it("can abandon an initially free lecture when no tutorial and practical pair works", () => {
    const other = section("LEC0201", meeting(9));
    const otherTutorial = section("TUT0201", meeting(10));
    const practicalA = section("PRA0101", meeting(11));
    const practicalB = section("PRA0201", meeting(10));
    expect(fits(course(lecture, other, tutorial, otherTutorial, practicalA, practicalB))).toBe(true);
  });

  it("checks linkage in both directions and allows a link to a third method", () => {
    const linked = {
      ...tutorial,
      linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: "0201", type: null }],
    };
    const other = section("LEC0201", meeting(9));
    expect(fits(course(lecture, linked))).toBe(false);
    expect(fits(course(lecture, other, linked))).toBe(true);
    const filter = createScheduleFitFilter([selected(other)]);
    expect(filter(course(lecture, other, linked))).toBe(false);
    expect(fits(course({ ...lecture, linkedMeetingSections: null }, linked))).toBe(false);
    const linkedPractical = {
      ...practical,
      linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: "0101", type: null }],
    };
    expect(fits(course(tutorial, linkedPractical, lecture))).toBe(true);
  });

  it("keeps selected methods fixed by course and term without self-conflicts", () => {
    const other = section("LEC0201", meeting(9));
    const filter = createScheduleFitFilter([selected(lecture, "F", csc108Course.code)]);
    expect(filter(course({ ...lecture }, other, tutorial))).toBe(true);
    expect(filter(course(lecture, other, section("TUT0201", meeting(10))))).toBe(false);
    expect(filter(course(other))).toBe(false);
    const winter = section("LEC0201", meeting(10, WINTER_2027));
    expect(filter({ ...course(winter), sectionCode: "S" })).toBe(true);
    const locked = createScheduleFitFilter([selected(tutorial, "F", csc108Course.code)]);
    expect(locked(course(lecture))).toBe(false);
  });

  it("keeps a single full-year choice across both terms and respects session codes", () => {
    const filter = createScheduleFitFilter([
      selected(lecture),
      selected(section("LEC0101", meeting(11, WINTER_2027)), "S"),
    ]);
    const fallClash = section("LEC0201", meeting(10), meeting(12, WINTER_2027));
    const winterClash = section("LEC0301", meeting(12), meeting(11, WINTER_2027));
    const free = section("LEC0401", meeting(11), meeting(10, WINTER_2027));
    expect(filter({ ...course(fallClash, winterClash), sectionCode: "Y" })).toBe(false);
    expect(filter({ ...course(free), sectionCode: "Y" })).toBe(true);
    const bothTerms = section("LEC0101", meeting(11, YEAR));
    expect(filter({ ...course(bothTerms), sectionCode: "Y" })).toBe(false);
    const year = createScheduleFitFilter([selected(free, "Y")]);
    expect(year(course(lecture))).toBe(true);
    expect(year(course(section("LEC0101", meeting(11))))).toBe(false);
  });

  it("allows opposite weeks and adjacent hours, but blocks weekly overlaps", () => {
    const odd = meeting(10, FALL_2026, "FIRST_AND_THIRD_WEEK");
    const even = meeting(10, FALL_2026, "SECOND_AND_FOURTH_WEEK");
    const filter = createScheduleFitFilter([selected(section("LEC0101", odd))]);
    expect(filter(course(lecture))).toBe(false);
    expect(filter(course(section("LEC0101", even), tutorial))).toBe(true);
    expect(fits(course(section("LEC0101", even), section("TUT0101", odd)))).toBe(true);
  });

  it("rejects cancelled or unavailable activities, independent of seat counts", () => {
    expect(fits(course())).toBe(false);
    expect(fits({ ...course(lecture), cancelInd: "Y" })).toBe(false);
    expect(fits(course(lecture, { ...tutorial, cancelInd: "Y" }))).toBe(false);
    expect(fits(course(lecture, { ...tutorial, openLimitInd: "C" }))).toBe(false);
    expect(fits(course({ ...lecture, currentEnrolment: lecture.maxEnrolment }))).toBe(true);
  });

  it("keeps only matching closed locks and never keeps cancellations", () => {
    const closed = { ...lecture, openLimitInd: "C" };
    const locked = createScheduleFitFilter([selected(lecture, "F", csc108Course.code)]);
    expect(fits(course(closed, tutorial))).toBe(false);
    expect(locked(course(closed, tutorial))).toBe(true);
    expect(locked(course(closed, { ...tutorial, openLimitInd: "C" }))).toBe(false);
    expect(locked(course({ ...closed, cancelInd: "Y" }, tutorial))).toBe(false);
    expect(locked({ ...course(closed, tutorial), cancelInd: "Y" })).toBe(false);
  });

  it("checks each declared term of a full-year activity independently", () => {
    const winter = section("LEC0101", meeting(10, WINTER_2027));
    winter.deliveryModes = [{ session: WINTER_2027, mode: "INPER" }];
    const offering: Course = { ...course(winter, tutorial), sectionCode: "Y" };
    // A winter-only lecture and a fall-only tutorial are both fully timed.
    expect(fits(offering)).toBe(true);
    for (const mode of ["SYNC", "INPER", "HYBR"] as const) {
      winter.deliveryModes = [{ session: FALL_2026, mode }, { session: WINTER_2027, mode: "INPER" }];
      expect(fits(offering)).toBe(false);
    }
    winter.deliveryModes = [{ session: YEAR, mode: "INPER" }];
    expect(fits(offering)).toBe(false);
    winter.deliveryModes = [
      { session: FALL_2026, mode: "ASYNC" },
      { session: WINTER_2027, mode: "INPER" },
    ];
    expect(fits(offering)).toBe(true);
  });

  it("requires known times or explicitly asynchronous delivery", () => {
    const unknown = section("TUT0201");
    expect(fits(course(lecture, unknown))).toBe(false);
    // The feed sometimes flags TBA despite supplying valid meeting times.
    expect(fits(course(lecture, { ...tutorial, tbaInd: "Y" }))).toBe(true);
    expect(fits(course(lecture, { ...unknown, tbaInd: "Y" }))).toBe(false);
    expect(fits(course(lecture, { ...unknown, deliveryModes: [] }))).toBe(false);
    const invalid = { ...meeting(11), end: meeting(11).start };
    expect(fits(course(lecture, section("TUT0201", invalid)))).toBe(false);
    const asyncSection: Section = {
      ...unknown,
      deliveryModes: [{ session: FALL_2026, mode: "ASYNC" }],
    };
    expect(fits(course(lecture, asyncSection))).toBe(true);
    expect(fits(course(lecture, {
      ...unknown,
      deliveryModes: [{ session: WINTER_2027, mode: "ASYNC" }],
    }))).toBe(false);
    expect(fits(course(lecture, { ...asyncSection, tbaInd: "Y" }))).toBe(true);
    expect(fits(course(lecture, {
      ...asyncSection,
      deliveryModes: [...asyncSection.deliveryModes, { session: WINTER_2027, mode: "SYNC" }],
    }))).toBe(false);
  });
});
