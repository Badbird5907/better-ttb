import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, requirementAccepts, type DegreeProgram } from "../src/programs";

function page(...lines: string[]) {
  const completion = parseCompletionRequirements(lines.map((line) => `<p>${line}</p>`).join(""));
  const program = { id: "ASMAJ0000", completion } as DegreeProgram;
  const evaluate = (codes: string, checks: string[] = []) => evaluateProgram(
    program, Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])), new Set(checks),
  );
  return { ...completion, evaluate };
}

describe("course list boundaries", () => {
  it("leaves recommendations eligible without requiring them (ASSPE1580)", () => {
    const { evaluate } = page("Further Topics: 1.0 credit of any APM/MAT 400-level courses, MAT401H1 / MAT402H1 recommended");
    expect(evaluate("MAT415H1 MAT425H1")).toMatchObject({ earnedCredits: 1, metClauses: 1 });
    expect(evaluate("MAT401H1 MAT425H1 MAT415H1").earnedCredits).toBe(1);
    expect(evaluate("MAT401H1 MAT402H1").metClauses).toBe(1);
    expect(evaluate("MAT401H1").metClauses).toBe(0);
  });

  it("ends Group B before the economics footnote (ASMAJ1536 in 2024-25)", () => {
    const { evaluate, sections } = page("1. 0.5 credit from ECO101H1/ ECO105Y1/ IRW230H1*",
      "2. 1.5 credits (excluding those already counted) from Groups A and/or B",
      "Group A: IRE339H1/ IRE342H1", "Group B: GGR221H1/ WRR300H1 * IRW230H1 is designed to meet the economics requirement of CIRHR programs.");
    const group = sections[0]!.clauses[1]!.req!;
    expect(requirementAccepts(group, "IRW230H1")).toBe(false);
    expect(requirementAccepts(group, "WRR300H1")).toBe(true);
    expect(evaluate("ECO101H1 IRW230H1 IRE339H1 IRE342H1").metClauses).toBe(1);
    expect(evaluate("IRW230H1 IRE339H1 IRE342H1 WRR300H1").metClauses).toBe(2);
  });

  it("separates year subtotals from named courses (ASSPE1469 and ASMAJ1469 in 2019-20)", () => {
    const first = page("Year 2 (3 FCEs): ECO230Y1, POL208Y1, TRN250Y1");
    expect(first.evaluate("ECO230Y1 POL208Y1 TRN250Y1")).toMatchObject({ metClauses: 1, earnedCredits: 3 });
    expect(first.evaluate("ECO230Y1 POL208Y1").metClauses).toBe(0);
    const last = page("3. TRN250Y1 Year 3 (2 FCEs)");
    expect(last.evaluate("TRN250Y1").clauses["0.0"]).toMatchObject({ status: "met", requiredCredits: 1 });
  });
});

describe("program totals and level checks", () => {
  it("reads a parenthesized total after contact details (ASSPE1361 in 2021-22)", () => {
    const { evaluate, sections } = page("Consult the Undergraduate Coordinators of the Departments of Mathematics and Philosophy. " +
      "(12.0 credits including at least 1.0 credit at the 400-level)", "2.0 credits from MAT315H1, MAT334H1, PHL400Y1");
    expect(sections[0]!.clauses[0]!.advisory).toBe(true);
    expect(evaluate("MAT315H1 MAT334H1")).toMatchObject({ totalCredits: 12, metClauses: 0, totalClauses: 2 });
    expect(evaluate("MAT315H1 MAT334H1 PHL400Y1").metClauses).toBe(2);
  });

  it("reads both amounts when the level precedes FCEs (ASSPE1019 in 2020-21)", () => {
    const { evaluate } = page("(11 FCEs, including at least 4 300+ FCEs, 1 FCE of which must be at the 400-level.)",
      "4 FCEs from NMC445H1, NMC461H1, NMC348Y1, NMC377Y1, NMC382Y1, NMC273Y1");
    const upper = "NMC445H1 NMC461H1 NMC348Y1 NMC377Y1";
    expect(evaluate(upper + " NMC273Y1").clauses["1.0"]?.status).toBe("partial");
    expect(evaluate(upper + " NMC382Y1").clauses["1.0"]?.status).toBe("met");
  });

  it("preserves compulsory credits beside an opening level minimum (ASSPE1944)", () => {
    const line = "(13.5 credits, including 1.0 credit at the 400-level) First Year: (2.5 credits) " +
      "MAT137Y1, MAT223H1, PHY131H1, PHY132H1 Second Year: (4.0 credits) " +
      "MAT237Y1, MAT244H1, PHY224H1, PHY250H1, PHY252H1, PHY254H1, PHY256H1 Second or Third Year: (0.5 credit) PHY324H1";
    const { evaluate, sections } = page(line, "Additional 0.5 credit from PHY 300-level courses/ PHY 400-level courses", "PHY424H1");
    expect(sections[0]!.clauses[0]!.text).toBe(line);
    const core = "MAT137Y1 MAT223H1 PHY131H1 PHY132H1 MAT237Y1 MAT244H1 PHY224H1 PHY250H1 PHY252H1 PHY254H1 PHY256H1 PHY324H1";
    expect(evaluate(core).clauses["0.0"]).toMatchObject({ status: "met", earnedCredits: 7, requiredCredits: 7 });
    expect(evaluate(core + " PHY424H1").clauses["1.0"]?.status).toBe("partial");
    expect(evaluate(core + " PHY424H1 PHY450H1").clauses["1.0"]?.status).toBe("met");
  });

  it("applies exclusions and a first-year ceiling to the final pool (ASMIN1645 in 2019-20)", () => {
    const { evaluate } = page("4.0 ENG FCE, including 1.0 300+series ENG FCE.",
      "Only 1.0 100-series ENG FCE may be counted. We do not accept ENG100H1, ENG102H1, or any CR/NCR courses toward our programs.");
    expect(evaluate("ENG100H1 ENG102H1").earnedCredits).toBe(0);
    expect(evaluate("ENG110Y1 ENG140Y1 ENG302Y1").earnedCredits).toBe(2);
    expect(evaluate("ENG110Y1 ENG200Y1 ENG201Y1 ENG302Y1").earnedCredits).toBe(4);
    expect(evaluate("ENG110Y1 ENG200Y1 ENG201Y1 ENG302Y1").clauses["0.1"]?.status).toBe("unknown");
  });

  it("shows units and inherited subjects (ASMIN0463 in 2020-21 and ASSPE0826)", () => {
    const minor = page("(4.0 FCEs, including at least 1.0 FCE at 300+level)", "SMC203Y1");
    expect(minor.sections.at(-1)?.clauses[0]?.text).toMatch(/1\.0 (?:credit|FCE) at 300\+level/);
    const specialist = page("Total credits: 11.0 of which 7.0 credits must be CRI courses " +
      "(including 3.0 credits at the 300+ level and 1.0 credit at the 400-level).", "CRI100H1");
    const rule = specialist.sections.at(-1)?.clauses[0];
    expect(rule?.text).toMatch(/3.0 CRI credits .*1.0 CRI credit at the 400-level/);
    expect(rule?.req?.kind).toBe("allOf");
  });

  it("keeps two upper-level electives when BIO271H1 is added (ASMIN0482)", () => {
    const { evaluate } = page("(4.0 credits, including 1.0 credit at the 300+ level)",
      "2.0 credits from: (BIO120H1, BIO130H1); PSL201Y1 / (PSL300H1, PSL301H1)",
      "2.0 credits from: BIO251H1, BIO270H1, BIO271H1; CSB325H1, CSB343H1");
    const core = "BIO120H1 BIO130H1 PSL201Y1 BIO251H1 BIO270H1 CSB325H1";
    expect(evaluate(core + " CSB343H1").percent).toBe(100);
    expect(evaluate(core + " CSB343H1 BIO271H1").percent).toBe(100);
    expect(evaluate(core + " BIO271H1").percent).toBeLessThan(100);
  });
});

describe("distributions within a credit total", () => {
  it("keeps the full distribution manual when group membership is unresolved (ASMAJ1689)", () => {
    const distribution = "These 3.0 credits must include: at least 2.0 credits from Groups A and/or B at the 300- /400-level, " +
      "including at least 0.5 credit from a 400-level CSC course at least 1.0 credit at the 300-/400-level from Group A " +
      "no more than 0.5 credit from CSC311H1 / STA314H1";
    const { evaluate, sections } = page("(8.0 credits, including at least one 0.5 credit at the 400-level)",
      "3.0 credits from CSC413H1, CSC301H1, CSC311H1, STA314H1, CSC343H1, CSC309H1, CSC318H1", distribution);
    expect(sections.at(-1)?.clauses).toMatchObject([{ text: distribution, credits: null, req: { kind: "text" } }]);
    const core = "CSC413H1 CSC301H1 CSC311H1 CSC343H1 CSC309H1";
    expect(evaluate(core + " STA314H1").clauses["1.0"]?.status).toBe("unknown");
    expect(evaluate(core + " CSC318H1", ["1.0"])).toMatchObject({ earnedCredits: 3, totalClauses: 2, metClauses: 2 });
  });

  it("does not reuse the same half credit for additional credits (ASMAJ1689 in 2022-23)", () => {
    const { evaluate } = page("3.0 credits from CSC413H1, MAT223H1, MAT235Y1, MAT301H1, MAT315H1",
      "These 3.0 credits must include: at least one 0.5 credit from a 400-level CSC/BCB course " +
      "at least 1.0 additional credit from 300-/400-level CSC/BCB courses, and at least one additional 0.5 credit from a 300-/400-level course.");
    expect(evaluate("CSC413H1 MAT223H1 MAT235Y1 MAT301H1 MAT315H1")).toMatchObject({ metClauses: 1, totalClauses: 2 });
  });

  it("counts the narrower group minimum once, including a manual check (ASMIN1707)", () => {
    const { evaluate } = page("(4.0 credits, including 1.0 credit at the 300+level)", "1.0 credit from Group A or B",
      "Group A (Core African Studies Courses): AFR150Y1, AFR350Y1", "Group B (Courses with African Studies Content): ANT204H1, ANT205H1",
      "Notes: At least 1.0 credit must be a 300/400-level course from Groups A and/or B");
    expect(evaluate("AFR150Y1")).toMatchObject({ metClauses: 1, totalClauses: 2 });
    expect(evaluate("AFR350Y1").metClauses).toBe(2);
    expect(evaluate("", ["0.0", "1.0"])).toMatchObject({ metClauses: 2, totalClauses: 2 });
  });

  it("checks a first-year maximum across both lists and can exchange surplus courses (ASMIN0532)", () => {
    const { evaluate } = page("(4.0 credits, no more than 1.0 credit at the 100-level, and at least 1.0 credit at 300+ level)",
      "2.5 credits from: VIC114H1, VIC141H1, VIC142H1, VIC196H1, REN241H1, REN242H1, REN244H1",
      "1.5 credits from: ITA198H1, ENG303H1, ENG330H1, ENG331H1");
    const core = "VIC114H1 VIC141H1 REN241H1 ENG303H1 ENG330H1";
    expect(evaluate(core + " VIC142H1 VIC196H1 ENG331H1").percent).toBeLessThan(100);
    expect(evaluate(core + " REN242H1 REN244H1 ITA198H1").percent).toBeLessThan(100);
    expect(evaluate(core + " REN242H1 REN244H1 ENG331H1").percent).toBe(100);
    expect(evaluate(core + " VIC142H1 VIC196H1 REN242H1 REN244H1 ENG331H1").percent).toBe(100);
  });

  it("applies the cap and 400-level floor to the previous selection (ASSPE1689 in 2019-20)", () => {
    const { evaluate } = page("CSC428H1", "5.0 FCEs from the following: Any 300-/400-level CSC course; any 300-/400-level MAT course",
      "with at most 2.0 FCEs from APM or MAT or STA courses, and at least 1.5 FCEs from 400-level CSC, BCB, or ECE courses.");
    const core = "CSC428H1 CSC401H1 CSC413H1 CSC301H1 CSC302H1 MAT301H1 MAT315H1 MAT334H1 MAT344H1";
    expect(evaluate(core + " CSC309H1 CSC420H1")).toMatchObject({ earnedCredits: 5.5, metClauses: 3 });
    expect(evaluate(core + " CSC309H1 CSC311H1").metClauses).toBe(2);
    expect(evaluate(core + " MAT367H1 CSC420H1").metClauses).toBe(2);
  });
});

describe("optional substitutions", () => {
  it("requires approval only for the capped St. George route, alongside the named list cap (ERMIN0797)", () => {
    const { evaluate } = page("4.0 credits are required, including at least 1.0 credit at the 300 level or above.",
      "First Year: CIN101H5 and a further 0.5 credit in CIN at the 200 level.",
      "Higher Years: 3.0 credits from any remaining CIN courses at the 200 level or above, VCC205H5, VCC334H5.",
      "Notes:", "1. A maximum of 1.0 credit may be taken from: DRE350H5, DRE352H5, FRE393H5.",
      "3. A maximum of 0.5 credit may be taken from Cinema courses at St. George and departmental approval is required.");
    const first = "CIN101H5 CIN201H5";
    const core = first + " CIN301Y5 CIN312Y5";
    expect(evaluate(first + " CIN301Y1 CIN312Y1 CIN320H1 CIN321H1", ["2.3"]).earnedCredits).toBe(1.5);
    expect(evaluate(core + " DRE350H5 DRE352H5").percent).toBe(100);
    expect(evaluate(first + " CIN301Y5 CIN320H5 DRE350H5 DRE352H5 FRE393H5").earnedCredits).toBe(3.5);
    expect(evaluate(core + " CIN320H5 CIN321H1").clauses["2.3"]?.status).toBe("unknown");
    expect(evaluate(core + " CIN320H5 CIN321H1", ["2.3"]).percent).toBe(100);
    expect(evaluate(core + " CIN320H5 CIN321H5").percent).toBe(100);
  });

  it("fills remaining credits from either group with at most one approved cognate credit (ASMIN2750)", () => {
    const { evaluate } = page("4.0 credits including at least 1.0 credit at the 300+ level, with a maximum of 1.0 credit at the 100-level. " +
      "Up to 1.0 credit may be chosen from approved courses offered by other departments (see list of Cognate Courses).",
      "1. CRE201H1", "2. At least 1.0 credit from Group A – Forms of Creativity: CRE210H1, CRE350Y1, CRE370H1.",
      "3. At least 1.0 credit from Group B – Social Contexts and Interpretation: CRE209H1, CRE235H1, CRE247H1.",
      "4. Up to 1.0 credit from Cognate Courses: SMC219Y1, SMC229H1, or another creativity-themed course approved by the program coordinator.");
    const core = "CRE201H1 CRE350Y1 CRE209H1 CRE235H1";
    expect(evaluate(core).earnedCredits).toBe(2.5);
    expect(evaluate(core + " CRE370H1 CRE247H1 SMC229H1").percent).toBe(100);
    expect(evaluate(core + " CRE370H1 CRE247H1 CRE210H1").percent).toBe(100);
    expect(evaluate(core + " SMC219Y1 SMC229H1").earnedCredits).toBe(3.5);
    expect(evaluate("CRE201H1 CRE350Y1 CRE370H1 CRE210H1 CRE209H1 SMC219Y1").percent).toBeLessThan(100);
    expect(evaluate(core + " CRE370H1", ["0.4"]).earnedCredits).toBe(4);
  });

  it("keeps the grade condition on an archived group alternative (ASMIN2741 in 2020-21)", () => {
    const { evaluate } = page("4.0 FCE including at least 1.0 FCE at the 300+level. Up to 1.0 FCE may be chosen " +
      "from approved courses offered by other departments (see list of Cognate Courses).",
      "1. At least 1.0 FCE from Group A – Creative Expression: VIC350Y1, VIC479Y1. Students who achieve at least 77% in the Vic One course VIC191Y1 may count that course toward the Minor and use it to fulfill this requirement.",
      "2. At least 1.0 FCE from Group B – Social Contexts and Interpretation: VIC223Y1, VIC320Y1.",
      "3. Up to 1.0 FCE from Cognate Courses: SMC219Y1, SMC229H1");
    const core = "VIC223Y1 VIC350Y1 SMC219Y1";
    expect(evaluate(core + " VIC191Y1").earnedCredits).toBe(3);
    expect(evaluate(core + " VIC479Y1").percent).toBe(100);
  });
});
