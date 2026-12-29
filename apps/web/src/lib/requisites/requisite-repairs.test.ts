import { describe, expect, it } from "vitest";

import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function status(raw: string, courses: string, kind: "prereq" | "recprep" = "prereq") {
  const done = Object.fromEntries(courses.split(" ").filter(Boolean).map((course) => {
    const [code, grade] = course.split(":");
    return [code, grade ? Number(grade) : null];
  }));
  return evaluateReq(parseRequisite(raw, { kind }).root, done);
}

const credits = (count: number) => Array.from({ length: count }, (_, index) => `ZZZ${101 + index}Y1`).join(" ");

describe("credit amounts with other conditions", () => {
  it("leaves CSE499H1's core group for review and still checks the course and total", () => {
    const raw = "CSE240H1, at least 1.0 credit from the CSES Core Group at the 300+ level.";
    expect(status(raw, "CSE240H1 CSE340H1 CSE341H1 CSE342H1")).toBe("unknown");
    expect(status(raw, "CSE340H1 CSE341H1")).toBe("unmet");
    expect(status(raw, "CSE240H1")).toBe("unmet");
  });

  it("keeps VST410Y5's program membership open while requiring 8.0 more credits", () => {
    const raw =
      "Minimum of 5.5 credits in DVS program courses and 8.0 additional credits and minimum CGPA 2.5 and permission of internship coordinator";
    const art = "FAH101H5 VCC101H5 VCC201Y5 FAH202Y5 FAS232Y5 FAH301Y5 VCC302Y5";
    expect(status(raw, `${art} ${credits(8)}`)).toBe("unknown");
    expect(status(raw, `${art} ${credits(7)}`)).toBe("unmet");
    expect(parseRequisite(raw).confidence).toBe("partial");
  });

  it("still checks a subject when only the average needs review", () => {
    // CLT451Y1
    const raw = "at least 2.0 CLT credits with a B+ average.";
    expect(status(raw, "CLT201Y1 CLT202Y1")).toBe("unknown");
    expect(status(raw, credits(2))).toBe("unmet");
  });

  it("keeps BIOC99H3's credit minimum without making 'have' a separate condition", () => {
    const raw =
      "(1) Enrolment in a UTSC Major or Specialist Subject POSt offered by Biological Sciences and (2) completion of all second year core program requirements and (3) have at least 8.0 credits";
    expect(parseRequisite(raw).root).toMatchObject({
      type: "and",
      children: [{ type: "text" }, { type: "text" }, { type: "credits", raw: "at least 8.0 credits" }],
    });
    expect(status(raw, credits(8))).toBe("unknown");
    expect(status(raw, credits(7))).toBe("unmet");
  });
});
