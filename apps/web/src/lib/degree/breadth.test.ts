import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";

import {
  buildBreadthIndex,
  courseBreadth,
  evaluateBreadth,
  helpfulCategories,
  missingBreadth,
  type BreadthCredits,
  type BreadthIndex,
} from "./breadth";

const credits = (...values: [number, number, number, number, number]): BreadthCredits => ({
  1: values[0],
  2: values[1],
  3: values[2],
  4: values[3],
  5: values[4],
});

describe("breadth requirement", () => {
  it("accepts either route", () => {
    expect(missingBreadth(credits(1, 1, 1, 1, 0))).toBe(0);
    expect(missingBreadth(credits(0.5, 1, 1, 0.5, 6))).toBe(0);
    expect(missingBreadth(credits(0, 0, 0, 0, 0))).toBe(4);
    expect(missingBreadth(credits(0.5, 0.5, 1, 0.5, 6))).toBe(0.5);
  });

  it("only points at categories that bring it closer", () => {
    // Done in 5; one of 4 or the pair (1, 2) would finish it.
    expect(helpfulCategories(credits(0, 1, 1, 0.5, 9))).toEqual([1, 4]);
    expect(helpfulCategories(credits(1, 1, 1, 1, 0))).toEqual([]);
  });

  it("splits a full credit across two categories but not a half", () => {
    const index: BreadthIndex = {
      listed: new Map([
        ["ANT100Y1", [3, 4]],
        ["MAT137Y1", [5]],
        ["XYZ200H1", [1, 2]],
        ["ACT372H1", []],
      ]),
      usual: new Map(),
    };
    const result = evaluateBreadth(
      ["ANT100Y1", "MAT137Y1", "XYZ200H1", "ACT372H1", "CSC108H5"],
      index,
    );

    expect(result.credits).toEqual(credits(0.5, 0, 0.5, 0.5, 1));
    expect(result.unplaced).toEqual(["CSC108H5"]);
  });

  it("counts catalog credit weights even when the course suffix suggests more", () => {
    const index = buildBreadthIndex([
      { ...csc108Course, code: "MSE191H1", maxCredit: 0.15 },
      { ...csc108Course, code: "MSE294H1", maxCredit: 0.25 },
      { ...csc108Course, code: "ABP101Y1", maxCredit: 0 },
    ]);

    const result = evaluateBreadth(["MSE191H1", "MSE294H1", "ABP101Y1"], index);
    expect(result.credits).toEqual(credits(0, 0, 0, 0, 0.4));
    expect(result.unplaced).toEqual([]);
    expect(index.listed.get("ABP101Y1")).toEqual([]);
  });

  it("asks about conflicting special topics tags regardless of offering order", () => {
    const topic = (sectionCode: "F" | "S", category: number): Course => ({
      ...csc108Course,
      code: "VIC159H1",
      sectionCode,
      cmCourseInfo: null,
      breadths: [{ breadthTypes: [{ kind: "BREADTH", code: `BR=${category}` }] }],
    });
    const fall = topic("F", 1);
    const winter = topic("S", 3);
    for (const offerings of [[fall, winter], [winter, fall]]) {
      const index = buildBreadthIndex([
        ...offerings,
        ...[1, 2, 3, 4, 5].map((n) => ({ ...fall, code: `VIC10${n}H1` })),
      ]);
      expect(evaluateBreadth(["VIC159H1"], index).unplaced).toEqual(["VIC159H1"]);
      expect(evaluateBreadth(["VIC159H1"], index, { VIC159H1: 3 }).credits[3]).toBe(0.5);
    }
  });

  it("uses the student's answer for a course it can't look up", () => {
    const result = evaluateBreadth(["CSC108H5", "FOO100H1"], buildBreadthIndex([]), {
      CSC108H5: 5,
      FOO100H1: 0,
    });

    expect(result.credits[5]).toBe(0.5);
    expect(result.unplaced).toEqual([]);
  });

  it("guesses from the subject only when its courses nearly all agree", () => {
    const offering = (code: string, category: number) =>
      ({
        code,
        breadths: [],
        cmCourseInfo: { breadthRequirements: [`Category (${category})`] },
      }) as unknown as Course;
    const index = buildBreadthIndex([
      ...[1, 2, 3, 4, 5].map((n) => offering(`MAT10${n}H1`, 5)),
      ...[1, 2, 3, 4, 5].map((n) => offering(`ANT10${n}H1`, n > 2 ? 3 : 4)),
    ]);
    const result = evaluateBreadth(["MAT137Y1", "ANT200H1"], index);

    expect(result.credits[5]).toBe(1);
    expect(result.unplaced).toEqual(["ANT200H1"]);
    // The student's own answer wins.
    expect(evaluateBreadth(["MAT137Y1"], index, { MAT137Y1: 0 }).credits[5]).toBe(0);
  });

  it("prefers the calendar's categories to the timetable's tags", () => {
    const course = {
      code: "ABP100Y1",
      breadths: [{ breadthTypes: [{ kind: "BREADTH", code: "BR=1" }] }],
      cmCourseInfo: {
        breadthRequirements: [
          "Creative and Cultural Representations (1)",
          "Society and its Institutions (3)",
        ],
      },
    } as unknown as Course;

    expect(courseBreadth(course)).toEqual([1, 3]);
    expect(
      courseBreadth({ ...course, cmCourseInfo: { breadthRequirements: ["TBA"] } } as never),
    ).toEqual([1]);
  });
});
