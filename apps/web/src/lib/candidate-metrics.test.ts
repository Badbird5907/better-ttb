import type { CandidateTimetable } from "@better-ttb/generator";
import { describe, expect, it } from "vitest";

import {
  describeBlocks,
  describeCandidate,
  describeCourseCount,
  formatMinutes,
  longestGapMinutes,
  scoreTone,
  waitlistedCount,
} from "./candidate-metrics";
import type { TimetableBlock } from "./timetable";

const HOUR = 60 * 60 * 1000;

function block(day: number, start: number, end: number): TimetableBlock {
  return { day, startMillis: start * HOUR, endMillis: end * HOUR } as TimetableBlock;
}

function candidate(overrides: Partial<CandidateTimetable> = {}): CandidateTimetable {
  return {
    selections: [],
    score: 0,
    metrics: [],
    extras: {
      totalWalkMinutesPerDay: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
      walkMinutesByTerm: { fall: 0, winter: 0 },
      tightTransfers: [],
      daysOnCampus: { fall: [], winter: [] },
      earliestStart: null,
      earliestStartByTerm: { fall: null, winter: null },
      latestEnd: null,
    },
    ...overrides,
  };
}

describe("scoreTone", () => {
  it("buckets scores into good/warn/muted", () => {
    expect(scoreTone(95)).toBe("good");
    expect(scoreTone(80)).toBe("good");
    expect(scoreTone(79.9)).toBe("warn");
    expect(scoreTone(60)).toBe("warn");
    expect(scoreTone(59.9)).toBe("muted");
    expect(scoreTone(0)).toBe("muted");
  });
});

describe("longestGapMinutes", () => {
  it("finds the longest wait within a day, never across days", () => {
    expect(
      longestGapMinutes([block(2, 18, 19), block(1, 9, 10), block(1, 13, 14), block(1, 11, 12)]),
    ).toBe(60);
  });

  it("ignores time already covered by a longer overlapping class", () => {
    expect(longestGapMinutes([block(1, 9, 13), block(1, 10, 11), block(1, 14, 15)])).toBe(60);
    expect(longestGapMinutes([])).toBe(0);
  });
});

describe("formatMinutes", () => {
  it("switches to hours from an hour up", () => {
    expect([5.4, 60, 90, 480].map(formatMinutes)).toEqual(["5 min", "1 h", "1 h 30 min", "8 h"]);
  });
});

describe("waitlistedCount", () => {
  it("parses the waitlisted section count", () => {
    expect(
      waitlistedCount(candidate({ metrics: [{ ruleId: "w", penalty: 0.5, detail: "3 waitlisted sections" }] })),
    ).toBe(3);
  });

  it("returns 0 when the rule is absent", () => {
    expect(waitlistedCount(candidate())).toBe(0);
  });
});

describe("describeCandidate", () => {
  const result = candidate({
    metrics: [{ ruleId: "w", penalty: 0.2, detail: "2 waitlisted sections" }],
    extras: {
      ...candidate().extras,
      walkMinutesByTerm: { fall: 30, winter: 7.5 },
      daysOnCampus: { fall: [1, 3], winter: [2] },
    },
  });

  it("only counts the given term", () => {
    expect(describeCandidate(result, "winter", [block(2, 9, 10), block(2, 12, 13)])).toEqual([
      "1 day on campus",
      "8 min walking",
      "longest gap 2 h",
      "2 waitlisted",
    ]);
  });

  it("leaves out figures with nothing to report", () => {
    expect(describeCandidate(candidate(), "fall", [])).toEqual([]);
  });
});

describe("describeBlocks", () => {
  it("lists days, earliest start, longest gap and overlaps", () => {
    const blocks = [block(1, 13, 15), block(1, 9, 10), { ...block(3, 10, 11), conflict: true }];

    expect(describeBlocks(blocks)).toEqual([
      "2 days on campus",
      "earliest start 09:00",
      "longest gap 3 h",
      "classes overlap",
    ]);
  });

  it("leaves out a gap and overlaps that aren't there", () => {
    expect(describeBlocks([block(2, 12, 14)])).toEqual([
      "1 day on campus",
      "earliest start 12:00",
    ]);
  });

  it("says so when nothing is scheduled", () => {
    expect(describeBlocks([])).toEqual(["no classes scheduled"]);
  });
});

describe("describeCourseCount", () => {
  it("counts full-year courses in both terms", () => {
    const pinned = (["F", "F", "S", "Y"] as const).map((sectionCode, index) => ({
      courseCode: `CSC${index}`,
      sectionCode,
      chosen: {},
    }));

    expect(describeCourseCount({ pinned })).toBe("3 fall, 2 winter courses");
    expect(describeCourseCount({ pinned: [] })).toBe("No courses yet");
  });
});
