import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements } from "../src";
import type { DegreeProgram } from "../src";

function progress(text: string, codes: string) {
  const completion = parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  const program = { id: "ASMAJ0000", completion } as DegreeProgram;
  return evaluateProgram(program, completed, new Set()).clauses["0.0"]!;
}

describe("subject and level qualifiers on a course list", () => {
  it.each([
    ["ASFOC1478A", "0.5 credit 400-level ECO course from: ECO401H1, ECO403H1, ECO404H1", "ECO403H1", "ECO414H1"],
    ["ASMAJ0151", "1.0 credit from the following 100-level RLG courses: RLG100H1, RLG101H1, RLG102H1", "RLG100H1 RLG101H1", "RLG105H1 RLG109H1"],
    ["SCSPEPMD", "1.0 Credit from the following C-Level HLT courses: HLTC19H3 Chronic Diseases HLTC22H3 Health, Aging, and the Life Cycle HLTC27H3 Community Health and Epidemiology", "HLTC19H3 HLTC22H3", "HLTC01H3 HLTC02H3"],
  ])("restrict %s to the named courses", (_id, text, listed, other) => {
    expect(progress(text, listed).status).toBe("met");
    expect(progress(text, other).earnedCredits).toBe(0);
  });

  it("keeps the open upper-year pool alongside the extra options in ASMAJ1165", () => {
    const text = "2.0 APM/MAT credits at the 300+ level including 0.5 credit at the 400-level: APM346H1 / any APM400-level course / HPS390H1 / any MAT 400-level course";
    expect(progress(text, "MAT301H1 MAT334H1 MAT337H1 APM462H1").status).toBe("met");
    expect(progress(text, "MAT301H1 MAT334H1 MAT337H1 MAT344H1").status).not.toBe("met");
  });

  it("shares CAS and the joint designators across the two levels in ASMIN0235", () => {
    const text = "1.0 credit from 300-level CAS courses and/or 400-level courses (including JHA, JPA, and SAS)";
    for (const pair of ["CAS400H1 CAS460H1", "JHA410H1 CAS400H1", "JPA453H1 SAS490H1", "JHA384H1 CAS310H1"]) {
      expect(progress(text, pair).status).toBe("met");
    }
    expect(progress(text, "CSC401H1 CSC402H1 CAS201H1 SAS114H1").earnedCredits).toBe(0);
  });
});
