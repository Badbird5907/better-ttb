import { describe, expect, it } from "vitest";

import { parseRequisite } from "./parse";
import { evaluateReq, type CompletedCourses } from "./satisfies";

describe("STA357H1's combined mark", () => {
  const raw = "STA257H1/ STA237H1(80%), MAT257Y1/ MAT237Y1/ MAT235Y1(80%)/ [(MAT235H1, MAT236H1) (average of both must be 80%)]";
  const { root } = parseRequisite(raw, { courseCode: "STA357H1", kind: "prereq" });
  const status = (marks: CompletedCourses) => evaluateReq(root, { STA257H1: 85, ...marks });

  it("uses the average of the two halves without imposing separate minimums", () => {
    expect(status({ MAT235H1: 90, MAT236H1: 70 })).toBe("met");
    expect(status({ MAT235H1: 85, MAT236H1: 85 })).toBe("met");
    expect(status({ MAT235H1: 90, MAT236H1: 69 })).toBe("unmet");
    expect(status({ MAT235H1: 79, MAT236H1: 79 })).toBe("unmet");
  });

  it("needs both courses and leaves a missing mark unresolved", () => {
    expect(status({ MAT235H1: 85 })).toBe("unmet");
    expect(status({ MAT235H1: 85, MAT236H1: null })).toBe("unknown");
    expect(status({ MAT235H1: null, MAT236H1: 85 })).toBe("unknown");
  });

  it("keeps the full-year route and statistics requirement independent of the average", () => {
    expect(status({ MAT235Y1: 80 })).toBe("met");
    expect(status({ MAT235Y1: 79 })).toBe("unmet");
    expect(evaluateReq(root, { STA237H1: 79, MAT235H1: 90, MAT236H1: 90 })).toBe("unmet");
  });
});
