import { describe, expect, it } from "vitest";

import type { RequisiteKind } from "./ast";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function status(text: string, transcript: string, kind?: RequisiteKind) {
  const completed = transcript.split(" ").filter(Boolean).map((entry) => {
    const [code, mark] = entry.split(":");
    return [code, mark ? Number(mark) : null];
  });
  return evaluateReq(parseRequisite(text, { kind }).root, Object.fromEntries(completed));
}

describe("brackets around parallel options", () => {
  it.each([
    ["PHY254H1", "PHY131H1/ PHY151H1, (MAT148H1, MAT149H1)/ MAT137Y1)/ (MAT158H1, MAT159H1)/ MAT157Y1",
      "PHY151H1 MAT137Y1", "MAT137Y1"],
    ["ECO225H5", "((ECO101H5 (63%) and ECO102H5 (63%)) and (MAT133Y5 (63%) or (MAT135H5 and MAT136H5))",
      "ECO101H5:63 ECO102H5:63 MAT135H5 MAT136H5", "ECO101H5:62 ECO102H5:63 MAT133Y5:90"],
    ["ECO439H1", "(ECO372H1(70%)/ ECO374H1(70%)) OR (ECO200Y1(80%), (ECO220Y1(80%)/ECO227Y1(80%))",
      "ECO372H1:70", "ECO200Y1:90"],
    ["POLD89H3", "[[POLB80H3 and POLB81H3] or ESTB01H3]] and [2.0 credits at the C-level in any courses]",
      "ESTB01H3 POLC32H3 POLC36H3 POLC52H3 PPGC67H3", "POLB80H3 POLB81H3"],
  ])("keeps the required groups and marks for %s", (_course, text, enough, short) => {
    expect(status(text, enough)).toBe("met");
    expect(status(text, short)).toBe("unmet");
  });

  it("keeps the instructor exception confined to AST221H5's physics pair", () => {
    const text = "[MAT135H5 and MAT136H5) or (MAT137H5 and MAT139H5) or MAT137Y5] and [PHY146H5 and PHY147H5 " +
      "(Exceptions for PHY136H5 and PHY137H5 may be made with consultation of the course instructor)].";
    expect(status(text, "MAT135H5 MAT136H5 PHY146H5 PHY147H5")).toBe("met");
    expect(status(text, "MAT137Y5 PHY136H5 PHY137H5")).toBe("unknown");
    expect(status(text, "PHY146H5 PHY147H5")).toBe("unmet");
  });

  it("keeps FREB11H3 outside FREC11H3's equivalence", () => {
    const text = "[[FREB01H3 and FREB02H3] or equivalent]] and FREB11H3";
    expect(status(text, "FREB01H3 FREB02H3 FREB11H3")).toBe("met");
    expect(status(text, "FREB01H3 FREB02H3")).toBe("unmet");
    expect(status(text, "FREB11H3")).toBe("unknown");
  });

  it("accepts the journalism route to MDSC37H3 independently of program credits", () => {
    const text = "[MDSA10H3 and MDSB32H3] or [JOUA01H3 and JOUA02H3]] or " +
      "[4.5 credits from the Major (Joint) program in New Media Studies Group I and Group II courses]";
    expect(status(text, "JOUA01H3 JOUA02H3")).toBe("met");
    expect(status(text, "JOUA01H3")).toBe("unmet");
  });

  it.each([
    ["SOCB05H3", "[SOCA05H3 or (SOCA03Y3)] and enrolment in a Sociology program] or " +
      "[any 4.0 credits and enrolment in the Minor Critical Migration Studies]", "SOCA05H3", ""],
    ["MATD95H3", "[1.5 credits at the C-level in MAT courses] and permission of the Supervisor of Studies] " +
      "and [a CPGA of at least 3.0 or enrolment in a Mathematics Subject POSt]", "MATC01H3 MATC02H3 MATC03H3", ""],
    ["MDSB20H3", "[Enrolment in the Major program in Media and Communication Studies and [MDSA10H3 or (MDSA01H3)] " +
      "and MDSA11H3 or [Enrolment in the Minor Program in Media Studies and MDSA11H3 and [MDSA13H3 or (MDSA02H3)] ]",
      "MDSA11H3 MDSA13H3", "MDSA10H3 MDSA13H3"],
    ["MDSB31H3", "Enrolment in the Major program in Media and Communication Studies and MDSA11H3 and [MDSA13H3 or (MDSA02H3)]]",
      "MDSA11H3 MDSA13H3", "MDSA13H3"],
    ["MDSC22H3", "[Enrolment in the Major program in Media and Communication Studies and 3.0 credits at the MDS B-level] " +
      "or [Enrolment in the Minor program in Media Studies and 2.0 credits at the MDS B-level",
      "MDSB01Y3 MDSB02Y3", "MDSB01Y3"],
  ])("holds %s back when every route is short, leaving enrolment or permission open", (_course, text, enough, short) => {
    expect(status(text, short)).toBe("unmet");
    expect(status(text, enough)).toBe("unknown");
  });
});
