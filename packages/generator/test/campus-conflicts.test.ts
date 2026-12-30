import type { MeetingTime } from "@better-ttb/shared";
import { expect, it } from "vitest";
import { detectConflicts, generate, meetingsConflict, meetingsMayConflict, possibleConflicts } from "../src";
import { course, meeting, ms, section } from "./fixtures";

const slot = meeting(1, ms(14), ms(16), { deliverySession: "20269" });

function lab(start: string | null): MeetingTime {
  return {
    ...slot, repetitionTime: "SECOND_AND_FOURTH_WEEK",
    alternateWeeks: { campus: "UTSC", start, weeks: null },
  };
}

it("BIOA01H3 and CHMA10H3 can alternate despite sharing the Monday code", () => {
  const odd = lab("2026-09-14");
  const even = lab("2026-09-21");
  expect(meetingsConflict(odd, even)).toBe(false);
  expect(meetingsConflict(odd, lab("2026-09-14"))).toBe(true);
  expect(meetingsConflict(even, slot)).toBe(true);
});

it("enforces the longest gap in either lab week", () => {
  const bio = { ...lab("2026-09-14"), start: { day: 1 as const, millisofday: ms(11) } };
  const inputs = [
    course("PSYA01H3", "F", [section("LEC01", "LEC", [meeting(1, ms(9), ms(10))])]),
    course("BIOA01H3", "F", [section("PRA0003", "PRA", [bio])]),
    course("CHMA10H3", "F", [section("PRA0012", "PRA", [lab("2026-09-21")])]),
  ].map(course => ({ course }));
  const plan = (maxGapMinutes: number) => generate(inputs, {
    rules: [{ id: "gap", kind: "max-gap", mode: "hard", weight: 1, maxGapMinutes }],
  });
  expect(plan(60).candidates).toHaveLength(0);
  expect(plan(240).candidates).toHaveLength(1);
});

it("flags uncertain biweekly overlaps on candidates without excluding them", () => {
  const first = course("BIOC37H3", "F", [section("PRA0001", "PRA", [lab(null)])]);
  const other = course("BIOA01H3", "F", [section("PRA0001", "PRA", [lab("2026-09-14")])]);
  expect(detectConflicts([...first.sections, ...other.sections])).toEqual([]);
  expect(generate([{ course: first }, { course: other }], { rules: [] }).candidates)
    .toMatchObject([{ possibleConflicts: ["BIOC37H3 PRA0001 and BIOA01H3 PRA0001"] }]);
  expect(meetingsConflict(lab(null), slot)).toBe(true);
});

it("uses only the time shared by opposite phases in the same session and cycle", () => {
  const first = lab("2026-09-14");
  const second = { ...lab("2026-09-21"), start: { day: 1 as const, millisofday: ms(15) } };
  const check = (partner: MeetingTime, third = lab(null)) => {
    const entries = [first, partner, third].map((time, i) => ({
      courseCode: ["BIOA01H3", "CHMA10H3", "BIOC37H3"][i]!,
      section: section("PRA0001", "PRA", [time]),
    }));
    return {
      certain: detectConflicts(entries.map((entry) => entry.section)),
      possible: possibleConflicts(entries),
    };
  };
  expect(check(second)).toMatchObject({
    certain: [{ startMillis: ms(15), endMillis: ms(16) }, { startMillis: ms(15), endMillis: ms(16) }],
    possible: [],
  });
  const oneWarning = { certain: [], possible: ["BIOA01H3 PRA0001 and BIOC37H3 PRA0001"] };
  expect(check(second, { ...lab(null), end: { day: 1, millisofday: ms(15) } })).toEqual(oneWarning);
  expect(check({ ...second, sessionCode: "20271" })).toEqual(oneWarning);
  expect(check({ ...second, alternateWeeks: { ...second.alternateWeeks!, campus: "UTM" } }).certain).toEqual([]);
  expect(check(second, { ...slot, reservedTest: true }).possible).toHaveLength(2);
});

it("MGT223H5 test holds neither clash with a tutorial nor count toward campus days", () => {
  const hold = { ...slot, reservedTest: true };
  const lecture = section("LEC0101", "LEC", [hold]);
  const tutorial = section("TUT0101", "TUT", [slot]);
  expect(detectConflicts([lecture, tutorial])).toEqual([]);
  const input = { course: course("MGT223H5", "F", [lecture]) };
  const alone = generate([input], { rules: [] }).candidates[0]!;
  expect(alone.extras.daysOnCampus.fall).toEqual([]);
  const other = { course: course("CSC108H5", "F", [tutorial]) };
  expect(generate([input, other], { rules: [] }).candidates[0]?.possibleConflicts)
    .toEqual(["MGT223H5 LEC0101 and CSC108H5 TUT0101"]);
});

it("checks BIOA02H3 against CHM135H1 week lists and AER372H1 calendar dates", () => {
  const monday = { ...slot, sessionCode: "20271" };
  const dated = (start: string) => ({ ...lab(start), sessionCode: "20271" });
  const chemistry = {
    ...monday, alternateWeeks: { start: "2027-01-11", weeks: ["2027-01-11", "2027-01-25"] },
  };
  const engineering = { ...monday, repetitionTime: "SECOND_AND_FOURTH_WEEK" as const };
  expect(meetingsConflict(chemistry, dated("2027-01-25"))).toBe(true);
  expect(meetingsConflict(dated("2027-01-18"), engineering)).toBe(true);
  expect(meetingsConflict(engineering, dated("2027-02-01"))).toBe(true);
  expect(meetingsMayConflict(engineering, dated("2027-01-25"))).toBe(true);
  expect(meetingsMayConflict(chemistry, dated("2027-01-18"))).toBe(true);
  // Monday is the second weekday occurrence in the week of Sept 21, not Sept 14.
  const fall = { ...engineering, sessionCode: "20269" };
  expect(meetingsConflict(fall, lab("2026-09-21"))).toBe(true);
  expect(meetingsMayConflict(fall, lab("2026-09-14"))).toBe(true);
});

it("PHY136H5 blocks even an undated lab only in the part covered every week", () => {
  const rotation = (method: string, start: number) => section(method + "0101", method, [{
    ...slot, start: { day: 1, millisofday: ms(start) },
    alternateWeeks: { campus: "UTM", start: null, weeks: null, rotation: { offering: "PHY136H5F", method } },
  }]);
  const physics = course("PHY136H5", "F", [rotation("PRA", 14), rotation("TUT", 15)]);
  const other = section("PRA0001", "PRA", [lab(null)]);
  expect(detectConflicts([...physics.sections, other])).toMatchObject([
    { startMillis: ms(15), endMillis: ms(16) }, { startMillis: ms(15), endMillis: ms(16) },
  ]);
  expect(detectConflicts([physics.sections[0]!, other])).toHaveLength(0);
  const hold = course("MGT223H5", "F", [section("LEC0101", "LEC", [{ ...slot, reservedTest: true }])]);
  expect(generate([{ course: physics }, { course: hold }], { rules: [] }).candidates[0]?.possibleConflicts)
    .toHaveLength(2);
});

it("BIO202H5 checks the walk to CSC309H5 in both the practical and tutorial weeks", () => {
  const activity = (method: string, buildingCode: string, hour: number) =>
    section(method + "0110", method, [{
      ...meeting(3, ms(hour), ms(17), { buildingCode }),
      alternateWeeks: { campus: "UTM", start: null, weeks: null, rotation: { offering: "BIO202H5S", method } },
    }]);
  const bio = course("BIO202H5", "S", [activity("PRA", "UTM-DV", 14), activity("TUT", "UTM-IB", 15)]);
  const csc = course("CSC309H5", "S", [
    section("PRA0104", "PRA", [meeting(3, ms(17), ms(18), { buildingCode: "UTM-DH" })]),
  ]);
  const plan = (maxWalkMinutes: number) => generate([{ course: bio }, { course: csc }], {
    rules: [{ id: "walk", kind: "max-walk", mode: "hard", weight: 1, maxWalkMinutes }],
    walkSeconds: { "UTM-DV|UTM-DH": 499, "UTM-IB|UTM-DH": 258 },
  });
  expect(plan(5).stats.feasible).toBe(0);
  const result = plan(9).candidates[0]!;
  expect(result.extras.tightTransfers.map((walk) => walk.walkMin).sort()).toEqual([4.3, 8.3]);
  expect(result.extras.walkMinutesByTerm.winter).toBe(8.3);
});

it("rechecks earlier cross-course and internal overlaps when a later lab completes a cycle", () => {
  const a = { course: course("A", "F", [section("PRA1", "PRA", [lab("2026-09-14")])]) };
  const b = { course: course("B", "F", [
    section("TUT1", "TUT", [lab(null)]),
    section("PRA2", "PRA", [lab("2026-09-21")]),
  ]) };
  for (const inputs of [[a, b], [b, a]]) {
    const strict = generate(inputs, { rules: [] });
    expect(strict.candidates).toEqual([]);
    expect(strict.stats).toMatchObject({ exhaustive: true, feasible: 0, pruned: 1 });
    const fallback = generate(inputs, { rules: [], allowConflicts: true }).candidates[0]!;
    expect(fallback.possibleConflicts).toBeUndefined();
    expect(fallback.conflicts).toHaveLength(2);
    expect(fallback.conflicts).toContainEqual(expect.objectContaining({ first: "B TUT1", second: "B PRA2" }));
  }
});

it("uses saved phases to resolve full-year warnings without comparing saved sections to one another", () => {
  const saved = {
    inputIndex: -1, courseCode: "A", sectionCode: "F", teachMethod: "PRA",
    section: section("PRA1", "PRA", [lab("2026-09-14")]),
  } as const;
  const config = { rules: [], term: "winter" as const, fixedSections: [saved] };
  const undated = { course: course("B", "Y", [section("TUT1", "TUT", [lab(null)])]) };
  const opposite = { course: course("C", "Y", [section("PRA2", "PRA", [lab("2026-09-21")])]) };
  expect(generate([undated], config).candidates[0]?.possibleConflicts).toEqual(["B TUT1 and A PRA1"]);
  expect(generate([undated, opposite], config).candidates).toEqual([]);
  const [candidate] = generate([undated, opposite], { ...config, allowConflicts: true }).candidates;
  expect(candidate?.possibleConflicts).toBeUndefined();
  expect(candidate?.conflicts).toMatchObject([
    { first: "B TUT1", second: "C PRA2", term: "fall" },
    { first: "B TUT1", second: "A PRA1", term: "fall" },
  ]);
});
