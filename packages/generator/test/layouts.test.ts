import { describe, expect, it } from "vitest";
import type { DayNumber } from "@better-ttb/shared";
import { generate, type CandidateTimetable, type RuleConfig } from "../src";
import { course, meeting, ms, section } from "./fixtures";

const names = (candidate: CandidateTimetable) => candidate.selections.map(s => s.sectionName);
const variants = (candidate: CandidateTimetable) => [candidate, ...candidate.variants ?? []];
const hour = (day: DayNumber, start: number, buildingCode = "BA") =>
  meeting(day, ms(start), ms(start + 1), { buildingCode });

describe("visible weeks", () => {
  it("groups the five-course MAT244/CSC209/CSC165/PDC221/MAT246 week before cutting off results", () => {
    const inputs = [
      course("MAT244H1", "F", [
        section("LEC0101", "LEC", [meeting(1, ms(11), ms(13)), hour(3, 12)]),
        section("TUT0101", "TUT", [hour(3, 9)]),
      ]),
      course("CSC209H1", "F", [
        section("LEC0101", "LEC", [hour(2, 15), hour(4, 15)]),
        ...Array.from({ length: 10 }, (_, i) =>
          section(`TUT010${i}`, "TUT", [hour(5, 10, i % 2 ? "BA" : "SF")], {
            instructors: [{ lastName: "Instructor " + i }],
            deliveryModes: [i % 2 ? "INPER" : "HYBR"],
          })),
        section("TUT0201", "TUT", [hour(4, 11)]),
      ]),
      course("CSC165H1", "F", [
        section("LEC0101", "LEC", [meeting(1, ms(15), ms(17)), meeting(3, ms(15), ms(17))]),
      ]),
      course("PDC221H1", "F", [section("LEC0101", "LEC", [hour(1, 17)])]),
      course("MAT246H1", "F", [
        section("LEC0101", "LEC", [meeting(1, ms(18), ms(20)), hour(2, 17)]),
        section("TUT0101", "TUT", [hour(3, 18)]),
      ]),
    ].map(course => ({ course }));
    const result = generate(inputs, { rules: [], term: "fall", maxResults: 2 });
    expect(result.candidates).toHaveLength(2);
    expect(result.stats.feasible).toBe(11);
    const [first, second] = result.candidates;
    expect(first?.variantCount).toBe(10);
    expect(new Set(variants(first!).map(c => names(c)[3])).size).toBe(10);
    expect(names(second!)[3]).toBe("TUT0201");
    expect(second?.extras.daysOnCampus.fall).toHaveLength(4);
  });

  it("evaluates both terms but groups by the displayed term and preserves offering identity", () => {
    const winter = (start: number) => meeting(1, ms(start), ms(start + 1), { deliverySession: "20261" });
    const input = { course: course("MAT100Y1", "Y", [
      section("LEC0101", "LEC", [hour(3, 10), winter(9)]),
      section("LEC0201", "LEC", [winter(12), hour(3, 10)]),
    ]) };
    const fall = generate([input], { rules: [], term: "fall" });
    expect(fall.candidates).toHaveLength(1);
    expect(fall.candidates[0]?.variantCount).toBe(2);
    expect(generate([input], { rules: [], term: "winter" }).candidates).toHaveLength(2);
    expect(generate([input], { rules: [] }).candidates).toHaveLength(2);
    const other = { course: course("MAT100Y1", "S", [section("LEC0101", "LEC", [winter(9)])]) };
    const filtered = generate([input, other], { rules: [], term: "fall" });
    expect(filtered.stats.feasible).toBe(1);
    expect(filtered.candidates[0]?.selections.map(s => [s.sectionCode, s.sectionName]))
      .toEqual([["Y", "LEC0201"], ["S", "LEC0101"]]);
  });

  it("does not cross linked choices, even if both activities are visually identical", () => {
    const input = { course: course("CSC207H1", "F", ["0101", "0201"].flatMap(number => [
      section("LEC" + number, "LEC", [hour(1, 9)], { linkedMeetingSections: [] }),
      section("TUT" + number, "TUT", [hour(2, 12)], {
        linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: number, type: null }],
      }),
    ])) };
    const [best] = generate([input], { rules: [], maxResults: 1 }).candidates;
    expect(variants(best!).map(names)).toEqual([["LEC0101", "TUT0101"], ["LEC0201", "TUT0201"]]);
    const blocked = generate([{ ...input, locked: { LEC: "LEC0201" }, excludedSections: ["TUT0201"] }],
      { rules: [], allowConflicts: true });
    expect(blocked.candidates).toEqual([]);
    expect(blocked.infeasible?.conflictingCourses).toEqual(["CSC207H1"]);
  });

  it("represents tied sections at the same time with the shorter walk", () => {
    const result = generate([
      { course: course("A", "F", [section("LEC1", "LEC", [hour(1, 10, "BA")])]) },
      { course: course("B", "F", [
        section("LEC1", "LEC", [hour(1, 11, "SF")]),
        section("LEC2", "LEC", [hour(1, 11, "SS")]),
      ]) },
    ], { term: "fall", rules: [], walkSeconds: { "BA|SF": 1200, "BA|SS": 180 } });
    expect(variants(result.candidates[0]!).map(c => c.extras.walkMinutesByTerm.fall)).toEqual([3, 20]);
  });

  it("scores actual rooms and professors, then applies hard rules to every alternative", () => {
    const inputs = [
      { course: course("A", "F", [section("LEC1", "LEC", [hour(1, 10, "BA")])]) },
      { course: course("B", "F", [
        section("LEC1", "LEC", [hour(1, 11, "SF")], { instructors: [{ lastName: "Hopper" }] }),
        section("LEC2", "LEC", [hour(1, 11, "SS")]),
        section("LEC3", "LEC", [hour(1, 11, "SS")], { currentEnrolment: 100 }),
        section("LEC4", "LEC", [hour(1, 11, "SS")], { instructors: [{ lastName: "Hopper" }] }),
      ]) },
    ];
    const rules: RuleConfig[] = [
      { id: "walk", kind: "max-walk", mode: "soft", weight: 1, maxWalkMinutes: 10 },
      { id: "instructor", kind: "prefer-instructor", mode: "soft", weight: 1, names: ["Lovelace"] },
      { id: "full", kind: "avoid-full-sections", mode: "hard", weight: 1 },
    ];
    const config = { rules, walkSeconds: { "BA|SF": 1200, "BA|SS": 180 } };
    const best = generate(inputs, config).candidates[0]!;
    expect(variants(best).map(c => [names(c)[1], c.score, c.extras.walkMinutesByTerm.fall]))
      .toEqual([["LEC2", 100, 3], ["LEC4", 75, 3], ["LEC1", 25, 20]]);
    for (const option of variants(best)) {
      expect(option.extras.tightTransfers[0]?.to).toBe("B " + names(option)[1]);
    }
    const strict = generate(inputs, { ...config, allowConflicts: true,
      rules: rules.map(rule => ({ ...rule, mode: "hard" })) });
    expect(strict.stats.feasible).toBe(1);
    expect(names(strict.candidates[0]!)).toEqual(["LEC1", "LEC2"]);
  });
});

describe("bounded diverse shortlist", () => {
  it("keeps the highest score and finds distinct lectures beyond a long run of tutorial moves", () => {
    const input = { course: course("A", "F", [
      section("LEC1", "LEC", [hour(1, 10)]),
      section("LEC2", "LEC", [hour(3, 9)]),
      section("LEC3", "LEC", [hour(4, 8)]),
      ...Array.from({ length: 12 }, (_, i) => section("TUT" + i, "TUT", [hour(2, 9 + i)])),
    ]) };
    const config = { maxResults: 3, rules: [
      { id: "start", kind: "earliest-start", mode: "soft", weight: 1, millisofday: ms(10) },
    ] } as const;
    const run = () => generate([input], { ...config, rules: [...config.rules] });
    const { candidates } = run();
    expect(candidates.map(c => names(c)[0])).toEqual(["LEC1", "LEC2", "LEC3"]);
    expect(candidates[0]?.score).toBe(100);
    expect(run().candidates).toEqual(candidates);
  });

  it("retains fewer days, shorter walks, shorter gaps and later starts outside the score cutoff", () => {
    const inputs = [{ course: course("A", "F", [
      ...Array.from({ length: 12 }, (_, i) => section("LEC" + i, "LEC",
        [hour(1, 9), hour(1, 13, "SF"), hour(2, 8 + i)])),
      section("LEC90", "LEC", [hour(1, 8), hour(1, 14, "SF")]),
      section("LEC91", "LEC", [hour(1, 8), hour(1, 14), hour(2, 10)]),
      section("LEC92", "LEC", [hour(1, 8), hour(1, 9, "SF"), hour(2, 10)]),
      section("LEC93", "LEC", [hour(1, 12), hour(1, 17, "SF"), hour(2, 12)]),
    ]) }];
    const result = generate(inputs, { term: "fall", maxResults: 5, walkSeconds: { "BA|SF": 300 }, rules: [] });
    expect(result.candidates.map(c => names(c)[0])).toEqual(["LEC0", "LEC90", "LEC91", "LEC92", "LEC93"]);
  });

  it("checks interchangeable sections once and bounds a billion valid whole combinations", () => {
    const inputs = [1, 2, 3].map(day => ({
      course: course("A" + day, "F", Array.from({ length: 1000 }, (_, i) =>
        section("TUT" + i, "TUT", [hour(day as DayNumber, 9, "B" + i)], { instructors: [{ lastName: String(i) }] }))),
    }));
    const result = generate(inputs, { rules: [], maxCombinations: 3 });
    expect(result.stats).toMatchObject({ enumerated: 3, feasible: 1_000_000_000, exhaustive: true });
    const best = result.candidates[0]!;
    expect(best.variantCount).toBe(1_000_000_000);
    expect(best.variants).toHaveLength(63);
    expect(new Set(variants(best).map(c => names(c).join(","))).size).toBe(64);
    expect(best.variants?.every(c => !c.variants)).toBe(true);
    for (const i of [0, 1, 2]) {
      expect(new Set(variants(best).map(c => names(c)[i])).size).toBeGreaterThan(1);
    }
  });
});

describe("explicit clash fallback", () => {
  const inputs = [
    { course: course("A", "F", [section("LEC1", "LEC", [hour(1, 9), hour(2, 9)])]) },
    { course: course("B", "F", [
      section("LEC1", "LEC", [hour(1, 9), hour(2, 9)]),
      section("LEC2", "LEC", [hour(1, 9)]),
      section("LEC3", "LEC", [meeting(1, ms(9, 45), ms(11))]),
    ]) },
  ];
  it("distinguishes no proof from no solution and ranks count then total duration before score", () => {
    const truncated = generate(inputs, { rules: [], maxCombinations: 1 });
    expect(truncated.stats.exhaustive).toBe(false);
    expect(truncated.infeasible).toBeUndefined();
    const strict = generate(inputs, { rules: [] });
    expect(strict.infeasible?.conflictingCourses).toEqual(["A", "B"]);
    const result = generate(inputs, { allowConflicts: true, rules: [
      { id: "end", kind: "latest-end", mode: "soft", weight: 1, millisofday: ms(10) },
    ] });
    expect(result.candidates.map(c => [names(c)[1], c.conflicts?.length]))
      .toEqual([["LEC3", 1], ["LEC2", 1], ["LEC1", 2]]);
    expect(result.candidates[0]?.conflicts).toEqual([{
      first: "A LEC1", second: "B LEC3", startMillis: ms(9, 45), endMillis: ms(10), day: 1,
    }]);
    expect(result.candidates[0]!.score).toBeLessThan(result.candidates[1]!.score);
  });

  it("keeps locks, exclusions and blocked times in fallback and exempts unavoidable internal clashes", () => {
    const filtered = generate([inputs[0]!, { ...inputs[1]!, excludedSections: ["LEC2"] }], {
      allowConflicts: true, rules: [{ id: "block", kind: "blocked-times", mode: "hard", weight: 1,
        windows: [{ day: 1, startMillis: ms(10), endMillis: ms(11) }] }],
    });
    expect(filtered.candidates.map(names)).toEqual([["LEC1", "LEC1"]]);
    const lecture = section("LEC1", "LEC", [hour(1, 9)]);
    const tutorial = section("TUT1", "TUT", [hour(1, 9)]);
    const only = generate([{ course: course("A", "F", [lecture, tutorial]) }], { rules: [], allowConflicts: true });
    expect(only.unavoidableOverlaps).toEqual(["A"]);
    expect(only.candidates[0]?.conflicts).toBeUndefined();
    const locked = generate([{ course: course("A", "F", [lecture, tutorial,
      section("TUT2", "TUT", [hour(3, 8)])]), locked: { TUT: "TUT1" } }], { rules: [], allowConflicts: true });
    expect(locked.candidates[0]?.conflicts).toMatchObject([{ first: "A LEC1", second: "A TUT1" }]);
  });
});

it("does not spend an unbounded search proving a course's official overlap minimum", () => {
  const offerings = ["LEC", "PRA", "TUT"].flatMap(method =>
    Array.from({ length: 100 }, (_, i) => section(method + i, method, [meeting(1, ms(9), ms(10, i))])));
  const result = generate([{ course: course("A", "F", offerings) }], { rules: [], maxCombinations: 20 });
  expect(result.stats.exhaustive).toBe(false);
  expect(result.infeasible).toBeUndefined();
});

it("lets an intervening activity repair a partial walk before checking the hard limit", () => {
  const inputs = [
    section("LEC1", "LEC", [hour(1, 9, "BA")]),
    section("LEC1", "LEC", [meeting(1, ms(10, 30), ms(11), { buildingCode: "SS" })]),
    section("LEC1", "LEC", [meeting(1, ms(10), ms(10, 30), { buildingCode: "SF" })]),
  ].map((s, i) => ({ course: course(String(i), "F", [s]) }));
  const result = generate(inputs, {
    rules: [{ id: "walk", kind: "max-walk", mode: "hard", weight: 1, maxWalkMinutes: 10 }],
    walkSeconds: { "BA|SS": 900, "BA|SF": 420, "SF|SS": 480 },
  });
  expect(result.candidates[0]?.extras.walkMinutesByTerm.fall).toBe(15);
});

it("also compresses identical official sections when proving an unavoidable overlap", () => {
  const offerings = ["LEC", "PRA", "TUT"].flatMap(method =>
    Array.from({ length: 100 }, (_, i) => section(method + i, method, [hour(1, 9)])));
  const result = generate([{ course: course("A", "F", offerings) }], { rules: [], maxCombinations: 3 });
  expect(result.stats.exhaustive).toBe(true);
  expect(result.stats.feasible).toBe(1_000_000);
  expect(result.unavoidableOverlaps).toEqual(["A"]);
});

it("retains a late winning combination when only a bounded sample of alternatives fits", () => {
  const offerings = Array.from({ length: 150 }, (_, i) =>
    section("LEC" + String(i).padStart(3, "0"), "LEC", [hour(1, 10, "B" + i)], {
      instructors: [{ lastName: i === 149 ? "Hopper" : "Lovelace" }],
    }));
  const result = generate([
    { course: course("A", "F", offerings) },
    { course: course("B", "F", [section("LEC1", "LEC", [hour(1, 9)])]) },
  ], {
    rules: [{ id: "i", kind: "prefer-instructor", weight: 1, mode: "soft", names: ["Hopper"] }],
  });
  const best = result.candidates[0]!;
  expect(best.variantCount).toBe(150);
  expect(best.variants).toHaveLength(63);
  expect(names(best)).toEqual(["LEC149", "LEC1"]);
  expect(best.score).toBe(50);
  expect(best.variants?.every(v => v.score === 0)).toBe(true);
});

it("surfaces a useful tutorial move alongside a different lecture schedule", () => {
  const input = { course: course("A", "F", [
    section("LEC1", "LEC", [hour(1, 9)]),
    section("LEC2", "LEC", [hour(2, 9)]),
    section("LEC3", "LEC", [hour(3, 9)]),
    section("TUT1", "TUT", [hour(4, 9)]),
    section("TUT2", "TUT", [hour(1, 10)]),
  ]) };
  const { candidates } = generate([input], { rules: [], maxResults: 3 });
  expect(candidates.map(names)).toEqual([["LEC1", "TUT1"], ["LEC2", "TUT1"], ["LEC1", "TUT2"]]);
});

it("keeps every valid combination of two independent pairs of identical-time options", () => {
  const input = { course: course("A", "F", [
    section("LEC1", "LEC", [hour(1, 9)]),
    section("LEC2", "LEC", [hour(1, 9)]),
    section("TUT1", "TUT", [hour(2, 9)]),
    section("TUT2", "TUT", [hour(2, 9)]),
  ]) };
  const best = generate([input], { rules: [], maxCombinations: 2 }).candidates[0]!;
  expect(variants(best).map(names)).toEqual([
    ["LEC1", "TUT1"], ["LEC1", "TUT2"], ["LEC2", "TUT1"], ["LEC2", "TUT2"],
  ]);
});

it("does not restore an incompatible alternating week as a strict variant", () => {
  const lab = (name: string, week: string) => section(name, "PRA", [{
    ...hour(1, 9), alternateWeeks: { start: week, weeks: [week] },
  }]);
  const inputs = [
    { course: course("A", "F", [lab("PRA1", "2026-09-14")]) },
    { course: course("B", "F", [lab("PRA1", "2026-09-14"), lab("PRA2", "2026-09-21")]) },
  ];
  const strict = generate(inputs, { rules: [] });
  expect(strict.stats.feasible).toBe(1);
  expect(names(strict.candidates[0]!)).toEqual(["PRA1", "PRA2"]);
  expect(strict.candidates[0]?.variants).toBeUndefined();
  const permissive = generate(inputs, { rules: [], allowConflicts: true });
  expect(permissive.candidates[0]?.conflicts).toBeUndefined();
  expect(permissive.candidates[0]?.variants?.[0]?.conflicts)
    .toMatchObject([{ first: "A PRA1", second: "B PRA1" }]);
});

describe("saved sections in the other term", () => {
  const winter = (start: number, end: number) => meeting(1, ms(start), ms(end), { deliverySession: "20261" });
  const fixed = {
    inputIndex: -1, courseCode: "W", sectionCode: "S", teachMethod: "LEC",
    section: section("LEC9", "LEC", [winter(8, 12)]),
  } as const;
  const config = { term: "fall" as const, fixedSections: [fixed], rules: [] };
  const year = course("Y", "Y", [
    section("LEC1", "LEC", [hour(3, 10), winter(10, 12)]),
    section("LEC2", "LEC", [hour(3, 10), winter(11, 12)]),
    section("LEC3", "LEC", [hour(3, 10), winter(12, 13)]),
  ]);

  it("rejects a locked clash in strict mode and labels it in fallback", () => {
    const inputs = [{ course: year, locked: { LEC: "LEC1" } }];
    const strict = generate(inputs, config);
    expect(strict.candidates).toEqual([]);
    expect(strict.infeasible?.conflictingCourses).toEqual(["Y", "W"]);
    const fallback = generate(inputs, { ...config, allowConflicts: true });
    expect(fallback.stats).toEqual({ enumerated: 1, pruned: 0, feasible: 1, exhaustive: true });
    expect(names(fallback.candidates[0]!)).toEqual(["LEC1"]);
    expect(fallback.candidates[0]?.conflicts).toEqual([{
      first: "Y LEC1", second: "W LEC9", term: "winter", day: 1, startMillis: ms(10), endMillis: ms(12),
    }]);
  });

  it("ranks unlocked clashes within a visible week without adding fixed choices to rules or statistics", () => {
    const inputs = [{ course: year }];
    const strict = generate(inputs, config);
    expect(strict.stats).toEqual({ enumerated: 3, pruned: 2, feasible: 1, exhaustive: true });
    expect(names(strict.candidates[0]!)).toEqual(["LEC3"]);
    const result = generate(inputs, {
      ...config, allowConflicts: true, fixedSections: [fixed, { ...fixed, inputIndex: -2, courseCode: "V" }],
      rules: [{ kind: "earliest-start", id: "early", mode: "hard", weight: 1, millisofday: ms(10) }],
    });
    expect(result.stats.feasible).toBe(3);
    expect(result.candidates).toHaveLength(1);
    const best = result.candidates[0]!;
    expect(best.extras.earliestStart).toBe(ms(10));
    expect(variants(best).map(c => [names(c), c.conflicts?.length ?? 0]))
      .toEqual([[["LEC3"], 0], [["LEC2"], 2], [["LEC1"], 2]]);
  });

  it("ignores fixed-to-fixed and half-course comparisons, and works from winter too", () => {
    const saved = { ...fixed, sectionCode: "F" as const, section: section("LEC9", "LEC", [hour(3, 10)]) };
    const options = { term: "winter" as const, fixedSections: [saved, { ...saved, courseCode: "B" }], rules: [] };
    const half = course("H", "S", [section("LEC1", "LEC", [hour(3, 10)])]);
    expect(generate([{ course: half }], options).stats.feasible).toBe(1);
    expect(generate([{ course: year }], options).stats.feasible).toBe(0);
    expect(generate([{ course: year }], { ...options, allowConflicts: true }).candidates[0]?.conflicts)
      .toMatchObject([{ term: "fall", second: "W LEC9" }, { term: "fall", second: "B LEC9" }]);
  });
});

it("ranks only excess clashes and their duration when an internal overlap is unavoidable", () => {
  const inputs = [
    { course: course("A", "F", [
      section("LEC1", "LEC", [meeting(1, ms(9), ms(12)), hour(2, 9)]),
      section("TUT1", "TUT", [meeting(1, ms(9), ms(12))]),
      section("PRA1", "PRA", [meeting(2, ms(9, 45), ms(11))]),
      section("PRA2", "PRA", [hour(3, 9), hour(4, 9)]),
      section("PRA3", "PRA", [meeting(3, ms(9, 30), ms(11))]),
    ]) },
    { course: course("B", "F", [section("LEC2", "LEC", [hour(3, 9), hour(4, 9)])]) },
  ];
  const result = generate(inputs, { rules: [], allowConflicts: true });
  expect(result.unavoidableOverlaps).toEqual(["A"]);
  expect(result.candidates.map(c => [names(c)[2], c.conflicts?.length]))
    .toEqual([["PRA1", 1], ["PRA3", 1], ["PRA2", 2]]);
  expect(result.candidates[0]?.conflicts).toEqual([{
    first: "A LEC1", second: "A PRA1", day: 2, startMillis: ms(9, 45), endMillis: ms(10),
  }]);
});

it("exempts the compulsory activity pair even if a longer avoidable clash comes first", () => {
  const shared = [meeting(1, ms(9), ms(9, 10)), meeting(2, ms(9), ms(9, 10))];
  const input = { course: course("A", "F", [
    section("LEC1", "LEC", [hour(3, 9)]),
    section("LEC2", "LEC", [hour(4, 9)]),
    section("TUT1", "TUT", [...shared, hour(3, 9)]),
    section("PRA1", "PRA", shared),
  ]), locked: { LEC: "LEC1" } };
  const result = generate([input], { rules: [], allowConflicts: true });
  expect(result.unavoidableOverlaps).toEqual(["A"]);
  expect(result.candidates[0]?.conflicts).toEqual([{
    first: "A LEC1", second: "A TUT1", day: 3, startMillis: ms(9), endMillis: ms(10),
  }]);
});
