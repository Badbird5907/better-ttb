import type { MeetingTime } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { generate, meetingsConflict } from "../src/index";
import { course, meeting, ms, section } from "./fixtures";

const FALL = { deliverySession: "20269" };
const WINTER = { deliverySession: "20271" };

function sectionNames(result: ReturnType<typeof generate>): string[] {
  return result.candidates
    .map((candidate) => candidate.selections.map((entry) => entry.sectionName).join("+"))
    .sort();
}

describe("courses whose official sections always overlap", () => {
  // ESC301H1 Y: LEC0101 and every tutorial share winter Wed 17:00-18:00, with
  // 209 students enrolled in the lecture and 209 across the tutorials.
  const wednesday = [
    meeting(3, ms(17), ms(18), FALL),
    meeting(3, ms(17), ms(18), WINTER),
  ];
  const esc301 = course("ESC301H1", "Y", [
    section("LEC0101", "LEC", wednesday),
    section("TUT0101", "TUT", [
      meeting(4, ms(10), ms(11), FALL),
      meeting(3, ms(17), ms(18), WINTER),
    ]),
    section("TUT0102", "TUT", wednesday),
  ]);

  it("schedules ESC301H1 and reports the overlap", () => {
    const result = generate([{ course: esc301 }], { rules: [] });

    expect(result.infeasible).toBeUndefined();
    expect(sectionNames(result)).toEqual(["LEC0101+TUT0101", "LEC0101+TUT0102"]);
    expect(result.unavoidableOverlaps).toEqual(["ESC301H1"]);
  });

  it("keeps the sections a student pinned from ACORN", () => {
    const locked = { LEC: "LEC0101", TUT: "TUT0102" };
    expect(sectionNames(generate([{ course: esc301, locked }], { rules: [] }))).toEqual([
      "LEC0101+TUT0102",
    ]);
  });

  it("no longer blocks the rest of the plan, but still avoids clashes with other courses", () => {
    const other = course("CSC108H1", "S", [
      section("LEC0101", "LEC", [meeting(3, ms(17), ms(18), WINTER)]),
      section("LEC0201", "LEC", [meeting(3, ms(12), ms(13), WINTER)]),
    ]);
    const result = generate(
      [{ course: esc301, locked: { TUT: "TUT0101" } }, { course: other }],
      { rules: [] },
    );
    expect(sectionNames(result)).toEqual(["LEC0101+TUT0101+LEC0201"]);
  });

  // MIE410H1 F: its only PRA and only TUT are both Mon 13:00-15:00, weeks 2 and 4.
  it("schedules MIE410H1, whose only practical and tutorial coincide", () => {
    const monday = meeting(1, ms(13), ms(15), {
      ...FALL,
      repetitionTime: "SECOND_AND_FOURTH_WEEK",
    });
    const mie410 = course("MIE410H1", "F", [
      section("LEC0101", "LEC", [meeting(5, ms(13), ms(15), FALL)]),
      section("PRA0101", "PRA", [monday]),
      section("TUT0101", "TUT", [monday]),
    ]);
    expect(generate([{ course: mie410 }], { rules: [] }).candidates).toHaveLength(1);
  });

  // CHM110H5 F pairs TUT0101 with PRA0101, TUT0102 with PRA0102 and so on, each
  // pair at the same time. Only one of these two pairs also meets with the lecture.
  it("allows no more overlap than the course needs", () => {
    const pair = (number: string, slot: MeetingTime) => [
      section(`TUT${number}`, "TUT", [slot], {
        linkedMeetingSections: [{ teachMethod: "PRA", sectionNumber: number, type: null }],
      }),
      section(`PRA${number}`, "PRA", [slot], {
        linkedMeetingSections: [{ teachMethod: "TUT", sectionNumber: number, type: null }],
      }),
    ];
    const chm110 = course("CHM110H5", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10), FALL)]),
      ...pair("0101", meeting(2, ms(9), ms(10), FALL)),
      ...pair("0102", meeting(1, ms(9), ms(10), FALL)),
    ]);

    expect(sectionNames(generate([{ course: chm110 }], { rules: [] }))).toEqual([
      "LEC0101+TUT0101+PRA0101",
    ]);
  });

  it("still refuses a clash that comes from the student's own locks or a closed section", () => {
    const lecture = section("LEC0101", "LEC", [meeting(1, ms(9), ms(10), FALL)]);
    const clashing = section("TUT0101", "TUT", [meeting(1, ms(9), ms(10), FALL)]);
    const clear = section("TUT0201", "TUT", [meeting(2, ms(9), ms(10), FALL)]);
    const input = course("CSC108H1", "F", [lecture, clashing, clear]);

    const locked = generate([{ course: input, locked: { TUT: "TUT0101" } }], { rules: [] });
    expect(locked.infeasible?.conflictingCourses).toEqual(["CSC108H1"]);

    const full = course("CSC108H1", "F", [lecture, clashing, { ...clear, openLimitInd: "C" }]);
    expect(generate([{ course: full }], { rules: [] }).candidates).toHaveLength(0);

    const free = generate([{ course: input }], { rules: [] });
    expect(sectionNames(free)).toEqual(["LEC0101+TUT0201"]);
    expect(free.unavoidableOverlaps).toBeUndefined();
  });
});

describe("labs that meet in alternate weeks", () => {
  // BIO130H1 S and CHM136H1 S list these weeks in their course notes.
  const oddWeeks = ["2027-01-18", "2027-02-01", "2027-02-22", "2027-03-08", "2027-03-22"];
  const evenWeeks = ["2027-01-25", "2027-02-08", "2027-03-01", "2027-03-15", "2027-03-29"];
  const lab = (startHour: number, weeks: string[] | null): MeetingTime => ({
    ...meeting(2, ms(startHour), ms(startHour + 3), WINTER),
    alternateWeeks: { start: weeks?.[0] ?? null, weeks },
  });

  it("clash only when they share a week, or when the weeks are not known", () => {
    expect(meetingsConflict(lab(13, oddWeeks), lab(14, evenWeeks))).toBe(false);
    expect(meetingsConflict(lab(13, oddWeeks), lab(14, oddWeeks))).toBe(true);
    expect(meetingsConflict(lab(13, oddWeeks), lab(14, null))).toBe(true);
    expect(meetingsConflict(lab(13, oddWeeks), meeting(2, ms(14), ms(15), WINTER))).toBe(true);
  });

  it("remain selectable alternatives at the same hour", () => {
    const labs = course("BIO130H1", "S", [
      section("PRA0301", "PRA", [lab(13, oddWeeks)]),
      section("PRA0302", "PRA", [lab(13, evenWeeks)]),
    ]);
    const result = generate([{ course: labs }], { rules: [] });
    expect(sectionNames(result)).toEqual(["PRA0301"]);
    expect(result.candidates[0]?.variants?.[0]?.selections[0]?.sectionName).toBe("PRA0302");
  });
});

// PHL245H1 S LEC0101 is hybrid. TTB codes the online Monday class as building
// "ON" and, now that it blanks every room number, no longer adds "LINE".
it("does not count the online day of PHL245H1 as a day on campus", () => {
  const monday = meeting(1, ms(15), ms(17), { ...WINTER, buildingCode: "ON" });
  const wednesday = meeting(3, ms(15), ms(16), { ...WINTER, buildingCode: "FE" });
  const phl245 = course("PHL245H1", "S", [
    section(
      "LEC0101",
      "LEC",
      [monday, wednesday].map((entry) => ({
        ...entry,
        building: { ...entry.building, buildingRoomNumber: "" },
      })),
      { deliveryModes: ["HYBR"] },
    ),
  ]);
  const [candidate] = generate([{ course: phl245 }], { rules: [] }).candidates;
  expect(candidate?.extras.daysOnCampus.winter).toEqual([3]);
});
