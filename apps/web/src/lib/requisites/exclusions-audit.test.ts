import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, isRuledOut, isRuledOutForSection } from "./graph";

function catalog(entries: Record<string, string>, weights: Record<string, number> = {}) {
  const graph = buildRequisiteGraph(Object.entries(entries).map(([code, exclusionsText]) => ({
    code, sectionCode: "F", maxCredit: weights[code], cmCourseInfo: { exclusionsText },
  } as Course)));
  return {
    blocked: (code: string, ...taken: string[]) => isRuledOut(graph, code, new Set(taken)),
    planned(code: string, sectionCode: SectionCode, pins: Record<string, SectionCode>, ...taken: string[]) {
      return isRuledOutForSection(graph, { code, sectionCode }, new Set([...taken, ...Object.keys(pins)]), new Map(Object.entries(pins)));
    },
  };
}

describe("group exclusions in either direction", () => {
  it("allows one half after MAT138H1 but blocks completing either pair across terms", () => {
    const { blocked, planned } = catalog({
      MAT138H1: "(MAT148H1, MAT149H1)/ MAT137Y1/ (MATA30H3/MATA31H3, MATA37H3)",
    });
    expect(blocked("MAT148H1", "MAT138H1")).toBe(false);
    expect(blocked("MAT149H1", "MAT138H1", "MAT148H1")).toBe(true);
    expect(blocked("MATA30H3", "MAT138H1", "MATA31H3")).toBe(false);
    expect(blocked("MATA37H3", "MAT138H1", "MATA31H3")).toBe(true);
    expect(planned("MAT148H1", "S", { MAT138H1: "F" })).toBe(false);
    expect(planned("MAT148H1", "F", { MAT149H1: "S" }, "MAT138H1")).toBe(true);
    expect(planned("MAT138H1", "F", { MAT149H1: "S" }, "MAT148H1")).toBe(true);
    expect(planned("MAT149H1", "F", { MAT138H1: "S" })).toBe(false);
  });

  it("checks ECO227Y5's full credit and keeps independent exclusions", () => {
    const { blocked } = catalog({
      ECO227Y5: "(1.0 credit from STA218H5 or STA220H5 or STA221H5 or STA260H5)",
      STA221H5: "ECO227Y5",
    });
    expect(blocked("STA220H5", "ECO227Y5")).toBe(false);
    expect(blocked("STA260H5", "ECO227Y5", "STA220H5")).toBe(true);
    expect(blocked("STA221H5", "ECO227Y5")).toBe(true);
    expect(blocked("STA260H5", "ECO227Y5", "STA218H5", "STA220H5")).toBe(false);
  });
});
