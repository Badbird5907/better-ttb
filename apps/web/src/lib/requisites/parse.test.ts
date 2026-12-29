import { describe, expect, it } from "vitest";

import {
  collectCourseCodes,
  isGroupNode,
  type ReqNode,
} from "./ast";
import { extractCourseCodes, parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function courseLeaves(node: ReqNode | null): Extract<ReqNode, { type: "course" }>[] {
  const leaves: Extract<ReqNode, { type: "course" }>[] = [];

  const walk = (current: ReqNode): void => {
    if (current.type === "course") {
      leaves.push(current);
      return;
    }

    if (isGroupNode(current)) {
      current.children.forEach(walk);
    }
  };

  if (node) {
    walk(node);
  }

  return leaves;
}

function findNode(
  node: ReqNode | null,
  predicate: (candidate: ReqNode) => boolean,
): ReqNode | null {
  if (!node) {
    return null;
  }

  if (predicate(node)) {
    return node;
  }

  if (isGroupNode(node)) {
    for (const child of node.children) {
      const found = findNode(child, predicate);

      if (found) {
        return found;
      }
    }
  }

  return null;
}

/** Compact form of a tree, e.g. `all(A, any(B>=70, C))`. */
function outline(node: ReqNode | null): string {
  if (!node) return "none";
  if (node.type === "course") {
    return node.minGrade === undefined ? node.code : `${node.code}>=${node.minGrade}`;
  }
  if (node.type === "credits") return `credits[${node.raw}]`;
  if (node.type === "text") return `text[${node.text}]`;
  const label = { and: "all", or: "any", nOf: `${node.type === "nOf" ? node.n : ""}of` }[node.type];
  return `${label}(${node.children.map(outline).join(", ")})`;
}

describe("parseRequisite", () => {
  it.each([
    ["AER210H1 or MIE312H1", "any(AER210H1, MIE312H1)"],
    ["ANT204H1 or ANT205H1 or ANT207H1", "any(ANT204H1, ANT205H1, ANT207H1)"],
    [
      "ECE241H1 and ECE231H1 or ECE253H1 and ECE360H1",
      "any(all(ECE241H1, ECE231H1), all(ECE253H1, ECE360H1))",
    ],
    [
      "(ECE331H1 or ECE334H1 or ECE354H1) and (ECE335H1 or ECE350H1)",
      "all(any(ECE331H1, ECE334H1, ECE354H1), any(ECE335H1, ECE350H1))",
    ],
    [
      "MIE286H1, or (MIE236H1/ECE302H1 and MIE237H1)",
      "any(MIE286H1, all(any(MIE236H1, ECE302H1), MIE237H1))",
    ],
  ])("respects written alternatives in %s", (raw, expected) => {
    const result = parseRequisite(raw);
    expect(result.confidence).toBe("full");
    expect(outline(result.root)).toBe(expected);
  });

  it.each([
    "MAT294H1 or equivalent",
    "MAT294H1 or permission of the instructor",
  ])("leaves the non-course alternative uncertain in %s", (raw) => {
    const result = parseRequisite(raw);
    expect(result.confidence).toBe("partial");
    expect(evaluateReq(result.root, {})).toBe("unknown");
    expect(evaluateReq(result.root, { MAT294H1: null })).toBe("met");
  });

  it("keeps a final waiver outside all the course groups in MIE368H1", () => {
    const { root } = parseRequisite(
      "MIE237H1/MIE286H1, MIE262H1/MIE376H1, MIE263H1/STA347H1, or permission of the instructor",
    );
    expect(evaluateReq(root, {})).toBe("unknown");
    expect(evaluateReq(root, { MIE237H1: null, MIE376H1: null, STA347H1: null })).toBe("met");
  });

  it("keeps a total mandatory across slash alternatives, even with zero-width spaces", () => {
    const result = parseRequisite("Completion of 14.0 credits including ENV221H1/\u200bENV222H1");
    expect(outline(result.root)).toBe("all(credits[14.0 credits], any(ENV221H1, ENV222H1))");
    expect(evaluateReq(result.root, { ENV222H1: null })).toBe("unmet");
  });

  it("requires each HMB310H1 choice independently", () => {
    const result = parseRequisite(
      "Completion of 9.0 credits including one of HMB200H1/ PSY290H1, one of HMB265H1/ BIO260H1, and one of BIO230H1/ BIO255H1",
    );
    expect(outline(result.root)).toBe(
      "all(credits[9.0 credits], 1of(any(HMB200H1, PSY290H1)), 1of(any(HMB265H1, BIO260H1)), 1of(any(BIO230H1, BIO255H1)))",
    );
  });

  it("counts half courses in an explicit credit list", () => {
    const { root } = parseRequisite("1.0 credit from: CRI205H1, CRI210H1, CRI225H1");
    expect(outline(root)).toBe("2of(CRI205H1, CRI210H1, CRI225H1)");
    expect(evaluateReq(root, { CRI210H1: null })).toBe("unmet");
    expect(evaluateReq(root, { CRI210H1: null, CRI205H1: null })).toBe("met");
  });

  it("counts both named pools and the overall total independently in IRW432Y1", () => {
    const { root } = parseRequisite(
      "14.0 credits including 1.0 credit from IRE260H1, IRE244H1, IRW220H1, IRW240H1, PHL295H1 and 1.0 credit from IRE342H1, IRE379H1, IRW300H1, IRW410H1, IRW420H1",
    );
    expect(outline(root)).toBe(
      "all(credits[14.0 credits], 2of(IRE260H1, IRE244H1, IRW220H1, IRW240H1, PHL295H1), 2of(IRE342H1, IRE379H1, IRW300H1, IRW410H1, IRW420H1))",
    );
  });

  it("keeps alternatives outside a bracketed credit list", () => {
    const { root, confidence } = parseRequisite("(1.0 credit from LIN228H1, LIN229H1, COG250Y1)/CSC148H1");
    expect(confidence).toBe("full");
    expect(evaluateReq(root, { CSC148H1: null })).toBe("met");
    expect(evaluateReq(root, { COG250Y1: null })).toBe("met");
    expect(evaluateReq(root, { LIN228H1: null })).toBe("unmet");
  });

  it("keeps alternatives outside a credit list that is only partly readable", () => {
    const { root, confidence } = parseRequisite(
      "[1.0 credit from LIN228H1, LIN229H1, COG250Y1 (with permission)] or CSC148H1",
    );
    expect(confidence).toBe("partial");
    expect(evaluateReq(root, { CSC148H1: null })).toBe("met");
    expect(evaluateReq(root, { COG250Y1: null })).toBe("unknown");
    expect(evaluateReq(root, {})).toBe("unmet");
  });

  it("does not allow one slash option to bypass a credit minimum", () => {
    const { root } = parseRequisite("HIS208Y1 or 1.0 credit from HIS241H1/ HIS242H1/ HIS244H1");
    expect(evaluateReq(root, { HIS208Y1: null })).toBe("met");
    expect(evaluateReq(root, { HIS242H1: null })).toBe("unmet");
    expect(evaluateReq(root, { HIS241H1: null, HIS244H1: null })).toBe("met");
  });

  it("adds up credits when a list mixes half and full courses", () => {
    const { root, confidence } = parseRequisite("1.0 credit from LIN228H1, LIN229H1, COG250Y1");
    expect(confidence).toBe("full");
    expect(evaluateReq(root, { COG250Y1: null })).toBe("met");
    expect(evaluateReq(root, { LIN228H1: null, LIN229H1: null })).toBe("met");
    expect(evaluateReq(root, { LIN228H1: null })).toBe("unmet");
  });

  it("checks a credit total but leaves the coordinator's permission to the student", () => {
    const { root, confidence } = parseRequisite(
      "Completion of 14.0 credits and permission of Program Coordinator.",
    );
    expect(confidence).toBe("partial");
    expect(evaluateReq(root, {})).toBe("unmet");
    const fourteenCredits = Object.fromEntries(
      Array.from({ length: 14 }, (_, index) => [`HIS${101 + index}Y1`, null]),
    );
    expect(evaluateReq(root, fourteenCredits)).toBe("unknown");
  });

  it("normalizes irregular course typography without guessing missing suffixes", () => {
    expect(extractCourseCodes(
      "<p>POL 478H1 (<em>Data Management and Visualization for Political Scientists</em>), offered in Fall 2022 and 2023, and Winter 2025</p>",
    )).toEqual(["POL478H1"]);
    expect(outline(parseRequisite("APS105H1/Aps106H1").root)).toBe("any(APS105H1, APS106H1)");
    expect(extractCourseCodes("CIV312 or equivalent")).toEqual([]);
  });

  it("parses a course OR free-text fallback as partial", () => {
    const result = parseRequisite("<p>CSC108H1/ (equivalent programming experience)</p>");

    expect(result.root?.type).toBe("or");
    expect(result.confidence).toBe("partial");

    const or = result.root as Extract<ReqNode, { type: "or" }>;
    expect(or.children.some((child) => child.type === "course")).toBe(true);
    expect(or.children.some((child) => child.type === "text")).toBe(true);
    expect(courseLeaves(result.root)[0]?.code).toBe("CSC108H1");
  });

  it("parses OR of two courses plus text without HTML", () => {
    const result = parseRequisite(
      "CSC108H1/CSC120H1/(equivalent programming experience)",
    );

    expect(result.root?.type).toBe("or");
    const codes = courseLeaves(result.root).map((leaf) => leaf.code);
    expect(codes).toEqual(["CSC108H1", "CSC120H1"]);

    const or = result.root as Extract<ReqNode, { type: "or" }>;
    expect(or.children.some((child) => child.type === "text")).toBe(true);
  });

  it("treats empty, null and undefined as no requirement", () => {
    for (const input of ["", null, undefined]) {
      const result = parseRequisite(input);
      expect(result.root).toBeNull();
      expect(result.confidence).toBe("full");
      expect(result.notes).toEqual([]);
      expect(result.courseCodes).toEqual([]);
    }
  });

  it("parses prefix grade form into course nodes with minGrade", () => {
    const result = parseRequisite(
      "<p>60% or higher in CSC148H1/ 60% or higher in CSC148H5/ 60% or higher in CSCA48H3/ 60% or higher in CSC111H1</p>",
    );

    expect(result.root?.type).toBe("or");
    const leaves = courseLeaves(result.root);
    expect(leaves).toHaveLength(4);
    expect(leaves.every((leaf) => leaf.minGrade === 60)).toBe(true);
    expect(leaves.map((leaf) => leaf.code)).toEqual([
      "CSC148H1",
      "CSC148H5",
      "CSCA48H3",
      "CSC111H1",
    ]);
  });

  it("parses nested grouped prefix grades", () => {
    const result = parseRequisite(
      "<p>(60% or higher in CSC148H1/ 60% or higher in CSC148H5/ 60% or higher in CSCA48H3; 60% or higher in CSC165H1/ 60% or higher in MAT102H5/ 60% or higher in CSCA67H3/ 60% or higher in MATA67H3)/ 60% or higher in CSC111H1.</p>",
    );

    expect(result.confidence).toBe("full");
    expect(result.root?.type).toBe("or");

    const or = result.root as Extract<ReqNode, { type: "or" }>;
    // One branch is the AND group, the other is CSC111H1.
    expect(or.children.some((child) => child.type === "and")).toBe(true);
    expect(
      or.children.some(
        (child) => child.type === "course" && child.code === "CSC111H1",
      ),
    ).toBe(true);

    const leaves = courseLeaves(result.root);
    expect(leaves.every((leaf) => leaf.minGrade === 60)).toBe(true);
  });

  it("parses AND of two OR groups", () => {
    const result = parseRequisite(
      "CSC209H1/ CSC209H5/ CSCB09H3; CSC258H1/ CSC258H5/ CSCB58H3",
    );

    expect(result.root?.type).toBe("and");
    const and = result.root as Extract<ReqNode, { type: "and" }>;
    expect(and.children).toHaveLength(2);
    expect(and.children.every((child) => child.type === "or")).toBe(true);
  });

  it("parses the MAT237Y1 nested monster without error", () => {
    const result = parseRequisite(
      "<p>[MAT133Y1/ (MAT135H1, MAT136H1)/ (MAT135H5, MAT136H5)/ (MATA30H3/ MATA31H3, MATA36H3), MAT138H1/ MAT102H5/ MAT246H1]/ MAT137Y1/ MAT137Y5/ (MAT137H5, MAT139H5)/ (MATA30H3/ MATA31H3, MATA37H3)/ MAT157Y1/ MAT157Y5/ (MAT157H5, MAT159H5), MAT223H1/ MATA22H3/ MATA23H3/ MAT240H1/ MAT240H5</p>",
    );

    expect(result.confidence).toBe("full");
    expect(result.root?.type).toBe("and");
    expect(result.courseCodes).toContain("MAT133Y1");
    expect(result.courseCodes).toContain("MAT240H5");
  });

  it("parses grade suffix form with minGrade", () => {
    const result = parseRequisite(
      "MAT221H1(80%)/MAT223H1/MAT223H5/ MATA22H3/ MATA23H3/ MAT240H1/MAT240H5",
    );

    expect(result.root?.type).toBe("or");
    const mat221 = courseLeaves(result.root).find((leaf) => leaf.code === "MAT221H1");
    expect(mat221?.minGrade).toBe(80);
  });

  it("parses the ECO/MAT grade group monster", () => {
    const result = parseRequisite(
      "<p>(ECO101H1(63%), ECO102H1(63%))/ ECO105Y1(80%)/ ECO100Y5(67%)/ (ECO101H5(63%), ECO102H5(63%))/ (MGEA02H3 (67%), MGEA06H3 (67%)); MAT133Y1/ (MAT130H1/ MAT135H1, MAT136H1)/ MAT137Y1/ MAT157Y1</p>",
    );

    expect(result.root?.type).toBe("and");
    const and = result.root as Extract<ReqNode, { type: "and" }>;
    expect(and.children).toHaveLength(2);
    expect(and.children.every((child) => child.type === "or")).toBe(true);

    const mgea02 = courseLeaves(result.root).find((leaf) => leaf.code === "MGEA02H3");
    expect(mgea02?.minGrade).toBe(67);
  });

  it("parses single credits leaves as full confidence", () => {
    const single = parseRequisite("<p>0.5 credit in CSC</p>");
    expect(single.root?.type).toBe("credits");
    expect(single.confidence).toBe("full");

    const level = parseRequisite("<p>1.5 credits of 300+ level CSC courses.</p>");
    expect(level.root?.type).toBe("credits");
    expect(level.confidence).toBe("full");
  });

  it("captures a trailing Note while keeping the credits leaf", () => {
    const result = parseRequisite(
      "<p>14.0 credits including 1.5 credits in 300+ level CSC courses.</p> <p>Note: individual projects may have additional prerequisite requirements set by the supervising faculty member.</p>",
    );

    expect(result.root?.type).toBe("credits");
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]).toContain("individual projects");
  });

  it("falls back to non-full confidence for prose requirements", () => {
    const calculus = parseRequisite("High school level calculus");
    expect(calculus.confidence).toBe("none");

    const env = parseRequisite(
      "10.0 credits, including 3.0 ENV credits in the student's environmental program completed before ENV440H1 is taken, and an application.",
    );
    expect(env.confidence).not.toBe("full");
  });

  it("parses the AST425Y1 two-of quantifier list", () => {
    const result = parseRequisite(
      "<p>AST320H1, two of AST325H1/ AST326Y1, PHY324H1, PHY350H1, PHY354H1, PHY356H1, PHY357H1, PHY358H1, PHY407H1/ PHY408H1, PHY450H1, JPE395H1</p>",
    );

    const nOf = findNode(result.root, (node) => node.type === "nOf") as
      | Extract<ReqNode, { type: "nOf" }>
      | null;
    expect(nOf?.n).toBe(2);
    expect(result.courseCodes).toContain("JPE395H1");
  });

  it("parses CSC384H1 with notes and an engineering audience paragraph", () => {
    const result = parseRequisite(
      '<p>CSC263H1/ CSC265H1/ CSC263H5/ CSCB63H3, STA237H1/ STA247H1/ STA255H1/ STA257H1/ STAB57H3/ STAB52H3. Notes: students enrolled in ASMAJ1446A who have completed at least 9.0 credits may substitute CSC111H1/ (CSC148H1, CSC165H1/ (MAT148H1, MAT149H1)/ MAT137Y1) for CSC263H1 and STA220H1/ PSY201H1 for STA237H1.</p> <p><strong>Prerequisite for Applied Science and Engineering students:</strong> <a href="https://engineering.calendar.utoronto.ca/course/ECE345H1">ECE345H1</a>/ <a href="https://engineering.calendar.utoronto.ca/course/ECE358H1">ECE358H1</a>, <a href="https://engineering.calendar.utoronto.ca/course/MIE236H1">MIE236H1</a></p>',
    );

    // The Arts & Science list, or the list written for Engineering students.
    expect(result.root?.type).toBe("or");
    const [main, engineering] = (result.root as Extract<ReqNode, { type: "or" }>).children as Extract<
      ReqNode,
      { type: "and" }
    >[];
    expect(main?.children).toHaveLength(2);
    expect(main?.children.every((child) => child.type === "or")).toBe(true);
    expect(engineering?.label).toBe(
      "Prerequisite for Applied Science and Engineering students",
    );

    expect(result.notes).toHaveLength(2);
    expect(result.courseCodes).toContain("ECE345H1");
    expect(result.courseCodes).toContain("CSC111H1");
  });

  it("parses PSL300H1 with credits relating to an OR list", () => {
    const result = parseRequisite(
      "<p>BIO130H1; CHM136H1/ CHM151Y1; and 1.0 credit from any of the following: MAT135H1, MAT136H1, MAT137Y1, MAT157Y1, PHY131H1, PHY132H1, PHY151H1, PHY152H1</p>",
    );

    expect(result.root?.type).toBe("and");

    // The 8 "following" courses should appear as one choice, never an AND of all 8.
    const followingCodes = [
      "MAT135H1",
      "MAT136H1",
      "MAT137Y1",
      "MAT157Y1",
      "PHY131H1",
      "PHY132H1",
      "PHY151H1",
      "PHY152H1",
    ];
    const choice = findNode(result.root, (node) => {
      if (node.type !== "nOf") {
        return false;
      }

      const codes = courseLeaves(node).map((leaf) => leaf.code);
      return followingCodes.every((code) => codes.includes(code));
    });

    expect(choice).not.toBeNull();
    followingCodes.forEach((code) => expect(result.courseCodes).toContain(code));
  });

  it("extracts exclusion codes and captures a NOTE with entity decoding", () => {
    const html =
      "<p><span><span>CSC369H5, CSCC69H3. </span></span>NOTE: Students not enrolled in the Computer Science Major or Specialist program at A&amp;S, UTM, or UTSC... are limited to a maximum of 1.5 credits in 300-/400-level CSC/ECE courses.</p>";

    expect(extractCourseCodes(html)).toEqual(["CSC369H5", "CSCC69H3"]);

    const result = parseRequisite(html);
    expect(result.notes.length).toBeGreaterThanOrEqual(1);
    expect(result.notes.join(" ")).toContain("A&S");
  });

  it("handles malformed and garbage input safely", () => {
    const unbalanced = parseRequisite("<p>CSC108H1/ (CSC148H1");
    expect(unbalanced.confidence).toBe("none");
    expect(unbalanced.courseCodes).toEqual(["CSC108H1", "CSC148H1"]);

    const garbage = parseRequisite("<div><<<>>>");
    expect(garbage.courseCodes).toEqual([]);
    expect(() => parseRequisite("<div><<<>>>")).not.toThrow();
  });

  it("memoizes identical input", () => {
    const input = "<p>CSC108H1</p>";
    expect(parseRequisite(input)).toBe(parseRequisite(input));
  });

  it("collects course codes from the AST via helper", () => {
    const result = parseRequisite("CSC108H1/ CSC148H1");
    expect(collectCourseCodes(result.root)).toEqual(["CSC108H1", "CSC148H1"]);
  });

  describe("grades written before the courses they cover", () => {
    // Copied from the catalog, including the zero-width spaces after some slashes.
    const CSC311H1 =
      "<p>CSC207H1/ CSC207H5/ CSCB07H3; MAT235H1/ MAT235Y1/\u200b MAT237Y1/\u200b MAT257Y1/ (minimum of 77% in MAT130H1/ MAT135H1 and MAT136H1)/ (minimum of 73% in MAT148H1/ minimum of 67% in MAT158H1 and minimum of 73% in MAT149H1/ minimum of 67% in MAT159H1)/ minimum of 73% in MAT137Y1/ minimum of 67% in MAT157Y1; MAT223H1/ MAT240H1; STA237H1/ STA247H1/ STA255H1/ STA257H1</p>";

    it("parses CSC311H1 in full", () => {
      const result = parseRequisite(CSC311H1);

      expect(result.confidence).toBe("full");
      expect(outline(result.root)).toBe(
        "all(" +
          "any(CSC207H1, CSC207H5, CSCB07H3), " +
          "any(MAT235H1, MAT235Y1, MAT237Y1, MAT257Y1, " +
          "all(any(MAT130H1>=77, MAT135H1>=77), MAT136H1>=77), " +
          "all(any(MAT148H1>=73, MAT158H1>=67), any(MAT149H1>=73, MAT159H1>=67)), " +
          "MAT137Y1>=73, MAT157Y1>=67), " +
          "any(MAT223H1, MAT240H1), " +
          "any(STA237H1, STA247H1, STA255H1, STA257H1))",
      );
    });

    it("checks CSC311H1 against completed courses", () => {
      const { root } = parseRequisite(CSC311H1);
      const others = { CSC207H1: 80, MAT223H1: 80, STA237H1: 80 };

      expect(evaluateReq(root, { ...others, MAT137Y1: 73 })).toBe("met");
      expect(evaluateReq(root, { ...others, MAT137Y1: 72 })).toBe("unmet");
      expect(evaluateReq(root, { ...others, MAT135H1: 77, MAT136H1: 77 })).toBe("met");
      expect(evaluateReq(root, { ...others, MAT135H1: 90, MAT136H1: 76 })).toBe("unmet");
    });

    it.each([
      [
        "a bracketed group (CSC258H1)",
        "(60% or higher in (CSC148H1/ CSC148H5), 60% or higher in (CSC165H1/ CSC240H1))/ 60% or higher in CSC111H1",
        "any(all(any(CSC148H1>=60, CSC148H5>=60), any(CSC165H1>=60, CSC240H1>=60)), CSC111H1>=60)",
      ],
      [
        "a list, up to the next comma (CSB434H1)",
        "Minimum 75% in MAT136H1/ (MAT148H1, MAT149H1)/ MAT138H1, and minimum 75% in BIO271H1/ PSL300H1",
        "all(any(MAT136H1>=75, all(MAT148H1>=75, MAT149H1>=75), MAT138H1>=75), any(BIO271H1>=75, PSL300H1>=75))",
      ],
      [
        "only its own course when the options differ (CSC265H1)",
        "minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5, MAT377H1/ STA237H1)",
        "any(CSC240H1>=70, all(any(CSC236H1>=85, CSC236H5>=85), any(MAT377H1, STA237H1)))",
      ],
      [
        "a bare percentage (MAT347Y1)",
        "MAT257Y1/(85% in MAT247H1/MAT247H5)",
        "any(MAT257Y1, MAT247H1>=85, MAT247H5>=85)",
      ],
      [
        "but not a grade the course already states",
        "minimum of 70% in MAT223H1/ MAT221H1 (80%)",
        "any(MAT223H1>=70, MAT221H1>=80)",
      ],
    ])("covers %s", (_name, text, expected) => {
      const result = parseRequisite(text);

      expect(outline(result.root)).toBe(expected);
      expect(result.confidence).toBe("full");
    });

    it("shares a minimum across written alternatives", () => {
      const { root } = parseRequisite("70% in CSC148H1 or CSC240H1");
      expect(evaluateReq(root, { CSC240H1: 69 })).toBe("unmet");
      expect(evaluateReq(root, { CSC240H1: 70 })).toBe("met");
      expect(evaluateReq(root, { CSC240H1: null })).toBe("unknown");
    });

    it("starts a new grade scope at the next explicit minimum", () => {
      const { root } = parseRequisite(
        "70% in CSC148H1 or CSC240H1 or 80% in CSC165H1 or CSC236H1",
      );
      expect(evaluateReq(root, { CSC240H1: 69 })).toBe("unmet");
      expect(evaluateReq(root, { CSC240H1: 70 })).toBe("met");
      expect(evaluateReq(root, { CSC165H1: 79 })).toBe("unmet");
      expect(evaluateReq(root, { CSC236H1: 79 })).toBe("unmet");
      expect(evaluateReq(root, { CSC236H1: 80 })).toBe("met");
    });

    it("leaves a grade that isn't about a course as text", () => {
      const result = parseRequisite("DRM101Y1; minimum 70% in required courses");

      expect(outline(result.root)).toBe(
        "all(DRM101Y1, text[minimum 70% in required courses])",
      );
    });
  });

  it("drops an 'and' that directly joins two requirements", () => {
    const result = parseRequisite("ECO374H1/ ECO375H1 and ECO372H1");

    expect(outline(result.root)).toBe("all(any(ECO374H1, ECO375H1), ECO372H1)");
    expect(result.confidence).toBe("full");
  });

  it("keeps a course after ', and' out of a 'one of' list", () => {
    const result = parseRequisite("one of BIO230H1/ BIO255H1, and PSL300H1");

    const oneOf = findNode(result.root, (node) => node.type === "nOf");
    expect(collectCourseCodes(oneOf)).toEqual(["BIO230H1", "BIO255H1"]);
    expect(collectCourseCodes(result.root)).toContain("PSL300H1");
  });
});

it.each([", or ", " or "])("counts an enumerating %s as a separate option", (join) => {
  const result = parseRequisite("two of CSC108H1, CSC148H1" + join + "CSC165H1");
  expect(result.confidence).toBe("full");
  expect(evaluateReq(result.root, { CSC148H1: null, CSC165H1: null })).toBe("met");
  expect(evaluateReq(result.root, { CSC165H1: null })).toBe("unmet");
});

it("keeps grouped alternatives as one option in a counted requirement", () => {
  const { root } = parseRequisite("two of CSC108H1, (CSC148H1 or CSC165H1), or CSC207H1");
  expect(evaluateReq(root, { CSC148H1: null, CSC165H1: null })).toBe("unmet");
  expect(evaluateReq(root, { CSC148H1: null, CSC207H1: null })).toBe("met");
});
