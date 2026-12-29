import { describe, expect, it } from "vitest";

import type { ReqNode } from "./ast";
import { parseRequisite } from "./parse";
import { courseStatus, evaluateReq, type CompletedCourses } from "./satisfies";

const completed: CompletedCourses = {
  CSC108H1: null,
  CSC148H1: 85,
  CSC165H1: 60,
  MAT137Y1: 72,
};

function course(code: string, minGrade?: number): ReqNode {
  return minGrade === undefined
    ? { type: "course", code }
    : { type: "course", code, minGrade };
}

describe("courseStatus", () => {
  it("treats missing courses as unmet", () => {
    expect(courseStatus("CSC207H1", undefined, completed)).toBe("unmet");
  });

  it("treats taken courses without a minimum grade as met", () => {
    expect(courseStatus("CSC108H1", undefined, completed)).toBe("met");
  });

  it("checks minimum grades when a grade is known", () => {
    expect(courseStatus("CSC148H1", 80, completed)).toBe("met");
    expect(courseStatus("CSC165H1", 70, completed)).toBe("unmet");
  });

  it("returns unknown when a minimum grade needs an unknown grade", () => {
    expect(courseStatus("CSC108H1", 60, completed)).toBe("unknown");
  });
});

describe("credit prerequisites", () => {
  const status = (text: string, courses: CompletedCourses) =>
    evaluateReq(parseRequisite(text).root, courses);

  it("counts completed half and full courses by subject without requiring grades", () => {
    const prereq = "<p>0.5 credit in CSC</p>";
    expect(status(prereq, { CSC148H1: null, CSC207H1: null })).toBe("met");
    expect(status(prereq, { CSC148H1: null })).toBe("met");
    expect(status(prereq, { MAT137Y1: 90 })).toBe("unmet");
    expect(status(prereq, {})).toBe("unmet");
    expect(status("1.0 credit in MAT", completed)).toBe("met");
    expect(status("1.0 credit in BIO", { BIO101H1: 82 })).toBe("unmet");
    expect(status("1.0 credit in CSC", completed)).toBe("met");
  });

  it("combines subjects and preserves alternatives to a credit rule", () => {
    const courses = { HIS101H1: null, PHL200H1: null };
    expect(status("At least 1.0 credit in HIS/PHL", courses)).toBe("met");
    expect(status("1.0 credit in HIS or PHL courses", courses)).toBe("met");
    expect(status("1.0 credit in HIS/ PHL200H1", courses)).toBe("met");
    expect(status("0.5 credit in HIS; ECO101H1", courses)).toBe("unmet");
  });

  it("respects exact levels, minimum levels, and included subject credits", () => {
    const courses = { ECO301H1: null, ECO401Y1: 88, MAT401H1: null };
    expect(status("1.5 credits of 300+ level ECO courses.", courses)).toBe("met");
    expect(status("1.0 credit in ECO at the 300 level", courses)).toBe("unmet");
    expect(status("1.0 credit in ECO courses at the 400-level", courses)).toBe("met");
    expect(status("2.0 credits, including 1.5 credits in ECO", courses)).toBe("met");
    expect(status("2.5 credits including 1.5 credits in ECO", courses)).toBe("unmet");
    expect(status("1.5 credits in ECO including 1.5 credits at the 400 level", courses)).toBe("unmet");
    expect(status("2.0 credits", courses)).toBe("met");
  });

  it("never treats a list target or a partially recognized rule as unrestricted credits", () => {
    expect(status("1.0 credit from any of the following: CSC148H1, CSC207H1", completed)).toBe("unmet");
    expect(status("1.0 credit from any of the following: CSC148H1, CSC207H1", { ...completed, CSC207H1: null })).toBe(
      "met",
    );
    expect(status("0.5 credit in CSC with a minimum grade of 75%", completed)).toBe("unknown");
    expect(status("2.5 credits including an approved internship", completed)).toBe("unknown");
    expect(status("4.0 credits including an approved internship", completed)).toBe("unmet");
  });
});

describe("evaluateReq", () => {
  it("returns unknown for null, text, and unsupported credit conditions", () => {
    expect(evaluateReq(null, completed)).toBe("unknown");
    expect(evaluateReq({ type: "text", text: "Permission required" }, completed)).toBe(
      "unknown",
    );
    expect(evaluateReq({ type: "credits", raw: "1.0 credit in CSC with permission" }, completed)).toBe(
      "unknown",
    );
  });

  it("evaluates AND groups with unknown propagation", () => {
    expect(
      evaluateReq(
        { type: "and", children: [course("CSC148H1"), course("MAT137Y1", 70)] },
        completed,
      ),
    ).toBe("met");

    expect(
      evaluateReq(
        {
          type: "and",
          children: [course("CSC148H1"), { type: "text", text: "Interview" }],
        },
        completed,
      ),
    ).toBe("unknown");

    expect(
      evaluateReq(
        {
          type: "and",
          children: [course("CSC148H1"), course("CSC207H1")],
        },
        completed,
      ),
    ).toBe("unmet");
  });

  it("evaluates OR groups with unknown propagation", () => {
    expect(
      evaluateReq(
        { type: "or", children: [course("CSC207H1"), course("CSC148H1")] },
        completed,
      ),
    ).toBe("met");

    expect(
      evaluateReq(
        {
          type: "or",
          children: [course("CSC207H1"), course("MAT223H1")],
        },
        completed,
      ),
    ).toBe("unmet");

    expect(
      evaluateReq(
        {
          type: "or",
          children: [
            course("CSC207H1"),
            { type: "credits", raw: "1.0 credit in CSC with permission" },
          ],
        },
        completed,
      ),
    ).toBe("unknown");
  });

  it("evaluates N OF groups with unknown propagation", () => {
    expect(
      evaluateReq(
        {
          type: "nOf",
          n: 2,
          children: [course("CSC148H1"), course("MAT137Y1"), course("CSC207H1")],
        },
        completed,
      ),
    ).toBe("met");

    expect(
      evaluateReq(
        {
          type: "nOf",
          n: 2,
          children: [
            course("CSC148H1"),
            course("CSC207H1"),
            { type: "text", text: "Equivalent experience" },
          ],
        },
        completed,
      ),
    ).toBe("unknown");

    expect(
      evaluateReq(
        {
          type: "nOf",
          n: 3,
          children: [
            course("CSC148H1"),
            course("CSC207H1"),
            { type: "credits", raw: "1.0 credit in CSC" },
          ],
        },
        completed,
      ),
    ).toBe("unmet");
  });
});
