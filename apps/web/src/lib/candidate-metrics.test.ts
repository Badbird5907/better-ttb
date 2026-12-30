import { describe, expect, it } from "vitest";

import {
  describeBlocks,
  describeCourseCount,
  formatMinutes,
  longestGapMinutes,
  scoreTone,
} from "./candidate-metrics";
import type { TimetableBlock } from "./timetable";

const HOUR = 60 * 60 * 1000;

function block(day: number, start: number, end: number): TimetableBlock {
  return { day, startMillis: start * HOUR, endMillis: end * HOUR } as TimetableBlock;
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

  it("shows the four-hour gap in the week without the earlier lab", () => {
    const lab = (hour: number, start: string): TimetableBlock => ({
      ...block(1, hour, 16), alternateWeeks: { campus: "UTSC", start, weeks: null },
    });
    const blocks = [block(1, 9, 10), lab(11, "2026-09-14"), lab(14, "2026-09-21")];
    expect(describeBlocks(blocks)).toContain("longest gap 4 h");
  });
});

describe("formatMinutes", () => {
  it("switches to hours from an hour up", () => {
    expect([5.4, 60, 90, 480].map(formatMinutes)).toEqual(["5 min", "1 h", "1 h 30 min", "8 h"]);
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
