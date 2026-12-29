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
