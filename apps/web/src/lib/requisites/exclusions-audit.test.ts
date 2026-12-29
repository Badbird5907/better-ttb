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

describe("exclusion order and overlap", () => {
  it("allows MGEB12H3 before STAC67H3 despite the reciprocal listing", () => {
    const { blocked, planned } = catalog({
      MGEB12H3: "STAB27H3, STAC67H3",
      STAC67H3: "STA302H; [Students who want to complete both STAC67H3 and MGEB12H3, and receive credit for both courses, must successfully complete MGEB12H3 prior to enrolling in STAC67H3; for students who complete MGEB12H3 after successfully completing STAC67H3, MGEB12H3 will be marked as Extra (EXT)]",
    });
    expect(blocked("STAC67H3", "STAB57H3", "MGEB12H3")).toBe(false);
    expect(blocked("MGEB12H3", "STAC67H3")).toBe(true);
    expect(blocked("STAC67H3", "MGEB12H3", "STA302H1")).toBe(true);
    expect(planned("STAC67H3", "S", { MGEB12H3: "F" })).toBe(false);
    expect(planned("MGEB12H3", "F", { STAC67H3: "S" })).toBe(false);
    expect(planned("STAC67H3", "F", { MGEB12H3: "S" })).toBe(true);
    expect(planned("STAC67H3", "S", { MGEB12H3: "S" })).toBe(true);
  });

  it("applies ‘these courses’ to the preceding MATA02H3 list", () => {
    const { blocked, planned } = catalog({
      MATA02H3: "MATA29H3, MATA30H3, MATA31H3, (MATA32H3), MATA34H3 (or equivalent). These courses cannot be taken previously or concurrently with MATA02H3.",
    });
    for (const code of ["MATA29H3", "MATA30H3", "MATA31H3", "MATA32H3", "MATA34H3"]) {
      expect(blocked(code, "MATA02H3")).toBe(false);
      expect(blocked("MATA02H3", code)).toBe(true);
      expect(planned(code, "S", { MATA02H3: "F" })).toBe(false);
      expect(planned(code, "S", { MATA02H3: "S" })).toBe(true);
    }
  });

  it.each([
    ["POL499Y1", "POL495Y1/POL496H1/POL497H1 (taken in the same session)", "POL496H1"],
    ["FSL322H1", "May not be taken concurrently with FSL312H1, FSL313H1, FSL314H1, FSL315H1.", "FSL312H1"],
    ["POL499Y5", "students are not allowed to take POL499Y5 and POL499H5 concurrently", "POL499H5"],
  ])("checks %s's overlap in either direction only for known terms", (host, text, other) => {
    const { blocked, planned } = catalog({ [host]: text });
    expect(blocked(host, other)).toBe(false);
    expect(blocked(other, host)).toBe(false);
    expect(planned(host, "S", { [other]: "F" })).toBe(false);
    expect(planned(host, "Y", { [other]: "F" })).toBe(true);
    expect(planned(host, "Y", { [other]: "S" })).toBe(true);
    expect(planned(other, "S", { [host]: "S" })).toBe(true);
  });
});
