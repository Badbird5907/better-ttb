import { describe, expect, it } from "vitest";

import {
  DEFAULT_RULES,
  detectConflicts,
  generate,
  meetingsConflict,
  walkMinutes,
  type CourseInput,
  type RuleConfig,
} from "../src";
import { course, meeting, ms, section } from "./fixtures";

// Helper: build a LinkedMeetingSection ref from "LEC0101" → { teachMethod: "LEC", sectionNumber: "0101", type: null }
function ref(name: string) {
  const teachMethod = name.replace(/\d.*$/, "");
  const sectionNumber = name.slice(teachMethod.length);
  return { teachMethod, sectionNumber, type: null };
}

const noRules: RuleConfig[] = [];

describe("detectConflicts", () => {
  it("detects overlaps, ignores adjacent meetings, and respects alternating weeks", () => {
    const overlapping = [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(1, ms(9, 30), ms(10, 30))]),
    ];
    const adjacent = [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(1, ms(10), ms(11))]),
    ];
    const alternating = [
      section("LEC0101", "LEC", [
        meeting(1, ms(9), ms(10), { repetitionTime: "FIRST_AND_THIRD_WEEK" }),
      ]),
      section("TUT0101", "TUT", [
        meeting(1, ms(9), ms(10), { repetitionTime: "SECOND_AND_FOURTH_WEEK" }),
      ]),
    ];

    expect(detectConflicts(overlapping)).toHaveLength(1);
    expect(detectConflicts(adjacent)).toHaveLength(0);
    expect(detectConflicts(alternating)).toHaveLength(0);
  });

  it("checks individual meeting sessions within and between courses", () => {
    const fall = meeting(2, ms(10), ms(13), { deliverySession: "20269" });
    const winter = meeting(2, ms(10), ms(13), { deliverySession: "20271" });
    const tutorial = section("TUT0101", "TUT", [
      meeting(5, ms(13), ms(14), { deliverySession: "20269" }),
      winter,
    ]);
    const lecture = section("LEC0101", "LEC", [fall]);
    const year = course("MSE498Y1", "Y", [tutorial]);
    const aps = course("APS521H1", "F", [lecture]);

    expect(meetingsConflict(fall, winter)).toBe(false);
    expect(detectConflicts([tutorial, lecture])).toEqual([]);
    expect(generate([{ course: year }, { course: aps }], { rules: [] }).candidates).toHaveLength(1);
    const combined = course("YEAR101Y1", "Y", [lecture, tutorial]);
    expect(generate([{ course: combined }], { rules: [] }).candidates).toHaveLength(1);

    const clash = course("WINT101H1", "S", [section("LEC0101", "LEC", [winter])]);
    const result = generate([{ course: year }, { course: clash }], { rules: [] });
    expect(result.infeasible?.conflictingCourses).toEqual([year.code, clash.code]);
  });

  it("keeps year-wide and unknown sessions in conflict checks", () => {
    const winter = meeting(2, ms(10), ms(13), { deliverySession: "20271" });
    for (const deliverySession of ["20269-20271", "unknown"]) {
      expect(meetingsConflict(winter, meeting(2, ms(11), ms(12), { deliverySession }))).toBe(true);
    }
  });

  it("applies F/S/Y term constraints so Y conflicts with F in fall but F and S do not conflict", () => {
    const fall = course("FALL101H1", "F", [
      section("LEC0101", "LEC", [meeting(2, ms(10), ms(11))]),
    ]);
    const winter = course("WINT101H1", "S", [
      section("LEC0101", "LEC", [meeting(2, ms(10), ms(11))]),
    ]);
    const yearLong = course("YEAR101Y1", "Y", [
      section("LEC0101", "LEC", [meeting(2, ms(10), ms(11))]),
    ]);

    expect(generate([{ course: fall }, { course: winter }], { rules: noRules }).candidates).toHaveLength(
      1,
    );
    const result = generate([{ course: fall }, { course: yearLong }], { rules: noRules });

    expect(result.candidates).toHaveLength(0);
    expect(result.infeasible?.conflictingCourses).toEqual(["FALL101H1", "YEAR101Y1"]);
  });
});

describe("generate selections", () => {
  it("enumerates one section per teach method and respects locks and exclusions", () => {
    const input = course("CSC108H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("LEC0201", "LEC", [meeting(1, ms(11), ms(12))]),
      section("TUT0101", "TUT", [meeting(2, ms(9), ms(10))]),
      section("TUT0201", "TUT", [meeting(2, ms(11), ms(12))]),
    ]);

    const all = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    expect(all.candidates).toHaveLength(4);
    expect(all.candidates.every((candidate) => candidate.selections.length === 2)).toBe(true);

    const locked = generate(
      [
        {
          course: input,
          locked: { LEC: "LEC0201" },
          excludedSections: ["TUT0101"],
        },
      ],
      { rules: noRules, maxResults: 10 },
    );

    expect(locked.candidates).toHaveLength(1);
    expect(locked.candidates[0]?.selections).toEqual([
      { courseCode: "CSC108H1", sectionCode: "F", teachMethod: "LEC", sectionName: "LEC0201" },
      { courseCode: "CSC108H1", sectionCode: "F", teachMethod: "TUT", sectionName: "TUT0201" },
    ]);
  });

  it("requires a practical even when all are closed and respects an existing lock", () => {
    const lecture = section("LEC0101", "LEC", [meeting(1, ms(10), ms(11))]);
    const closed = {
      ...section("PRA0201", "PRA", [meeting(2, ms(13), ms(16))]),
      openLimitInd: "C",
    };
    const open = section("PRA0202", "PRA", [meeting(3, ms(13), ms(16))]);
    const input = course("BIO120H1", "F", [lecture, closed]);
    const locked = { PRA: closed.name };

    expect(generate([{ course: input }], { rules: [] }).candidates).toHaveLength(0);
    const retained = generate([{ course: input, locked }], { rules: [] });
    expect(retained.candidates[0]?.selections.map((s) => s.sectionName)).toEqual([
      lecture.name,
      closed.name,
    ]);
    const excluded = generate(
      [{ course: input, locked, excludedSections: [closed.name] }],
      { rules: [] },
    );
    expect(excluded.candidates).toHaveLength(0);

    const mixed = course("APS380H1", "F", [lecture, closed, open]);
    const result = generate([{ course: mixed }], { rules: [] });
    expect(result.stats.feasible).toBe(1);
    expect(result.candidates[0]?.selections[1]?.sectionName).toBe(open.name);
  });

  it("skips cancelled sections and reports infeasible locks", () => {
    const input = course("MAT135H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))], { cancelInd: "Y" }),
      section("LEC0201", "LEC", [meeting(1, ms(11), ms(12))]),
    ]);

    const result = generate([{ course: input, locked: { LEC: "LEC0101" } }], {
      rules: noRules,
    });

    expect(result.candidates).toHaveLength(0);
    expect(result.infeasible?.conflictingCourses).toEqual(["MAT135H1"]);
  });
});

describe("rule evaluation", () => {
  it("counts timed TBA meetings and only matches explicitly asynchronous delivery", () => {
    const friday = meeting(5, ms(15), ms(17), { deliverySession: "20271" });
    const timed = section("LEC0101", "LEC", [friday], { tbaInd: "Y" });
    const input = course("TRN299Y1", "Y", [timed]);
    const result = generate([{ course: input }], { rules: [] });
    expect(result.candidates[0]?.extras.earliestStartByTerm).toEqual({ fall: null, winter: ms(15) });
    expect(detectConflicts([timed, section("TUT0101", "TUT", [friday])])).toHaveLength(1);

    const choices = course("TRN299Y1", "Y", [
      timed,
      section("LEC0201", "LEC", []),
      section("LEC0301", "LEC", [], { deliveryModes: ["ASYNC"] }),
      section("LEC0401", "LEC", [], { deliveryModes: [] }),
    ]);
    const asyncOnly = generate([{ course: choices }], {
      rules: [{ id: "async", kind: "prefer-delivery", mode: "hard", weight: 1, modes: ["ASYNC"] }],
    });
    expect(asyncOnly.stats.feasible).toBe(1);
    expect(asyncOnly.candidates[0]?.selections[0]?.sectionName).toBe("LEC0301");
  });

  it("does not count a gap inside a longer class when its tutorial overlaps", () => {
    const nested = course("AAA100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(12))]),
      section("TUT0101", "TUT", [meeting(1, ms(10), ms(11))]),
    ]);
    const next = course("BBB100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(12), ms(13))]),
      section("LEC0201", "LEC", [meeting(1, ms(13), ms(14))]),
    ]);
    const result = generate([{ course: nested }, { course: next }], {
      rules: [{ id: "gap", kind: "max-gap", mode: "hard", weight: 1, maxGapMinutes: 0 }],
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.selections.at(-1)?.sectionName).toBe("LEC0101");
  });

  it("scores soft max-gap proportionally and rejects hard max-gap violations", () => {
    const first = course("AAA100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
    ]);
    const second = course("BBB100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(11, 30), ms(12, 30))]),
      section("LEC0201", "LEC", [meeting(1, ms(13), ms(14))]),
    ]);
    const softRule: RuleConfig = {
      id: "gap",
      kind: "max-gap",
      mode: "soft",
      weight: 1,
      maxGapMinutes: 60,
    };

    const soft = generate([{ course: first }, { course: second }], {
      rules: [softRule],
      maxResults: 10,
    });

    expect(soft.candidates).toHaveLength(2);
    expect(soft.candidates[0]?.score).toBeGreaterThan(soft.candidates[1]?.score ?? 0);
    expect(soft.candidates[0]?.metrics[0]?.penalty).toBeLessThan(
      soft.candidates[1]?.metrics[0]?.penalty ?? 0,
    );

    const hard = generate([{ course: first }, { course: second }], {
      rules: [{ ...softRule, mode: "hard" }],
      maxResults: 10,
    });

    expect(hard.candidates).toHaveLength(0);
  });

  it("checks walking distance, tight transfers, and impossible transfers", () => {
    const first = course("WALK100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(10), ms(11), { buildingCode: "A" })]),
    ]);
    const second = course("WALK200H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(11, 5), ms(12), { buildingCode: "B" })]),
    ]);
    const buildings = {
      A: { lat: 43.6605, lng: -79.395 },
      B: { lat: 43.6675, lng: -79.391 },
    };
    // Real walk durations: A->B is 40 min, far beyond the graced 15-min window
    // (5-min listed gap + 10-min UofT grace), so the transfer is impossible.
    const walkSeconds = { "A|B": 40 * 60, "B|A": 40 * 60 };
    const rule: RuleConfig = {
      id: "walk",
      kind: "max-walk",
      mode: "soft",
      weight: 1,
      maxWalkMinutes: 30,
    };

    expect(walkMinutes(buildings.A, buildings.A)).toBe(0);
    expect(walkMinutes(buildings.A, buildings.B)).toBeGreaterThan(5);

    const soft = generate([{ course: first }, { course: second }], {
      rules: [rule],
      buildings,
      walkSeconds,
    });

    expect(soft.candidates[0]?.metrics[0]?.detail).toContain("1 impossible transfers");
    expect(soft.candidates[0]?.extras.tightTransfers).toHaveLength(1);
    // The reported walk uses the real 40-min matrix duration, not haversine.
    expect(soft.candidates[0]?.extras.tightTransfers[0]?.walkMin).toBe(40);

    const hard = generate([{ course: first }, { course: second }], {
      rules: [{ ...rule, mode: "hard" }],
      buildings,
      walkSeconds,
    });

    expect(hard.candidates).toHaveLength(0);
  });

  it("keeps the walk from the end of a lecture around a nested tutorial, even in clash mode", () => {
    const lecture = meeting(1, ms(9), ms(12), { buildingCode: "BA" });
    const tutorial = meeting(1, ms(10), ms(11), { buildingCode: "BA" });
    const next = course("BBB100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(12), ms(13), { buildingCode: "SS" })]),
    ]);
    const walkSeconds = { "BA|SS": 20 * 60 };
    const rule: RuleConfig = { id: "walk", kind: "max-walk", mode: "hard", weight: 1, maxWalkMinutes: 10 };
    for (const alternateWeeks of [undefined, { start: "2026-09-14", weeks: ["2026-09-14"] }]) {
      const nested = course("AAA100H1", "F", [
        section("LEC0101", "LEC", [alternateWeeks ? { ...lecture, alternateWeeks } : lecture]),
        section("TUT0101", "TUT", [tutorial]),
      ]);
      const inputs = [{ course: nested }, { course: next }];
      for (const allowConflicts of [false, true]) {
        const options = { walkSeconds, allowConflicts };
        expect(generate(inputs, { ...options, rules: [] }).candidates[0]?.extras.tightTransfers)
          .toContainEqual(expect.objectContaining({ gapMin: 0, walkMin: 20 }));
        expect(generate(inputs, { ...options, rules: [rule] }).candidates).toHaveLength(0);
      }
    }
  });

  it("applies the 10-minute UofT grace to back-to-back walk feasibility", () => {
    // Two classes with a 0-minute listed gap (prev ends 11:00, next starts 11:00).
    const first = course("GRC100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(10), ms(11), { buildingCode: "A" })]),
    ]);
    const second = course("GRC200H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(11), ms(12), { buildingCode: "B" })]),
    ]);
    const buildings = {
      A: { lat: 43.6605, lng: -79.395 },
      B: { lat: 43.6675, lng: -79.391 },
    };
    const rule: RuleConfig = {
      id: "walk",
      kind: "max-walk",
      mode: "hard",
      weight: 1,
      maxWalkMinutes: 30,
    };

    // 8-min walk into a 0-min listed gap is OK because the 10-min grace makes the
    // real window 10 min.
    const okWalk = generate([{ course: first }, { course: second }], {
      rules: [rule],
      buildings,
      walkSeconds: { "A|B": 8 * 60, "B|A": 8 * 60 },
    });

    expect(okWalk.candidates).toHaveLength(1);
    expect(okWalk.candidates[0]?.extras.tightTransfers[0]?.walkMin).toBe(8);

    // 12-min walk into the same 0-min gap exceeds the 10-min graced window: tight
    // and, as a hard rule, a violation that removes the candidate.
    const tightWalk = generate([{ course: first }, { course: second }], {
      rules: [rule],
      buildings,
      walkSeconds: { "A|B": 12 * 60, "B|A": 12 * 60 },
    });

    expect(tightWalk.candidates).toHaveLength(0);
  });

  it("keeps a full-year section's fall and winter meetings apart", () => {
    const year = course("MAT137Y1", "Y", [
      section("LEC0101", "LEC", [
        meeting(1, ms(10), ms(11), { buildingCode: "A", deliverySession: "20269" }),
        meeting(1, ms(11), ms(12), { buildingCode: "B", deliverySession: "20271" }),
      ]),
    ]);

    const result = generate([{ course: year }], {
      rules: [],
      buildings: { A: { lat: 43.66, lng: -79.39 }, B: { lat: 43.67, lng: -79.4 } },
      walkSeconds: { "A|B": 6 * 60, "B|A": 6 * 60 },
    });

    expect(result.candidates[0]?.extras.walkMinutesByTerm).toEqual({ fall: 0, winter: 0 });
    expect(result.candidates[0]?.extras.earliestStartByTerm).toEqual({
      fall: ms(10),
      winter: ms(11),
    });
  });

  it("reports walking separately for each term", () => {
    const year = course("MAT137Y1", "Y", [
      section("LEC0101", "LEC", [
        meeting(1, ms(10), ms(11), { buildingCode: "A", deliverySession: "20269" }),
        meeting(1, ms(10), ms(11), { buildingCode: "A", deliverySession: "20271" }),
      ]),
    ]);
    const winter = course("CSC148H1", "S", [
      section("LEC0101", "LEC", [
        meeting(1, ms(11), ms(12), { buildingCode: "B", deliverySession: "20271" }),
      ]),
    ]);

    const result = generate([{ course: year }, { course: winter }], {
      rules: [],
      buildings: { A: { lat: 43.66, lng: -79.39 }, B: { lat: 43.67, lng: -79.4 } },
      walkSeconds: { "A|B": 6 * 60, "B|A": 6 * 60 },
    });

    expect(result.candidates[0]?.extras.walkMinutesByTerm).toEqual({ fall: 0, winter: 6 });
  });

  it("keeps ON LINE meetings in time rules but excludes them from campus and walking metrics", () => {
    const onlineMeeting = meeting(1, ms(10), ms(11), { buildingCode: "ON" });
    onlineMeeting.building.buildingRoomNumber = "LINE";
    const online = course("ONL100H1", "F", [section("LEC0101", "LEC", [onlineMeeting])]);
    const physical = course("PHY100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(11), ms(12), { buildingCode: "BA" })]),
    ]);

    const result = generate([{ course: online }, { course: physical }], {
      rules: [
        {
          id: "walk",
          kind: "max-walk",
          mode: "soft",
          weight: 1,
          maxWalkMinutes: 5,
        },
      ],
      buildings: { BA: { lat: 43.65977, lng: -79.39708 } },
      walkSeconds: { "ON|BA": 60 * 60 },
    });

    expect(result.candidates[0]?.extras.daysOnCampus.fall).toEqual([1]);
    expect(result.candidates[0]?.extras.tightTransfers).toEqual([]);
    expect(result.candidates[0]?.extras.earliestStart).toBe(ms(10));

    const blocked = generate([{ course: online }], {
      rules: [
        {
          id: "blocked-online",
          kind: "blocked-times",
          mode: "hard",
          weight: 1,
          windows: [{ day: 1, startMillis: ms(10), endMillis: ms(11) }],
        },
      ],
    });
    expect(blocked.candidates).toHaveLength(0);
  });

  it("counts a meeting with rooms in different buildings as a campus day", () => {
    const lab = meeting(1, ms(10), ms(11));
    lab.building.buildingCode = "";
    lab.building.roomOptions = ["WB", "MB"].map((buildingCode) => ({
      ...lab.building,
      buildingCode,
    }));
    const inputs = [{ course: course("AER210H1", "F", [section("PRA0101", "PRA", [lab])]) }];
    expect(generate(inputs, { rules: [] }).candidates[0]?.extras.daysOnCampus.fall).toEqual([1]);
    expect(generate(inputs, {
      rules: [{ id: "off", kind: "days-off", mode: "hard", weight: 1, days: [1] }],
    }).candidates).toHaveLength(0);
  });

  it("handles blocked windows, earliest/latest bounds, days off, and lunch breaks", () => {
    const blockedCourse = course("BLK100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(10), ms(11))]),
    ]);
    const eveningCourse = course("EVE100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(8), ms(18))]),
    ]);
    const lunchCourse = course("LUN100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(12), ms(14))]),
    ]);

    expect(
      generate([{ course: blockedCourse }], {
        rules: [
          {
            id: "blocked",
            kind: "blocked-times",
            mode: "hard",
            weight: 1,
            windows: [{ day: 1, startMillis: ms(10, 30), endMillis: ms(10, 45) }],
          },
        ],
      }).candidates,
    ).toHaveLength(0);

    expect(
      generate([{ course: eveningCourse }], {
        rules: [
          {
            id: "early",
            kind: "earliest-start",
            mode: "hard",
            weight: 1,
            millisofday: ms(9),
          },
          {
            id: "late",
            kind: "latest-end",
            mode: "hard",
            weight: 1,
            millisofday: ms(17),
          },
        ],
      }).candidates,
    ).toHaveLength(0);

    expect(
      generate([{ course: blockedCourse }], {
        rules: [
          {
            id: "specific-day-off",
            kind: "days-off",
            mode: "hard",
            weight: 1,
            days: [1],
          },
        ],
      }).candidates,
    ).toHaveLength(0);

    expect(
      generate([{ course: lunchCourse }], {
        rules: [
          {
            id: "lunch",
            kind: "lunch-break",
            mode: "hard",
            weight: 1,
            startMillis: ms(12),
            endMillis: ms(14),
            minMinutes: 30,
          },
        ],
      }).candidates,
    ).toHaveLength(0);
  });

  it("scores enrolment, delivery, instructor, compactness, and default rules", () => {
    const input = course("PREF100H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(8), ms(9))], {
        currentEnrolment: 100,
        maxEnrolment: 100,
        waitlistInd: "Y",
        deliveryModes: ["SYNC"],
        instructors: [{ firstName: "Grace", lastName: "Hopper" }],
      }),
      section("LEC0201", "LEC", [meeting(1, ms(10), ms(11))], {
        deliveryModes: ["INPER"],
        instructors: [{ firstName: "Ada", lastName: "Lovelace" }],
      }),
    ]);
    const rules: RuleConfig[] = [
      { id: "full", kind: "avoid-full-sections", mode: "soft", weight: 0.25 },
      { id: "wait", kind: "avoid-waitlist", mode: "soft", weight: 0.25 },
      {
        id: "delivery",
        kind: "prefer-delivery",
        mode: "soft",
        weight: 0.25,
        modes: ["INPER"],
      },
      {
        id: "instructor",
        kind: "prefer-instructor",
        mode: "soft",
        weight: 0.25,
        names: ["lovelace"],
      },
      { id: "compact", kind: "compactness", mode: "soft", weight: 0, preference: "compact" },
    ];

    const result = generate([{ course: input }], { rules, maxResults: 10 });

    expect(DEFAULT_RULES.map((rule) => rule.kind)).toEqual([
      "max-gap",
      "avoid-waitlist",
      "earliest-start",
    ]);
    expect(result.candidates[0]?.selections[0]?.sectionName).toBe("LEC0201");
    expect(result.candidates[0]?.score).toBeGreaterThan(result.candidates[1]?.score ?? 0);
  });
});

describe("search behavior", () => {
  it("is deterministic, respects maxCombinations, and reports infeasible pairs", () => {
    const inputs: CourseInput[] = [
      {
        course: course("DET100H1", "F", [
          section("LEC0201", "LEC", [meeting(1, ms(13), ms(14))]),
          section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
        ]),
      },
      {
        course: course("DET200H1", "F", [
          section("LEC0101", "LEC", [meeting(2, ms(9), ms(10))]),
          section("LEC0201", "LEC", [meeting(2, ms(11), ms(12))]),
        ]),
      },
    ];

    const first = generate(inputs, { rules: DEFAULT_RULES, maxResults: 10 });
    const second = generate(inputs, { rules: DEFAULT_RULES, maxResults: 10 });

    expect(second.candidates).toEqual(first.candidates);

    const budgetCourses = [1, 2, 3].map((index) => ({
      course: course(`BUD${index}00H1`, "F", [
        section("LEC0101", "LEC", [meeting(index as 1 | 2 | 3, ms(9), ms(10))]),
        section("LEC0201", "LEC", [meeting(index as 1 | 2 | 3, ms(11), ms(12))]),
        section("LEC0301", "LEC", [meeting(index as 1 | 2 | 3, ms(13), ms(14))]),
      ]),
    }));
    const budget = generate(budgetCourses, { rules: noRules, maxCombinations: 2 });

    expect(budget.stats.enumerated).toBe(2);
    expect(budget.stats.exhaustive).toBe(false);

    const conflictA = course("CON100H1", "F", [
      section("LEC0101", "LEC", [meeting(3, ms(10), ms(11))]),
    ]);
    const conflictB = course("CON200H1", "F", [
      section("LEC0101", "LEC", [meeting(3, ms(10, 30), ms(11, 30))]),
    ]);
    const infeasible = generate([{ course: conflictA }, { course: conflictB }], {
      rules: noRules,
    });

    expect(infeasible.candidates).toHaveLength(0);
    expect(infeasible.infeasible?.conflictingCourses).toEqual(["CON100H1", "CON200H1"]);
  });

  it("returns ranked candidates for a realistic 5-course search", () => {
    const inputs: CourseInput[] = [
      {
        course: course("CSC108H1", "F", [
          section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
          section("LEC0201", "LEC", [meeting(2, ms(14), ms(15))]),
          section("TUT0101", "TUT", [meeting(4, ms(10), ms(11))]),
          section("TUT0201", "TUT", [meeting(5, ms(13), ms(14))]),
        ]),
      },
      {
        course: course("MAT135H1", "F", [
          section("LEC0101", "LEC", [meeting(1, ms(10), ms(11))]),
          section("LEC0201", "LEC", [meeting(3, ms(9), ms(10))]),
          section("TUT0101", "TUT", [meeting(5, ms(9), ms(10))]),
        ]),
      },
      {
        course: course("STA130H1", "F", [
          section("LEC0101", "LEC", [meeting(2, ms(10), ms(11))]),
          section("LEC0201", "LEC", [meeting(4, ms(14), ms(15))]),
          section("PRA0101", "PRA", [meeting(3, ms(13), ms(14))]),
        ]),
      },
      {
        course: course("ECO101H1", "F", [
          section("LEC0101", "LEC", [meeting(3, ms(11), ms(12))]),
          section("LEC0201", "LEC", [meeting(5, ms(11), ms(12))]),
          section("TUT0101", "TUT", [meeting(2, ms(9), ms(10))]),
          section("TUT0201", "TUT", [meeting(4, ms(9), ms(10))]),
        ]),
      },
      {
        course: course("PHL100H1", "F", [
          section("LEC0101", "LEC", [meeting(1, ms(12), ms(13))]),
          section("LEC0201", "LEC", [meeting(4, ms(12), ms(13))]),
          section("TUT0101", "TUT", [meeting(3, ms(15), ms(16))]),
        ]),
      },
    ];
    const rules: RuleConfig[] = [
      { id: "gap", kind: "max-gap", mode: "soft", weight: 0.6, maxGapMinutes: 90 },
      { id: "days", kind: "days-off", mode: "soft", weight: 0.2, count: 2 },
      { id: "start", kind: "earliest-start", mode: "soft", weight: 0.2, millisofday: ms(9) },
    ];

    const result = generate(inputs, { rules, maxResults: 8, maxCombinations: 10_000 });

    expect(result.candidates.length).toBeGreaterThan(1);
    expect(result.candidates.length).toBeLessThanOrEqual(8);
    for (let index = 1; index < result.candidates.length; index += 1) {
      expect(result.candidates[index - 1]?.score).toBeGreaterThanOrEqual(
        result.candidates[index]?.score ?? 0,
      );
    }
    expect(result.candidates[0]?.score).toBeGreaterThanOrEqual(result.candidates.at(-1)?.score ?? 0);
    expect(result.stats.feasible).toBeGreaterThanOrEqual(result.candidates.length);
  });
});

describe("linked section enforcement", () => {
  // CSC207-style linkage:
  //   LEC0101 → linkedMeetingSections: []   (must be pointed to by a TUT)
  //   LEC0301 → linkedMeetingSections: []
  //   TUT0201 → linkedMeetingSections: [ref("LEC0101")]
  //   TUT0301 → linkedMeetingSections: [ref("LEC0301")]
  // Valid pairs: (LEC0101, TUT0201) and (LEC0301, TUT0301).
  // Invalid pairs: (LEC0101, TUT0301) and (LEC0301, TUT0201).

  it("only produces valid LEC/TUT pairs according to CSC207-style linkage", () => {
    const input = course("CSC207H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))], {
        linkedMeetingSections: [],
      }),
      section("LEC0301", "LEC", [meeting(1, ms(11), ms(12))], {
        linkedMeetingSections: [],
      }),
      section("TUT0201", "TUT", [meeting(2, ms(9), ms(10))], {
        linkedMeetingSections: [ref("LEC0101")],
      }),
      section("TUT0301", "TUT", [meeting(2, ms(11), ms(12))], {
        linkedMeetingSections: [ref("LEC0301")],
      }),
    ]);

    const result = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    // Only 2 valid combos: (LEC0101+TUT0201) and (LEC0301+TUT0301).
    expect(result.candidates).toHaveLength(2);

    const pairs = result.candidates.map((c) =>
      c.selections.map((s) => s.sectionName).join("+"),
    );
    expect(pairs).toContain("LEC0101+TUT0201");
    expect(pairs).toContain("LEC0301+TUT0301");
    // Cross-pairs must not appear.
    expect(pairs).not.toContain("LEC0101+TUT0301");
    expect(pairs).not.toContain("LEC0301+TUT0201");
  });

  it("reports infeasible when locked sections form a linkage-violating pair", () => {
    // Lock LEC0101 + TUT0301 — an explicitly invalid pair per linkage rules.
    const input = course("CSC207H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))], {
        linkedMeetingSections: [],
      }),
      section("LEC0301", "LEC", [meeting(1, ms(11), ms(12))], {
        linkedMeetingSections: [],
      }),
      section("TUT0201", "TUT", [meeting(2, ms(9), ms(10))], {
        linkedMeetingSections: [ref("LEC0101")],
      }),
      section("TUT0301", "TUT", [meeting(2, ms(11), ms(12))], {
        linkedMeetingSections: [ref("LEC0301")],
      }),
    ]);

    const result = generate(
      [{ course: input, locked: { LEC: "LEC0101", TUT: "TUT0301" } }],
      { rules: noRules },
    );

    expect(result.candidates).toHaveLength(0);
    expect(result.infeasible).toBeDefined();
    expect(result.infeasible?.conflictingCourses).toContain("CSC207H1");
    expect(result.infeasible?.reason).toMatch(/CSC207H1/);
  });

  it("does not restrict courses where all sections have null linkage", () => {
    const input = course("CSC108H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("LEC0201", "LEC", [meeting(1, ms(11), ms(12))]),
      section("TUT0101", "TUT", [meeting(2, ms(9), ms(10))]),
      section("TUT0201", "TUT", [meeting(2, ms(11), ms(12))]),
    ]);

    const result = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    // All 4 cross-product combos are valid: null linkage imposes no constraint.
    expect(result.candidates).toHaveLength(4);
  });
});

describe("candidate dedupe", () => {
  it("collapses tutorials with identical meetings/buildings into one candidate", () => {
    const input = course("CSC148H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(2, ms(14), ms(15), { buildingCode: "BA" })]),
      section("TUT0102", "TUT", [meeting(2, ms(14), ms(15), { buildingCode: "BA" })]),
      section("TUT0103", "TUT", [meeting(2, ms(14), ms(15), { buildingCode: "BA" })]),
    ]);

    const result = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    // Three visually identical tutorials collapse to a single kept candidate.
    expect(result.candidates).toHaveLength(1);
    // Every feasible combination is still counted.
    expect(result.stats.feasible).toBe(3);
  });

  it("keeps same-time choices that meet in different terms", () => {
    const input = course("YEAR101Y1", "Y", [
      section("LEC0101", "LEC", [meeting(2, ms(10), ms(11), { deliverySession: "20269" })]),
      section("LEC0201", "LEC", [meeting(2, ms(10), ms(11), { deliverySession: "20271" })]),
    ]);

    expect(generate([{ course: input }], { rules: [] }).candidates).toHaveLength(2);
  });

  it("keeps tutorials at different times as distinct candidates", () => {
    const input = course("CSC148H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(2, ms(14), ms(15))]),
      section("TUT0102", "TUT", [meeting(2, ms(16), ms(17))]),
    ]);

    const result = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    expect(result.candidates).toHaveLength(2);
    expect(result.stats.feasible).toBe(2);
  });

  it("keeps instructors selectable within the same layout", () => {
    const input = course("CSC148H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(2, ms(14), ms(15))], {
        instructors: [{ firstName: "Grace", lastName: "Hopper" }],
      }),
      section("TUT0102", "TUT", [meeting(2, ms(14), ms(15))], {
        instructors: [{ firstName: "Ada", lastName: "Lovelace" }],
      }),
    ]);

    const result = generate([{ course: input }], { rules: noRules, maxResults: 10 });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.variantCount).toBe(2);
    expect(result.candidates[0]?.selections[1]?.sectionName).toBe("TUT0101");
    expect(result.candidates[0]?.variants?.[0]?.selections[1]?.sectionName).toBe("TUT0102");
    expect(result.stats.feasible).toBe(2);
  });

  it("keeps the higher-scoring candidate when two share a fingerprint", () => {
    // Two identical-time tutorials; one is full (and waitlisted) so an
    // avoid-waitlist soft rule scores it lower. Dedupe must keep the open one.
    const input = course("CSC148H1", "F", [
      section("LEC0101", "LEC", [meeting(1, ms(9), ms(10))]),
      section("TUT0101", "TUT", [meeting(2, ms(14), ms(15))], {
        currentEnrolment: 100,
        maxEnrolment: 100,
        waitlistInd: "Y",
      }),
      section("TUT0102", "TUT", [meeting(2, ms(14), ms(15))], {
        currentEnrolment: 0,
        maxEnrolment: 100,
      }),
    ]);
    const rules: RuleConfig[] = [
      { id: "wait", kind: "avoid-waitlist", mode: "soft", weight: 1 },
    ];

    const result = generate([{ course: input }], { rules, maxResults: 10 });

    expect(result.candidates).toHaveLength(1);
    expect(result.stats.feasible).toBe(2);
    // The kept candidate is the open (non-waitlisted) tutorial.
    const tutSelection = result.candidates[0]?.selections.find(
      (selection) => selection.teachMethod === "TUT",
    );
    expect(tutSelection?.sectionName).toBe("TUT0102");
    // Perfect score: no waitlisted sections in the kept candidate.
    expect(result.candidates[0]?.metrics[0]?.detail).toBe("0 waitlisted sections");
  });
});
