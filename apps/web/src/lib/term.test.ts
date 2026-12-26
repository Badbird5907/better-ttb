import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { defaultTermForDate, resolveCourseKey, splitResultsByTerm } from "./term";
import { courseKey } from "./timetable";

function course(code: string, sectionCode: SectionCode): Course {
  return { code, sectionCode } as Course;
}

function byKey(...courses: Course[]): Map<string, Course> {
  return new Map(courses.map((entry) => [courseKey(entry), entry]));
}

describe("defaultTermForDate", () => {
  it("moves to winter once fall classes end", () => {
    expect(defaultTermForDate(new Date("2026-08-01T12:00:00Z"))).toBe("fall");
    expect(defaultTermForDate(new Date("2026-12-08T12:00:00Z"))).toBe("fall");
    expect(defaultTermForDate(new Date("2026-12-09T12:00:00Z"))).toBe("winter");
    // 11pm and midnight in Toronto.
    expect(defaultTermForDate(new Date("2026-12-09T04:00:00Z"))).toBe("fall");
    expect(defaultTermForDate(new Date("2026-12-09T05:00:00Z"))).toBe("winter");
    expect(defaultTermForDate(new Date("2027-02-01T12:00:00Z"))).toBe("winter");
  });
});

describe("resolveCourseKey", () => {
  const catalog = byKey(
    course("CSC108H1", "F"),
    course("CSC108H1", "S"),
    course("CSC207H1", "F"),
    course("MAT137Y1", "Y"),
  );

  it("picks the offering that runs in the term", () => {
    expect(resolveCourseKey("CSC108H1", catalog, "fall")).toBe("CSC108H1:F");
    expect(resolveCourseKey("CSC108H1", catalog, "winter")).toBe("CSC108H1:S");
    expect(resolveCourseKey("MAT137Y1", catalog, "winter")).toBe("MAT137Y1:Y");
  });

  it("falls back to the other term and honours an explicit offering", () => {
    expect(resolveCourseKey("CSC207H1", catalog, "winter")).toBe("CSC207H1:F");
    expect(resolveCourseKey("CSC108H1:F", catalog, "winter")).toBe("CSC108H1:F");
    expect(resolveCourseKey("CSC207H1:S", catalog, "winter")).toBeNull();
    expect(resolveCourseKey("XYZ999H1", catalog, "winter")).toBeNull();
  });
});

describe("splitResultsByTerm", () => {
  it("keeps full-year courses and counts what only the other term offers", () => {
    const fallOnly = course("CSC207H1", "F");
    const both = [course("CSC108H1", "F"), course("CSC108H1", "S")];
    const year = course("MAT137Y1", "Y");
    const catalog = byKey(fallOnly, ...both, year);

    const { inTerm, otherTermOnly } = splitResultsByTerm(
      [fallOnly, ...both, year],
      catalog,
      "winter",
    );

    expect(inTerm.map(courseKey)).toEqual(["CSC108H1:S", "MAT137Y1:Y"]);
    expect(otherTermOnly).toBe(1);
  });

  it("does not call a course fall-only when a filter hid its winter offering", () => {
    const fall = course("CSC108H1", "F");
    const catalog = byKey(fall, course("CSC108H1", "S"));

    expect(splitResultsByTerm([fall], catalog, "winter")).toEqual({
      inTerm: [],
      otherTermOnly: 0,
    });
  });
});
