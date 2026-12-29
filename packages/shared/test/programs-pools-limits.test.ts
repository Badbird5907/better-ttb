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

describe("subsets of a credit target", () => {
  it("counts the named VPS courses within the 3.5 credits in SCSPE11262", () => {
    const text = "3.5 credits at VPSB-level courses, 1.0 credits of which should be from the following: VPSB58H3 Video Art VPSB59H3 Sculpture VPSB70H3 Experimental Drawing VPSB73H3 Curatorial Perspectives I";
    const other = "VPSB74H3 VPSB77H3 VPSB80H3 VPSB56H3 VPSB62H3";
    expect(progress(text, `VPSB58H3 VPSB70H3 ${other}`)).toMatchObject({
      requiredCredits: 3.5, earnedCredits: 3.5, status: "met",
    });
    expect(progress(text, `VPSB58H3 VPSB67H3 ${other}`).status).not.toBe("met");
  });

  it("keeps the tradition check manual within 2.0 credits in ASMAJ0151 (2021-22)", () => {
    const text = "2.0 RLG credits at the 300+ level, 0.5 credit of which must be in the same tradition as was chosen from #3 above.";
    expect(progress(text, "RLG300H1 RLG303H1 RLG304H1 RLG307H1")).toMatchObject({
      requiredCredits: 2, earnedCredits: 2, status: "partial",
    });
    expect(progress(text, "RLG200H1 RLG201H1").earnedCredits).toBe(0);
  });

  it.each([
    ["ASMIN1438", "1.0 credit from 300+ level ECO courses, including at least 0.5 credit from ECO313H1 / ECO314H1", "ECO313H1 ECO314H1", "ECO301H1 ECO302H1"],
    ["ASMIN1451 and ASMIN2123", "1.0 credit from CLA courses, including CLA160H1 / CLA170H1", "CLA160H1 CLA170H1", "CLA201H1 CLA202H1"],
    ["ASMAJ1407", "1.0 DTS credit at the 300-level, including DTS300H1", "DTS300H1 DTS301H1", "DTS301H1 DTS302H1"],
    ["ERSPE2722", "5.0 credits of ECO at the 300/400-level of which at least 1.5 credits must be chosen from ECO348H5, ECO349H5, ECO356H1, ECO359H5, ECO360H5",
      "ECO348H5 ECO349H5 ECO356H1 ECO359H5 ECO360H5 ECO411H5 ECO421H5 ECO426H5 ECO433H5 ECO440H5",
      "ECO348H5 ECO349H5 ECO411H5 ECO421H5 ECO426H5 ECO433H5 ECO401H5 ECO402H5 ECO403H5 ECO404H5"],
  ])("requires the named subset without charging for it twice in %s", (_id, text, enough, missing) => {
    expect(progress(text, enough).status).toBe("met");
    expect(progress(text, missing).status).not.toBe("met");
  });
});
