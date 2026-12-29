import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, isRuledOut } from "./graph";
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

describe("course sequences and links", () => {
  function graphOf(texts: Record<string, { prereq?: string; excludes?: string }>) {
    return buildRequisiteGraph(
      Object.entries(texts).map(([code, { prereq, excludes }]) => ({
        code,
        sectionCode: "F",
        cmCourseInfo: { prerequisitesText: prereq, exclusionsText: excludes },
      }) as unknown as Course),
    );
  }

  it.each([
    ["MATD10H3", "Typically, this will require that the student has completed courses such as: "],
    ["MATD11H3", "Typically this will require that the student has completed courses such as "],
  ])("links the usual preparation for %s without treating it as sufficient", (code, lead) => {
    const prereq =
      "Permission from the instructor is required. " + lead +
      "MATC01H3 and MATC34H3 and [(MATC35H3) or MATC37H3] and [MATC15H3 or MATD02H3] but, depending on the topics covered, the instructor may specify alternative course requirements.";
    const graph = graphOf({ [code]: { prereq } });
    expect(graph.edgesFrom.get("MATD02H3")).toEqual([{ from: "MATD02H3", to: code, kind: "prereq" }]);
    expect(graph.edgesTo.get(code)).toHaveLength(6);
    expect(status(prereq, "MATC01H3 MATC34H3 MATC35H3 MATD02H3")).toBe("unknown");
    expect(status(prereq, "")).toBe("unknown");
  });

  it("lets FSL375H1 build on the 300-level credits it requests", () => {
    const graph = graphOf({
      FSL320H1: { excludes: "FSL321Y1, FSL322H1, FSL375Y1, FSL375H1, FSL 400-level courses." },
      FSL322H1: {
        prereq: "FSL320H1 or placement in FSL322H1 based on the results of the French Placement Test.",
        excludes: "FSL321Y1, FSL375Y1, FSL375H1, any FSL 400-level course",
      },
      FSL375H1: {
        prereq: "1.0 credit in FSL at the 300-level or placement in FSL420H1 based on the results of the French Placement Test",
        excludes: "FSL375Y1, FSL415H1, FSL442H1, FSL443H1, FSL472H1, FSL473H1, FSL475H1.",
      },
    });
    for (const earlier of ["FSL320H1", "FSL322H1"]) {
      expect(isRuledOut(graph, "FSL375H1", new Set([earlier]))).toBe(false);
      expect(isRuledOut(graph, earlier, new Set(["FSL375H1"]))).toBe(true);
    }
    expect(isRuledOut(graph, "FSL375H1", new Set(["FSL320H1", "FSL322H1"]))).toBe(false);
    expect(isRuledOut(graph, "FSL375H1", new Set(["FSL375Y1"]))).toBe(true);
  });

  it("keeps cross-campus overlaps even when the earlier course fits a credit pool", () => {
    const graph = graphOf({
      POLB56H3: { excludes: "(POLB50Y3), (POL214Y), POL214H" },
      POL214H1: {
        prereq: "4.0 credits, or 1.0 credit in POL/ JPA/ JPF/ JPI/ JPR/ JPS/ JRA courses",
        excludes: "POL214Y1/POL214Y5/POL215H5/POL216H5/POL224H1/POL224Y1/POLB50Y3",
      },
    });
    expect(isRuledOut(graph, "POL214H1", new Set(["POLB56H3"]))).toBe(true);
  });

  it("follows a same-campus prerequisite through the intervening course", () => {
    const graph = graphOf({
      FSL405H5: { excludes: "FRE280Y5 or FRE282H5 or FRE283H5 or FRE382H5 or FRE383H5" },
      FSL406H5: { prereq: "FSL405H5 or the equivalent as determined by the department's French Placement Test." },
      FRE382H5: { prereq: "FRE282H5 or a minimum grade of 77% in FSL406H5", excludes: "FSL420H1 or FSL422H1" },
      FRE383H5: { prereq: "FRE283H5 or FSL406H5", excludes: "FSL420H1 or FSL422H1" },
      MAT244H5: { excludes: "MAT322H5 or MAT244H1 or MAT267H1 or MATB44H3" },
      MAT264H5: { prereq: "(MAT244H5 or MAT244H1 or MAT267H1 or MATB44H3) and MAT102H5" },
      MAT322H5: {
        prereq: "MAT102H5 and (MAT139H5 or MAT159H5) and (MAT223H5 or MAT240H5) and MAT264H5",
        excludes: "MAT388H5 (Fall 2019 or Fall 2020) or MATC58H3",
      },
    });
    for (const [earlier, later] of [["FSL405H5", "FRE382H5"], ["FSL405H5", "FRE383H5"], ["MAT244H5", "MAT322H5"]] as const) {
      expect(isRuledOut(graph, later, new Set([earlier]))).toBe(false);
      expect(isRuledOut(graph, earlier, new Set([later]))).toBe(true);
    }
    expect(isRuledOut(graph, "MAT244H1", new Set(["MAT244H5"]))).toBe(true);
  });
});

describe("missing closing brackets after a full-year alternative", () => {
  const calculus = "(MAT148H1 (55%), MAT149H1 (55%)/ MAT137Y1(55%))/ (MAT158H1 (55%), MAT159H1 (55%)/ MAT157Y1(55%)";

  it("accepts either full-year calculus course at the end of ECO206Y1's list", () => {
    const raw = `(ECO101H1(70%), ECO102H1(70%))/ ECO100Y5(70%); ${calculus}`;
    expect(status(raw, "ECO100Y5:70 MAT137Y1:55")).toBe("met");
    expect(status(raw, "ECO100Y5:70 MAT157Y1:55")).toBe("met");
    expect(status(raw, "ECO100Y5:70 MAT157Y1:54")).toBe("unmet");
    expect(status(raw, "ECO100Y5:70 MAT158H1:55")).toBe("unmet");
    expect(status(raw, "MAT157Y1:55")).toBe("unmet");
  });

  it("still requires the computer science course after ECO225H1's calculus choice", () => {
    const raw = `(ECO101H1(63%), ECO102H1(63%))/ ECO105Y1(80%); ${calculus}; CSC108H1/ CSC110Y1/ CSC148H1`;
    expect(status(raw, "ECO105Y1:80 MAT157Y1:55 CSC108H1")).toBe("met");
    expect(status(raw, "ECO105Y1:80 MAT158H1:55 MAT159H1:55 CSC148H1")).toBe("met");
    expect(status(raw, "ECO105Y1:80 MAT137Y1:55")).toBe("unmet");
    expect(status(raw, "ECO105Y1:80 MAT157Y1:55")).toBe("unmet");
  });
});
