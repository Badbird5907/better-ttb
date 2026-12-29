import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src/programs";

function page(...lines: string[]) {
  const completion = parseCompletionRequirements(lines.map((line) => `<p>${line}</p>`).join(""));
  const program = { id: "ASMAJ0000", completion } as DegreeProgram;
  const evaluate = (codes: string, checks: string[] = []) => evaluateProgram(
    program, Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])), new Set(checks),
  );
  return { ...completion, evaluate };
}

describe("amounts qualified by the surrounding words", () => {
  it("counts a further credit in any of the listed subjects (ASMAJ0506)", () => {
    const { evaluate } = page("A further 1.0 LIN/JAL/JFL/JLP/JLS credit at the 300+ level");
    expect(evaluate("LIN301H1 JLP315H1")).toMatchObject({ metClauses: 1, earnedCredits: 1 });
    expect(evaluate("LIN101H1 JLP315H1").metClauses).toBe(0);
  });

  it("keeps a long department name and its amount checkable (ASMIN0151)", () => {
    const { evaluate } = page("1.0 Department for the Study of Religion credit at the 300+ level",
      "1.5 additional Department for the Study of Religion credits");
    expect(evaluate("HIS301H1")).toMatchObject({ metClauses: 0, totalClauses: 2 });
    expect(evaluate("", ["0.0", "0.1"]).earnedCredits).toBe(2.5);
  });

  it("allows any combination of math and physics, but keeps the chemistry pair (ASSPE2340)", () => {
    const { evaluate } = page("BIO120H1, BIO130H1, (CHM135H1, CHM136H1)/ CHM151Y1, and 1.0 credit from any combination of " +
      "(MAT130H1/ MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1/ MAT137Y1), PHY131H1/ PHY151H1, PHY132H1/ PHY152H1 (see NOTE 1)");
    const core = "BIO120H1 BIO130H1 CHM135H1 MAT135H1";
    expect(evaluate(core + " CHM136H1 PHY131H1")).toMatchObject({ metClauses: 1, earnedCredits: 3 });
    expect(evaluate(core + " PHY131H1").metClauses).toBe(0);
    expect(evaluate(core + " CHM136H1").metClauses).toBe(0);
  });

  it("applies a closing level minimum to the stream choices (ASMAJ1446B)", () => {
    const { evaluate } = page("BIO220H1 and 1.5 credits from Cognition and the Brain stream courses: " +
      "COG341H1 / PSY210H1 / PSY260H1 / PSY312H1 1.0 credit must be at the 300-level");
    expect(evaluate("BIO220H1 COG341H1 PSY312H1 PSY210H1").metClauses).toBe(1);
    expect(evaluate("BIO220H1 COG341H1 PSY260H1 PSY210H1").metClauses).toBe(0);
  });

  it("shares the required choice with its note (ASSPE2573)", () => {
    const { evaluate } = page("PCL382H1 at least one 0.5 credit from PCL367H1 or PCL368H1 (see NOTE 2)",
      "Notes:", "<ol><li>At least 0.5 credit from PCL367H1 or PCL368H1 is required for the program, " +
      "however if desired the alternative course can be taken as a program elective.</li></ol>");
    expect(evaluate("PCL382H1 PCL367H1")).toMatchObject({ metClauses: 2, earnedCredits: 1 });
    expect(evaluate("PCL382H1").metClauses).toBe(0);
  });

  it("limits supervised study without demanding it (SCMAJ1160)", () => {
    const { evaluate } = page("Additional credits in Psychology at the B-level or higher (2.5 credits) " +
      "Of the 2.5 credits, at least 1.0 credit must be at the C-level. Supervised study " +
      "[PSYB90H3 or PSYC90H3 or PSYC93H3] or thesis [PSYD98Y3] courses may be used to fulfill a maximum of 0.5 credit.");
    const core = "PSYB10H3 PSYB20H3 PSYC10H3";
    expect(evaluate(core + " PSYC20H3 PSYB30H3")).toMatchObject({ metClauses: 1, earnedCredits: 2.5 });
    expect(evaluate(core + " PSYC90H3 PSYC93H3").metClauses).toBe(0);
    expect(evaluate(core + " PSYB30H3 PSYB40H3").metClauses).toBe(0);
  });
});
