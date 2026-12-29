import { describe, expect, it } from "vitest";

import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function status(raw: string, courses: string, kind: "prereq" | "recprep" = "prereq") {
  const done = Object.fromEntries(courses.split(" ").filter(Boolean).map((course) => {
    const [code, grade] = course.split(":");
    return [code, grade ? Number(grade) : null];
  }));
  return evaluateReq(parseRequisite(raw, { kind }).root, done);
}

const credits = (count: number) => Array.from({ length: count }, (_, index) => `ZZZ${101 + index}Y1`).join(" ");

describe("credit amounts with other conditions", () => {
  it("leaves CSE499H1's core group for review and still checks the course and total", () => {
    const raw = "CSE240H1, at least 1.0 credit from the CSES Core Group at the 300+ level.";
    expect(status(raw, "CSE240H1 CSE340H1 CSE341H1 CSE342H1")).toBe("unknown");
    expect(status(raw, "CSE340H1 CSE341H1")).toBe("unmet");
    expect(status(raw, "CSE240H1")).toBe("unmet");
  });

  it("keeps VST410Y5's program membership open while requiring 8.0 more credits", () => {
    const raw =
      "Minimum of 5.5 credits in DVS program courses and 8.0 additional credits and minimum CGPA 2.5 and permission of internship coordinator";
    const art = "FAH101H5 VCC101H5 VCC201Y5 FAH202Y5 FAS232Y5 FAH301Y5 VCC302Y5";
    expect(status(raw, `${art} ${credits(8)}`)).toBe("unknown");
    expect(status(raw, `${art} ${credits(7)}`)).toBe("unmet");
    expect(parseRequisite(raw).confidence).toBe("partial");
  });

  it("still checks a subject when only the average needs review", () => {
    // CLT451Y1
    const raw = "at least 2.0 CLT credits with a B+ average.";
    expect(status(raw, "CLT201Y1 CLT202Y1")).toBe("unknown");
    expect(status(raw, credits(2))).toBe("unmet");
  });

  it("keeps BIOC99H3's credit minimum without making 'have' a separate condition", () => {
    const raw =
      "(1) Enrolment in a UTSC Major or Specialist Subject POSt offered by Biological Sciences and (2) completion of all second year core program requirements and (3) have at least 8.0 credits";
    expect(parseRequisite(raw).root).toMatchObject({
      type: "and",
      children: [{ type: "text" }, { type: "text" }, { type: "credits", raw: "at least 8.0 credits" }],
    });
    expect(status(raw, credits(8))).toBe("unknown");
    expect(status(raw, credits(7))).toBe("unmet");
  });
});

describe("choices inside credit lists", () => {
  it("keeps ESS363H1's bracketed calculus choice inside its slash list", () => {
    const raw =
      "8.0 credits including JEG100H1/ESS223H1/ESS262H1/ESS261H1 and 1.0 credit from: PHY131H1/ PHY132H1/ CHM135H1/ CHM136H1/ (MAT130H1/ MAT135H1)/ MAT136H1";
    const geology = `JEG100H1 ${credits(7)}`;
    expect(status(raw, `${geology} MAT130H1 MAT135H1`)).toBe("unknown");
    expect(status(raw, `${geology} MAT135H1 MAT136H1`)).toBe("met");
    expect(status(raw, `${geology} PHY131H1 PHY132H1`)).toBe("met");
    expect(status(raw, `${geology} MAT135H1`)).toBe("unmet");
    const calculus = "1.0 credit from: (MAT130H1/ MAT135H1)/ MAT136H1";
    expect(status(calculus, "MAT136H1")).toBe("unmet");
    expect(status(calculus, "MAT130H1 MAT135H1")).toBe("unknown");
  });

  it("reads PSY430H5's list through the last course despite the missing closing bracket", () => {
    const raw =
      "(PSY220H5 or PSY230H5) and 1.0 credit from (PSY311H5 or PSY320H5 or PSY321H5 or PSY324H5 or PSY325H5 or PSY327H5 or PSY331H5 or PSY333H5";
    expect(status(raw, "PSY220H5 PSY311H5 PSY333H5")).toBe("met");
    expect(status(raw, "PSY220H5 PSY311H5 PSY312H5")).toBe("unmet");
    expect(status(raw, "PSY311H5 PSY333H5")).toBe("unmet");
    expect(status(`${raw} or`, "PSY220H5 PSY311H5 PSY333H5")).toBe("unknown");
  });

  it("counts GGR432H1's repeated course once", () => {
    const raw = "1.0 credit from GGR221H1, GGR251H1, GGR343H1, GGR324H1, GGR343H1, JPA331H1, ANT341H1";
    expect(status(raw, "GGR343H1", "recprep")).toBe("unmet");
    expect(status(raw, "GGR343H1 ANT341H1", "recprep")).toBe("met");
  });

  it("keeps MUN221H1's two lists separate from each other and the intervening options", () => {
    const raw =
      "POL101Y1/ 1.0 credit from POL101H1, POL106H1, POL107H1 or POL109H1/ MUN105Y1/ (MUN101H1, MUN102H1)/ TRN160Y1/ TRN161Y1/ 1.0 credit from VIC181H1, VIC183H1, VIC184H1 or VIC185H1";
    for (const done of ["POL101H1 POL109H1", "MUN105Y1", "MUN101H1 MUN102H1", "VIC181H1 VIC185H1"]) {
      expect(status(raw, done, "recprep")).toBe("met");
    }
    expect(status(raw, "POL101H1 VIC181H1", "recprep")).toBe("unmet");
    expect(status(raw, "POL101H1 MUN101H1", "recprep")).toBe("unmet");
  });

  it("counts SOCB60H3's nested pair only together and preserves the enrolment alternative", () => {
    const raw =
      "[Completion of 1.0 credit from the following courses: [SOCA05H3 or [(SOCA01H3) and (SOCA02H3)] or (SOCA03Y3)], ANTA02H3, GGRA02H3, GASA01H3/HISA06H3, GASA02H3, HISA04H3, or HISA05H3] or [any 4.0 credits and enrolment in the Minor in Critical Migration Studies]";
    for (const done of ["SOCA01H3 SOCA02H3", "SOCA03Y3", "SOCA05H3 SOCA03Y3", "SOCA05H3 ANTA02H3", "ANTA02H3 GGRA02H3"]) {
      expect(status(raw, done)).toBe("met");
    }
    expect(status(raw, "SOCA05H3")).toBe("unmet");
    expect(status(raw, "SOCA01H3 ANTA02H3")).toBe("unmet");
    expect(status(raw, "GASA01H3 HISA06H3")).toBe("unknown");
    expect(status(raw, credits(4))).toBe("unknown");
    expect(status(raw, credits(3))).toBe("unmet");
  });
});
