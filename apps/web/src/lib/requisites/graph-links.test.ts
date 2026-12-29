import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { collectCourseCodes, type ReqNode } from "./ast";
import { buildRequisiteGraph, isRuledOut } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

// Texts are quoted from the 2026-27 calendars, with the course they belong to.

interface Texts {
  prereq?: string;
  coreq?: string;
  recprep?: string;
  excludes?: string;
}

function graphOf(courses: Record<string, Texts>) {
  return buildRequisiteGraph(
    Object.entries(courses).map(
      ([code, { prereq, coreq, recprep, excludes }]) =>
        ({
          code,
          sectionCode: "F",
          cmCourseInfo: {
            prerequisitesText: prereq ?? null,
            corequisitesText: coreq ?? null,
            recommendedPreparation: recprep ?? null,
            exclusionsText: excludes ?? null,
          },
        }) as unknown as Course,
    ),
  );
}

const status = (raw: string, done: string) =>
  evaluateReq(
    parseRequisite(raw).root,
    Object.fromEntries(done.split(" ").filter(Boolean).map((code) => [code, null])),
  );

describe("prerequisites written without a campus digit", () => {
  it.each([
    ["MATB24H3", "MATA22H3 or MAT240H", ["MAT240H1", "MAT240H5"]],
    ["BIOC34H3", "BIOB34H3 or NROB60H3 or BIO271H", ["BIO271H1", "BIO271H5"]],
    ["MATC01H3", "[MATA36H3 or MATA37H3] and [MATB24H3 or MAT224H]", ["MATA37H3 MAT224H1", "MATA37H3 MAT224H5"]],
    [
      "MATB41H3",
      "[MATA22H3 or MATA23H3 or MAT223H] and [[MATA36H3 or MATA37H3] or [MAT137H5 and MAT139H5] or [MAT157H5 and MAT159H5]]",
      ["MAT223H1 MATA37H3", "MAT223H5 MAT137H5 MAT139H5"],
    ],
  ])("accepts the course at either other campus for %s", (_course, raw, enough) => {
    for (const done of enough) expect(status(raw, done)).toBe("met");
    expect(status(raw, "")).toBe("unmet");
  });

  it("takes the campus of the courses beside it when they agree", () => {
    const psychology = "PSY320H5 or PSY321H5 or PSY324H5 or PSY325H or PSY327H5"; // PSY424H5
    expect(status(psychology, "PSY325H5")).toBe("met");
    expect(status(psychology, "PSY325H1")).toBe("unmet");

    const physiology = "BIO230H1/(BIO240H1, BIO241H1)/BIO255H1, BCH210H1/BCH242Y1, PSL300H1, PSL301H"; // PSL372H1
    expect(status(physiology, "BIO230H1 BCH210H1 PSL300H1 PSL301H1")).toBe("met");
    expect(status(physiology, "BIO230H1 BCH210H1 PSL300H1")).toBe("unmet");
  });

  it("does not guess without a full code beside it, or inside a sentence", () => {
    expect(collectCourseCodes(parseRequisite("ANT100Y or ANT101H").root)).toEqual([]);
    const advice = "MAT136H1/ MAT149H1/ MAT137Y1/ MAT159H1/ MAT157Y recommended"; // PHY132H1
    expect(parseRequisite(advice, { kind: "coreq" }).courseCodes).not.toContain("MAT157Y1");
  });
});

describe("links between courses", () => {
  const sources = (code: string, texts: Texts, kind = "prereq") =>
    (graphOf({ [code]: texts }).edgesTo.get(code) ?? [])
      .filter((edge) => edge.kind === kind)
      .map((edge) => edge.from);

  it("links a credit list to every course on it", () => {
    // ANT410H5
    const anthropology =
      "ANT200H5 and ANT201H5 and 1.0 credits from (ANT300H5 or ANT310H5 or ANT312H5 or ANT313H5 or ANT316H5)";
    expect(sources("ANT410H5", { prereq: anthropology })).toEqual([
      "ANT200H5", "ANT201H5", "ANT300H5", "ANT310H5", "ANT312H5", "ANT313H5", "ANT316H5",
    ]);
    const graph = graphOf({ ANT410H5: { prereq: anthropology }, ANT300H5: {} });
    expect(graph.edgesFrom.get("ANT300H5")?.map((edge) => edge.to)).toEqual(["ANT410H5"]);
  });

  it.each([
    [
      "MUN368H1",
      "10.0 credits, including 1.0 credit from MUN200H1/ MUN210H1/ MUN201H1/ MUN220H1/ MUN221H1 completed before MUN368H1 is taken, and an application/interview.",
      ["MUN200H1", "MUN210H1", "MUN201H1", "MUN220H1", "MUN221H1"],
    ],
    ["MGY470H1", "BCH311H1/ MGY311Y1 (Note: CSB349H1 is acceptable with permission of the instructor)", ["BCH311H1", "MGY311Y1", "CSB349H1"]],
    // The closing bracket is missing in the calendar.
    [
      "PSY430H5",
      "(PSY220H5 or PSY230H5) and 1.0 credit from (PSY311H5 or PSY320H5 or PSY333H5",
      ["PSY220H5", "PSY230H5", "PSY311H5", "PSY320H5", "PSY333H5"],
    ],
  ])("links every course %s names around wording that needs a check", (code, prereq, expected) => {
    expect(sources(code, { prereq })).toEqual(expected);
  });

  it("links recommended courses from a mixed list", () => {
    const recprep = "POL101Y1/ 1.0 credit from POL101H1, POL106H1, POL107H1 or POL109H1/ MUN105Y1/ (MUN101H1, MUN102H1)"; // MUN221H1
    expect(sources("MUN221H1", { recprep }, "recprep")).toEqual([
      "POL101Y1", "POL101H1", "POL106H1", "POL107H1", "POL109H1", "MUN105Y1", "MUN101H1", "MUN102H1",
    ]);
  });

  it.each([
    ["HPS316H1", "1.0 HPS/ HIS credit. HPS202H1/HPS205H1/HPS220H1 would be especially useful.", ["HPS202H1", "HPS205H1", "HPS220H1"]],
    [
      "CSB280H1",
      "Students should familiarize themselves with basic summary and statistical analyses. Preferably, EEB125H1 or GGR274H1",
      ["EEB125H1", "GGR274H1"],
    ],
    [
      "EDS325H5",
      "Open to all students, but the completion of EDS100H5 or other EDS courses or experience that has directly supported an understanding of teaching and learning are recommended but not required.",
      ["EDS100H5"],
    ],
    [
      "MGEA02H3",
      "Completion of Grade 12 Calculus is strongly recommended. It is also recommended that MATA34H3 (or equivalents) be taken simultaneously with MGEA02H3 and MGEA06H3.",
      ["MATA34H3"],
    ],
    [
      "MAT158H1",
      "Preparing for University Math (PUMP) Level. Students may also want to take MAT138H1 concurrently with MAT158H1.",
      ["MAT138H1"],
    ],
  ])("links the courses %s recommends in a sentence", (code, recprep, expected) => {
    expect(sources(code, { recprep }, "recprep")).toEqual(expected);
  });

  it("does not link MIE523H1 to the course its prerequisites only recommend", () => {
    const prereq = "MIE231H1/MIE236H1/MIE286H1 or equivalent required; MIE237H1 or equivalent recommended";
    expect(sources("MIE523H1", { prereq })).toEqual(["MIE231H1", "MIE236H1", "MIE286H1"]);
  });

  it("keeps the minimum grade of each course", () => {
    const graph = graphOf({ CSC207H1: { prereq: "60% or higher in CSC148H1/ 60% or higher in CSC111H1" } });
    expect(graph.edgesTo.get("CSC207H1")?.map((edge) => [edge.from, edge.minGrade])).toEqual([
      ["CSC148H1", 60],
      ["CSC111H1", 60],
    ]);
  });

  it("does not link courses that are ruled out, retired or only compared with", () => {
    expect(
      sources("ESS245H1", { prereq: "1.0 credit from first-year math, or physics courses except MAT193H1, PHY196H1" }),
    ).toEqual([]);
    expect(
      sources("BIO360H5", {
        prereq:
          "BIO259H5 or STA215H5 *STA215H5 will no longer be accepted as an appropriate prerequisite course AFTER 2022-2023 Academic year.",
      }),
    ).toEqual(["BIO259H5"]);
    expect(
      sources("BIOD95H3", {
        prereq:
          "Satisfactory completion of 12.5 credits. In order to be eligible for BIOD95H3, with the same instructor as BIOD98Y3 or BIOD99Y3, the student and instructor must provide a plan that goes beyond the work of those courses.",
      }),
    ).toEqual([]);
  });
});

describe("isRuledOut", () => {
  const ruledOut = (courses: Record<string, Texts>, code: string, ...taken: string[]) =>
    isRuledOut(graphOf(courses), code, new Set(taken));

  it("rules out the same course at another campus, whichever of the two says so", () => {
    const courses = {
      ANTA01H3: { excludes: "ANT100Y, ANT101H" },
      ANT100Y1: {},
      ANT101H5: {},
    };
    expect(ruledOut(courses, "ANTA01H3", "ANT100Y1")).toBe(true);
    expect(ruledOut(courses, "ANT100Y1", "ANTA01H3")).toBe(true);
    expect(ruledOut(courses, "ANTA01H3", "ANT101H5")).toBe(true);
    expect(ruledOut(courses, "ANTA01H3", "ANT102H5")).toBe(false);
  });

  it("turns a whole subject into an exclusion and its exceptions into allowed courses", () => {
    const allowed = "PHY196H1/ PHY197H1/ PHY198H1/ PHY199H1";
    const courses = {
      PHY100H1: { excludes: `Any PHY course taken previously or concurrently (except ${allowed}/ PHY202H1/ PHY205H1/ PHY207H1)` },
      PHY202H1: { excludes: `Any PHY course taken previously or concurrently (except ${allowed}/ PHY100H1/ PHY205H1/ PHY207H1).` },
      PHY131H1: {},
    };
    expect(ruledOut(courses, "PHY202H1", "PHY100H1")).toBe(false);
    expect(ruledOut(courses, "PHY100H1", "PHY202H1")).toBe(false);
    expect(ruledOut(courses, "PHY202H1", "PHY131H1")).toBe(true);
    // Only a course taken before it counts.
    expect(ruledOut(courses, "PHY131H1", "PHY202H1")).toBe(false);
    expect(ruledOut(courses, "PHY202H1", "MAT137Y1")).toBe(false);
  });

  it("allows a later course that builds on the one excluding it", () => {
    const systems = {
      CSC209H1: { excludes: "CSC369H1, CSC469H1, CSC209H5, CSC369H5, CSC469H5, CSCB09H3, CSCC69H3" },
      CSC369H1: { prereq: "CSC209H1/ CSC209H5/ CSCB09H3; CSC258H1/ CSC258H5/ CSCB58H3" },
      CSC469H1: { prereq: "CSC369H1/ CSC369H5/ CSCC69H3" },
    };
    expect(ruledOut(systems, "CSC469H1", "CSC209H1")).toBe(false);
    expect(ruledOut(systems, "CSC369H1", "CSC209H1")).toBe(false);
    expect(ruledOut(systems, "CSC209H1", "CSC469H1")).toBe(true);
    expect(ruledOut(systems, "CSC209H5", "CSC209H1")).toBe(true);

    const spanish = {
      SPA101H1: { excludes: "Any one year of Spanish from Grade 10 to 12, SPA100Y1, SPA102H1, SPA201H1, SPA202H1, SPA305H1" },
      SPA102H1: { prereq: "SPA101H1 or Spanish placement test" },
      SPA201H1: { prereq: "SPA102H1, SPA100Y1, or Spanish placement test" },
      SPA202H1: { prereq: "SPA201H1 or Spanish placement test" },
      SPA305H1: {},
    };
    for (const later of ["SPA102H1", "SPA201H1", "SPA202H1"]) {
      expect(ruledOut(spanish, later, "SPA101H1")).toBe(false);
    }
    // Heritage speakers start here instead.
    expect(ruledOut(spanish, "SPA305H1", "SPA101H1")).toBe(true);
  });

  it("still rules out an overlap whose link runs through an unrelated course", () => {
    const proofs = {
      MAT102H5: { excludes: "CSC110Y5 or MAT138H1 or MAT246H1 or CSC165H1 or CSCA67H3" },
      MAT240H5: { prereq: "(65% in MAT102H5) or MAT157H5 or MAT157Y1" },
      MAT246H1: { prereq: "MAT137Y1 / MAT137Y5, MAT223H1/ MAT240H1/ MAT240H5" },
    };
    expect(ruledOut(proofs, "MAT246H1", "MAT102H5")).toBe(true);
  });

  it("only applies an order when the calendar gives one", () => {
    const courses = {
      STA130H1: { excludes: "Any of STA220H1/ STA255H1/ STA238H1/ ECO220Y1 taken previously or concurrently" },
      STA238H1: {},
      CSCA08H3: {
        excludes:
          "CSCA20H3, CSC108H. CSCA08H3 may not be taken after or concurrently with CSCA48H3. CSC110H cannot be taken after or concurrently with CSC111H.",
      },
      CSCA48H3: {},
      CSC108H1: {},
      CSC111H1: {},
    };
    expect(ruledOut(courses, "STA130H1", "STA238H1")).toBe(true);
    expect(ruledOut(courses, "STA238H1", "STA130H1")).toBe(false);
    expect(ruledOut(courses, "CSCA08H3", "CSCA48H3")).toBe(true);
    expect(ruledOut(courses, "CSCA48H3", "CSCA08H3")).toBe(false);
    expect(ruledOut(courses, "CSC108H1", "CSCA08H3")).toBe(true);
    expect(ruledOut(courses, "CSCA08H3", "CSC111H1")).toBe(false);
  });

  it("needs both halves of a pair before ruling a course out", () => {
    const courses = {
      BCH242Y1: { excludes: "BCH210H1 and BCH311H1, [CHM361H5 (UTM) and CHM362H5 (UTM)], CHMB62H3 (UTSC)" },
      BCH210H1: {},
      BCH311H1: {},
    };
    expect(ruledOut(courses, "BCH242Y1", "BCH210H1", "BCH311H1")).toBe(true);
    expect(ruledOut(courses, "BCH242Y1", "CHM361H5")).toBe(false);
    expect(ruledOut(courses, "BCH242Y1", "CHMB62H3")).toBe(true);
    expect(ruledOut(courses, "BCH311H1", "BCH242Y1")).toBe(false);
    expect(ruledOut(courses, "BCH311H1", "BCH242Y1", "BCH210H1")).toBe(true);
  });

  it("counts a credit amount across its list", () => {
    const courses = {
      ECO220Y5: {
        excludes: "ECO220Y1 or [1.0 credit from (STA218H5 or MGT218H5) or STA220H5 or STA221H5 or STA256H5]",
      },
    };
    expect(ruledOut(courses, "ECO220Y5", "STA220H5")).toBe(false);
    expect(ruledOut(courses, "ECO220Y5", "STA220H5", "STA221H5")).toBe(true);
  });

  it("does not rule out a topics course when only one topic or term overlaps", () => {
    const courses = {
      ANT453H1: { excludes: "ANT484H1 (Anthropology through the Novel), offered in Winters 2023 and 2025." },
      ANT484H1: {},
      COPB33H3: { excludes: "COPB31H3 (if taken Fall 2020 or earlier)" },
      BIO419H5: { excludes: "BIO484H5 (Fall 2018) or MGY420H1" },
    };
    expect(ruledOut(courses, "ANT453H1", "ANT484H1")).toBe(false);
    expect(ruledOut(courses, "ANT484H1", "ANT453H1")).toBe(false);
    expect(ruledOut(courses, "COPB33H3", "COPB31H3")).toBe(false);
    expect(ruledOut(courses, "BIO419H5", "BIO484H5")).toBe(false);
    expect(ruledOut(courses, "BIO419H5", "MGY420H1")).toBe(true);
  });
});

describe("a course named in its own exclusions", () => {
  it("is never on its own list", () => {
    const graph = graphOf({
      BIOB99H3: { excludes: "BIOB99H3 may not be taken after or concurrently with BIOD95H3, BIOD98Y3 or BIOD99Y3." },
    });
    const listed = (node: ReqNode) => collectCourseCodes(node);
    expect(graph.nodes.get("BIOB99H3")?.exclusions.flatMap(({ rule }) => listed(rule))).toEqual([
      "BIOD95H3", "BIOD98Y3", "BIOD99Y3",
    ]);
  });
});
