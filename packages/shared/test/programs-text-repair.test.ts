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
