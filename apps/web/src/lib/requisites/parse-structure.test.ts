import { describe, expect, it } from "vitest";

import type { ReqNode, RequisiteContext } from "./ast";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

/** Compact form of a tree, e.g. `all(A, any(B>=70, C))`. */
function outline(node: ReqNode | null): string {
  if (!node) return "none";
  if (node.type === "course") {
    return node.minGrade === undefined ? node.code : `${node.code}>=${node.minGrade}`;
  }
  if (node.type === "credits") return `credits[${node.raw}]`;
  if (node.type === "text") return `text[${node.text}]`;
  const name = { and: "all", or: "any", nOf: `${node.type === "nOf" ? node.n : ""}of` }[node.type];
  const label = node.type === "and" && node.label ? `${node.label}: ` : "";
  return `${name}(${label}${node.children.map(outline).join(", ")})`;
}

const tree = (raw: string, context?: RequisiteContext) => outline(parseRequisite(raw, context).root);

/** Checks a rule against courses written as "MAT137Y1" or "MAT137Y1:80". */
function status(raw: string, done: string, context?: RequisiteContext) {
  const completed = Object.fromEntries(
    done.split(" ").filter(Boolean).map((entry) => {
      const [code, grade] = entry.split(":");
      return [code!, grade ? Number(grade) : null];
    }),
  );
  return evaluateReq(parseRequisite(raw, context).root, completed);
}

const FOUR_CREDITS = "HIS101Y1 HIS102Y1 HIS103Y1 HIS104Y1";

describe("minimum grades", () => {
  // PSL452H1
  const secondParagraph =
    "<p>PSL300H1, PSL301H1</p> <p>A minimum grade of 75% is required in PSL300H1 and PSL301H1. If minimum grade has not been met students are advised to contact the Department of Physiology.</p>";

  it("applies the minimum in PSL452H1's second paragraph to both courses", () => {
    expect(status(secondParagraph, "PSL300H1:55 PSL301H1:55")).toBe("unmet");
    expect(status(secondParagraph, "PSL300H1:80 PSL301H1:55")).toBe("unmet");
    expect(status(secondParagraph, "PSL300H1:80 PSL301H1:80")).toBe("met");
    expect(parseRequisite(secondParagraph).notes).toEqual([
      "If minimum grade has not been met students are advised to contact the Department of Physiology.",
    ]);
  });

  it("keeps PSL445H1's permission option open when the 78% is missed", () => {
    const raw =
      "<p>PSL300H1, PSL301H1, CJH332H1 or permission of instructor</p> <p>A minimum grade of 78% is required in PSL300H1, PSL301H1 and CJH332H1.</p>";
    expect(status(raw, "PSL300H1:55 PSL301H1:55 CJH332H1:55")).toBe("unknown");
    expect(status(raw, "PSL300H1:80 PSL301H1:80 CJH332H1:80")).toBe("met");
  });

  it.each([
    ["CHM343H1", "CHM247H1/ CHM249H1 with a minimum grade of 68%", "any(CHM247H1>=68, CHM249H1>=68)"],
    ["CSC111H1", "CSC110Y1 (70% or higher)", "CSC110Y1>=70"],
    [
      "CSC240H1",
      "CSC110Y1 (with a minimum mark of at least 85%)/ CSC165H1 (with a minimum mark of at least 85%)",
      "any(CSC110Y1>=85, CSC165H1>=85)",
    ],
    [
      "CHM223H1",
      "CHM220H1 with a minimum grade of 63%/ CHM222H1/ MSE202H1, CHM228H1",
      "all(any(CHM220H1>=63, CHM222H1, MSE202H1), CHM228H1)",
    ],
    [
      "MAT149H1",
      "MAT148H1/ MAT135H1 (70% or higher)/ MAT130H1 (70% or higher)/ MAT158H1",
      "any(MAT148H1, MAT135H1>=70, MAT130H1>=70, MAT158H1)",
    ],
    [
      "CHMA12H3",
      "CHMA10H3 with a grade of 70% or higher and [MATA29H3 or MATA30H3]",
      "all(CHMA10H3>=70, any(MATA29H3, MATA30H3))",
    ],
    ["DRM300Y1", "Minimum 70% in required courses: DRM101Y1, DRM200Y1", "all(DRM101Y1>=70, DRM200Y1>=70)"],
  ])("reads the wording of %s", (_course, raw, expected) => {
    const result = parseRequisite(raw);
    expect(outline(result.root)).toBe(expected);
    expect(result.confidence).toBe("full");
  });

  // CHM211H5
  it("keeps CHM211H5's 60% on chemistry and off the calculus list after it", () => {
    const raw =
      "CHM110H5 and a minimum grade of 60% in CHM120H5 and [(MAT132H5 and MAT134H5) or (MAT135H5 and MAT136H5) or MAT134Y5]";
    expect(status(raw, "CHM110H5:70 CHM120H5:70 MAT135H5:55 MAT136H5:55")).toBe("met");
    expect(status(raw, "CHM110H5:70 CHM120H5:55 MAT135H5:90 MAT136H5:90")).toBe("unmet");
  });

  it("still carries a minimum through the list it introduces", () => {
    expect(tree("A minimum grade of 70% in MAT135H1 and MAT136H1")).toBe("all(MAT135H1>=70, MAT136H1>=70)");
  });
});

describe("and, or, slashes and brackets", () => {
  it.each([
    // [course, wording, courses that only satisfy one reading, courses that satisfy both, too little]
    ["CCT365H5", "CCT109H5 and CCT110H5 and CCT206H5 or CCT222H5", "CCT222H5", "CCT109H5 CCT110H5 CCT222H5", "CCT109H5"],
    [
      "MGEC51H3",
      "MGEB02H3 or [MGEB01H3 and MATA34H3 or MATA35H3 or MATA36H3 or MATA37H3]",
      "MATA35H3",
      "MGEB01H3 MATA35H3",
      "MATA34H3",
    ],
    ["HIS480H5", "HIS101H5 or HIS102H5 or HIS103H5 and HIS282H5.", "HIS101H5", "HIS101H5 HIS282H5", "HIS282H5"],
    [
      "IDSB01H3",
      "[MGEA01H3/(ECMA01H3) and MGEA05H3/(ECMA05H3)] or [MGEA02H3/(ECMA04H3) and MGEA06H3/(ECMA06H3)] and IDSA01H3",
      "MGEA01H3 MGEA05H3",
      "MGEA01H3 MGEA05H3 IDSA01H3",
      "IDSA01H3",
    ],
  ])("leaves %s to the student when the two readings differ", (_course, raw, one, both, tooLittle) => {
    expect(parseRequisite(raw).confidence).toBe("partial");
    expect(status(raw, one)).toBe("unknown");
    expect(status(raw, both)).toBe("met");
    expect(status(raw, tooLittle)).toBe("unmet");
  });

  it("keeps the Engineering reading of ECE334H1", () => {
    const result = parseRequisite("ECE241H1 and ECE231H1 or ECE253H1 and ECE360H1");
    expect(result.confidence).toBe("full");
    expect(outline(result.root)).toBe("any(all(ECE241H1, ECE231H1), all(ECE253H1, ECE360H1))");
  });

  // ECO200Y1
  it("accepts MAT137Y1 in ECO200Y1's misplaced calculus bracket", () => {
    const raw =
      "(ECO101H1(63%), ECO102H1(63%))/ ECO105Y1(80%); MAT133Y1/ (MAT130H1/ MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1/ MAT137Y1)/ (MAT158H1, MAT159H1/MAT157Y1)";
    const economics = "ECO101H1:80 ECO102H1:80";
    expect(status(raw, `${economics} MAT137Y1:80`)).toBe("met");
    expect(status(raw, `${economics} MAT157Y1:80`)).toBe("met");
    expect(status(raw, `${economics} MAT148H1:80 MAT149H1:80`)).toBe("met");
    expect(status(raw, `${economics} MAT148H1:80`)).toBe("unmet");
    expect(status(raw, `${economics} MAT149H1:80`)).toBe("unmet");
  });

  it("still reads a half course beside a half-course choice as both", () => {
    expect(tree("(CSC263H1, STA237H1/ STA247H1)")).toBe("all(CSC263H1, any(STA237H1, STA247H1))");
  });

  it.each([
    ["DRM254H1", "DRM101Y1 or any 4.0 credits", "DRM101Y1"],
    ["DRM254H1", "DRM101Y1 or any 4.0 credits", FOUR_CREDITS],
    ["ANTB64H3", "ANTA02H3 or any 2.0 credits", "ANTA02H3"],
    ["POL201H1", "4.0 credits, or 1.0 credit in POL/ JPA/ JPF courses", FOUR_CREDITS],
    ["POL201H1", "4.0 credits, or 1.0 credit in POL/ JPA/ JPF courses", "POL101Y1"],
    ["ENG202H1", "1.0 ENG credit or any 4.0 credits", FOUR_CREDITS],
  ])("accepts either side of %s's \"%s\" (%s)", (_course, raw, done) => {
    expect(status(raw, done)).toBe("met");
    expect(status(raw, "PHL100H1")).not.toBe("met");
  });

  it("lets an unreadable option stand beside FSL206H5 in FRE180H5", () => {
    const raw =
      "FSL206H5 or as determined by the department's French Placement Test. All students are required to complete the French Placement Test before enrolling in any FSL or FRE language course for the first time.";
    expect(status(raw, "FSL206H5")).toBe("met");
    expect(status(raw, "")).toBe("unknown");
    expect(parseRequisite(raw).notes).toHaveLength(1);
  });

  // PSL445H1
  it("reads a closing permission as an alternative to the whole list", () => {
    const raw = "PSL300H1, PSL301H1, CJH332H1 or permission of instructor";
    expect(tree(raw)).toBe("any(all(PSL300H1, PSL301H1, CJH332H1), text[permission of instructor])");
    expect(status(raw, "CJH332H1")).toBe("unknown");
  });

  it("only trusts \"A, B or C\" as a free choice when the wording says so", () => {
    // SPA201H1, then THRC21H3
    expect(status("SPA102H1, SPA100Y1, or Spanish placement test", "SPA102H1")).toBe("met");
    expect(status("THRA10H3 and one of [THRB20H3, THRB21H3, or THRB22H3]", "THRA10H3 THRB20H3")).toBe("met");
    // BMS422H1 could need the first two courses as well.
    const unclear =
      "BMS100H1. Students are also required to complete BMS110Y1, BMS331H1, BMS310Y1 or BMS421H1.";
    expect(status(unclear, "BMS100H1 BMS110Y1")).toBe("unknown");
    expect(status(unclear, "BMS100H1 BMS110Y1 BMS331H1 BMS421H1")).toBe("met");
    expect(status(unclear, "BMS100H1")).toBe("unmet");
  });

  it("accepts the listed option of MIE540H1 although the next one is missing", () => {
    expect(status("MIE231H1/MIE236H1, or", "MIE236H1")).toBe("met");
    expect(status("MIE231H1/MIE236H1, or", "")).toBe("unknown");
  });

  it("offers AMS410H1's other research course beside the ones it names, never beside the credits", () => {
    const raw = "10.0 credits and AMS300H1/ PCJ210H1/ MUN210H1 or another introductory research methods course.";
    const ten = `${FOUR_CREDITS} HIS105Y1 HIS106Y1 HIS107Y1 HIS108Y1 HIS109Y1 HIS110Y1`;
    expect(status(raw, `${ten} AMS300H1`)).toBe("met");
    expect(status(raw, ten)).toBe("unknown");
    expect(status(raw, "AMS300H1")).toBe("unmet");
    expect(status(raw, "")).toBe("unmet");
  });

  it("lets MIE515H1's equivalents stand in for any of its courses", () => {
    const raw = "MIE210H1,MIE312H1 and MIE313H1 (or equivalent courses).";
    expect(status(raw, "MIE210H1 MIE312H1 MIE313H1")).toBe("met");
    expect(status(raw, "MIE312H1 MIE313H1")).toBe("unknown");
  });

  it("keeps an \"and permission\" condition required", () => {
    expect(status("CSC148H1 and permission of the instructor", "CSC148H1")).toBe("unknown");
    expect(status("CSC148H1 and permission of the instructor", "")).toBe("unmet");
  });

  it("ends PHL340H1's \"one of\" list where a rule in prose follows", () => {
    const raw = "One of COG250Y1/PHL240H1, 7.5 courses (in any field) with at least 1.5 in philosophy";
    const enough = `${FOUR_CREDITS} PHL100Y1 PHL200Y1 PHL265H1`;
    expect(status(raw, `COG250Y1 ${enough}`)).toBe("met");
    expect(status(raw, "COG250Y1")).toBe("unmet");
    expect(status(raw, enough)).toBe("unmet");
    // BIO313H5
    expect(status("one of the following courses: BIO259H5 or PSY201H5 or equivalent", "PSY201H5")).toBe("met");
  });

  // PHL357H1
  it("reads PHL357H1's numbered options as alternatives", () => {
    const raw =
      "7.5 credits which include one of the following: (1) PHL255H1 and an additional 1.0 PHL credit, (2) 1.5 PHL credits and HPS250H1, or (3) 1.5 credits in BCH/ BIO/ CSB.";
    const enough = `${FOUR_CREDITS} HIS105Y1 HIS106Y1 HIS107Y1 HIS108Y1`;
    expect(status(raw, `PHL255H1 PHL200Y1 ${enough}`)).toBe("met");
    expect(status(raw, `PHL255H1 PHL201H1 ${enough}`)).toBe("unmet");
    expect(status(raw, `BIO120H1 BIO130H1 BIO220H1 ${enough}`)).toBe("met");
    expect(status(raw, "PHL255H1 PHL200Y1")).toBe("unmet");
  });
});

describe("stray characters", () => {
  it.each([
    [
      "PSYC70H3",
      "[PSYB06H3 or (PSYB07H3) or STAB22H3* or STAB23H3*] and PSYB70H3",
      "all(any(PSYB06H3, PSYB07H3, STAB22H3, STAB23H3), PSYB70H3)",
    ],
    ["MATA22H3", "CSCA67H3, (MATA67H3)", "any(CSCA67H3, MATA67H3)"],
    [
      "CSC236H5",
      "(60% or higher in CSC111H5)or((60% or higher inCSC148H5) and (60% or higher in MAT102H5))",
      "any(CSC111H5>=60, all(CSC148H5>=60, MAT102H5>=60))",
    ],
    ["BIO356H5", "(BIO208H5 and BIO209H5) or BIO210Y5Y", "any(all(BIO208H5, BIO209H5), BIO210Y5)"],
  ])("reads %s's %s", (_course, raw, expected) => {
    const result = parseRequisite(raw);
    expect(outline(result.root)).toBe(expected);
    expect(result.confidence).toBe("full");
  });

  it("accepts either Women and Gender Studies course for WGS380H1", () => {
    const raw = "WGS160Y1Y or WGS271Y1Y or 1.0 WGS credit";
    expect(status(raw, "WGS160Y1")).toBe("met");
    expect(status(raw, "WGS271Y1")).toBe("met");
    expect(status(raw, "PHL100Y1")).not.toBe("met");
  });

  it("does not read a second UTSC course in brackets as an old code", () => {
    // BIOD06H3: NROC34H3 is a different course from BIOC44H3.
    expect(tree("BIOC32H3 or BIOC44H3, (NROC34H3) or NROC64H3")).toBe(
      "all(any(BIOC32H3, BIOC44H3), any(NROC34H3, NROC64H3))",
    );
  });

  // STA347H1
  it("reads STA347H1's list although its \"(Note:\" holds more brackets", () => {
    const result = parseRequisite(
      "<p>STA247H1(70%)/ STA257H1; MAT223H1/ MAT240H1; (MAT235H1, MAT236H1)/ MAT237Y1 (Note: STA257H1, MAT223H1/ MAT240H1, MAT237Y1 are very strongly recommended)</p>",
    );
    expect(result.confidence).toBe("full");
    expect(outline(result.root)).toBe(
      "all(any(STA247H1>=70, STA257H1), any(MAT223H1, MAT240H1), any(all(MAT235H1, MAT236H1), MAT237Y1))",
    );
    expect(result.notes).toEqual([
      "Note: STA257H1, MAT223H1/ MAT240H1, MAT237Y1 are very strongly recommended",
    ]);
  });

  it("keeps BIOD21H3's corequisite when a note calls it recommended in advance", () => {
    const raw =
      "BIOC12H3 (Note: Although listed as a corequisite, it is recommended that BIOC12H3 be taken in advance of BIOD21H3.)";
    expect(tree(raw, { courseCode: "BIOD21H3", kind: "coreq" })).toBe("BIOC12H3");
  });
});

describe("advice, exceptions and later sentences", () => {
  it.each([
    [
      "CHM135H1",
      "coreq",
      "(MAT130H1/ MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1/ MAT137Y1) recommended but may be required for further Chemistry courses",
      "none",
    ],
    ["PHY151H1", "coreq", "MAT135H1/ MAT148H1/ MAT137Y1 (MAT148H1 recommended)", "any(MAT135H1, MAT148H1, MAT137Y1)"],
    ["MIE240H1", "prereq", "MIE242H1 recommended", "none"],
    [
      "STAC50H3",
      "prereq",
      "STAB57H3 or STA261H1. Students enrolled in the Minor program in Applied Statistics should take STAC53H3.",
      "any(STAB57H3, STA261H1)",
    ],
    [
      "ENG202H5",
      "prereq",
      "Open to students who have successfully completed at least 4.0 full credits. Students who do not meet the prerequisite but are enrolled in any 100-level ENG or DRE course (except ENG100H5) may petition the department in writing.",
      "credits[at least 4.0 full credits]",
    ],
    [
      "LIN104H5",
      "prereq",
      "This course has no prerequisites. It can be taken independently, before, or after LIN105H5.",
      "none",
    ],
  ] as const)("shows advice in %s's %s as a note", (_course, kind, raw, expected) => {
    const result = parseRequisite(raw, { kind });
    expect(outline(result.root)).toBe(expected);
    expect(result.confidence).toBe("full");
    expect(result.notes).toHaveLength(1);
  });

  it.each([
    ["CHM110H5", "Recommended Corequisite: (MAT132H5 and MAT134H5) or (MAT135H5 and MAT136H5) or MAT137Y5"],
    ["MGT420H5", "Highly Recommended: MGT421H5 and MGT422H5 and (MGT326H5 or MGT426H5) and MGT429H5"],
  ])("does not require %s's recommended corequisites", (courseCode, raw) => {
    const result = parseRequisite(raw, { courseCode, kind: "coreq" });
    expect(result.root).toBeNull();
    expect(result.notes).toEqual([raw]);
  });

  it("keeps MAT157H5's corequisite when only its term is recommended", () => {
    const raw = "MAT102H5 (strongly recommended in the Fall term for students taking MAT157H5 in their first year).";
    const context = { courseCode: "MAT157H5", kind: "coreq" } as const;
    expect(status(raw, "MAT102H5", context)).toBe("met");
    expect(status(raw, "", context)).toBe("unmet");
    expect(parseRequisite(raw, context).notes).toEqual([
      "MAT102H5 strongly recommended in the Fall term for students taking MAT157H5 in their first year",
    ]);
  });

  it("still lists the courses in recommended preparation", () => {
    expect(tree("MIE242H1 recommended", { kind: "recprep" })).toBe("MIE242H1");
  });

  it.each([
    [
      "CSCD95H3",
      "CSCD94H3 Enrolment procedures: Project supervisor's note of agreement must be presented to the Supervisor of Studies, who must issue permission for registration.",
      "CSCD94H3",
    ],
    [
      "BCH479H1",
      "<p>For BCH Majors: BCH340H1; BCH370H1</p> <p>For BCH Specialists: BCH340H1; BCH377H1</p> <p>Students in the BCH Majors and Specialists need to email the Department as well in order to enrol in this course.</p>",
      "BCH340H1 BCH370H1",
    ],
    [
      "VPHD42Y3",
      "1.0 credit at the C-level in art history. Students are advised that they must obtain consent from the supervising instructor before registering for these courses.",
      "VPHC49H3 VPHC52H3",
    ],
  ])("keeps the consent %s needs besides its courses", (_course, raw, done) => {
    expect(status(raw, done)).toBe("unknown");
    expect(status(raw, "")).toBe("unmet");
    expect(tree(raw)).toMatch(/text\[.*(Enrolment procedures|email the Department|obtain consent)/);
  });

  it("keeps a later sentence that restricts who can enrol", () => {
    // COPB59H3
    const raw = "COPB58H3/(COPB51H3). Restricted to students in the Arts and Science Co-op programs in Arts programs.";
    expect(status(raw, "COPB58H3")).toBe("unknown");
    expect(status(raw, "")).toBe("unmet");
  });

  it.each([
    [
      "ESS245H1",
      "1.0 credit from first-year math, or physics courses except MAT193H1, PHY196H1, PHY197H1",
      "MAT135H1 MAT136H1 PHY131H1 PHY132H1",
    ],
    ["PHLB99H3", "0.5 credit in PHL courses, excluding [PHLB50H3 and PHLB55H3]", "PHLA10H3"],
  ])("does not require the courses %s excludes", (_course, raw, done) => {
    expect(status(raw, done)).not.toBe("unmet");
    const excluded = raw.slice(raw.indexOf("exc")).match(/[A-Z]{3,4}\d+[HY]\d/g)!;
    for (const code of excluded) {
      expect(parseRequisite(raw).ruleCodes).not.toContain(code);
    }
  });

  it.each([
    [
      "FSL122H1",
      "FSL120H1 or placement in FSL122H1 based on the results of the French Placement Test.",
      "FSL120H1:90",
    ],
    ["PHY405H1", "PHY224H1, PHY250H1. Note that PHY405H1 may be taken in third or fourth year.", "PHY224H1 PHY250H1"],
  ])("does not make %s require itself", (courseCode, raw, done) => {
    const context = { courseCode, kind: "prereq" } as const;
    expect(status(raw, done, context)).toBe("met");
    expect(status(raw, "", context)).not.toBe("met");
    expect(parseRequisite(raw, context).ruleCodes).not.toContain(courseCode);
  });

  it("keeps MIE498H1's approval as something to check", () => {
    const raw =
      "Approval to register for the fourth-year thesis course (MIE498H1 or MIE498Y1) must be obtained from the Associate Chair - Undergraduate.";
    expect(status(raw, "MIE498Y1", { courseCode: "MIE498H1", kind: "prereq" })).toBe("unknown");
  });
});

describe("rules for different students", () => {
  // CSC412H1
  const engineeringHeader =
    "<p>CSC311H1/ STA314H1</p> <p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> ECE421H1/ ROB313H1</p>";

  it("accepts the Engineering list of CSC412H1 and still shows it as a note", () => {
    expect(status(engineeringHeader, "ECE421H1")).toBe("met");
    expect(status(engineeringHeader, "CSC311H1")).toBe("met");
    expect(status(engineeringHeader, "ECE345H1")).toBe("unmet");
    expect(parseRequisite(engineeringHeader).notes).toEqual([
      "Prerequisite for Faculty of Applied Science and Engineering students: ECE421H1/ ROB313H1",
    ]);
  });

  it("reads CSC263H1's Engineering list from the paragraph after its heading", () => {
    const raw =
      "<p>CSC236H1/ CSC240H1; STA237H1/ STA247H1</p> <p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong></p> <p>APS105H1/ APS106H1; ECE302H1/ STA286H1</p>";
    expect(status(raw, "APS105H1 ECE302H1")).toBe("met");
    expect(status(raw, "APS105H1")).toBe("unmet");
    expect(status(raw, "APS105H1 STA237H1")).toBe("unmet");
  });

  it("does not report CLA310H5 as having no prerequisites", () => {
    const raw =
      "Prerequisite for CLA students: (CLA231H5 or CLA233H5) and for RLG students: any pertinent RLG course at the 200+ level.";
    const result = parseRequisite(raw);
    expect(result.root).not.toBeNull();
    expect(status(raw, "CLA231H5")).toBe("met");
    expect(status(raw, "")).toBe("unknown");
  });

  it.each([
    [
      "RSM433H1",
      "Rotman Commerce: RSM333H1; Actuarial Science: ACT349H1",
      "any(all(Rotman Commerce: RSM333H1), all(Actuarial Science: ACT349H1))",
    ],
    [
      "BCH374Y1",
      "For Specialist: BCH242Y1 (75% or higher); BIO230H1. For Major: BCH210H1 (80% or higher); BIO230H1.",
      "any(all(For Specialist: BCH242Y1>=75, BIO230H1), all(For Major: BCH210H1>=80, BIO230H1))",
    ],
    [
      "MAT363H1",
      "MAT224H1/ MAT247H1, MAT237Y1. For FASE students, MAT185H1, MAT195H1.",
      "any(all(any(MAT224H1, MAT247H1), MAT237Y1), all(For FASE students: MAT185H1, MAT195H1))",
    ],
  ])("gives each group of %s its own list", (_course, raw, expected) => {
    const result = parseRequisite(raw);
    expect(outline(result.root)).toBe(expected);
    expect(result.confidence).toBe("full");
  });

  it("asks which of RSM466H1's two rules applies, and needs the credits either way", () => {
    const raw =
      "<p>RC students: Completion of 9.0 credits</p> <p>or Enrolment in ASMAJ1254/ASMIN1254 and completion of 9.0 credits</p>";
    const nine = `${FOUR_CREDITS} HIS105Y1 HIS106Y1 HIS107Y1 HIS108Y1 HIS109Y1`;
    expect(status(raw, nine)).toBe("unknown");
    expect(status(raw, FOUR_CREDITS)).toBe("unmet");
    expect(tree(raw)).toContain("text[Only for RC students]");
  });

  it("asks FSC481Y5's extra course only of the students it names", () => {
    const raw =
      "<ul><li>Completion of FSC340H5</li><li>Students seeking an IDENT capstone placement must also have completed FSC302H5.</li></ul>";
    expect(status(raw, "FSC340H5")).toBe("unknown");
    expect(status(raw, "FSC340H5 FSC302H5")).toBe("met");
    expect(status(raw, "FSC302H5")).toBe("unmet");
  });

  it("asks everyone for FSC407H5's application, not only capstone students", () => {
    const raw =
      "<p>(FSC239Y5 and FSC302H5) or Permission of Instructor.</p> <p>Students seeking to use FSC407H5 as their capstone placement must have:</p> <ul> <li>Completion of FSC302H5</li> <li>Completion of (ANT407H5 or BIO259H5 or FSC341H5)</li> </ul> <p>Course Application is required. See the Forensic Science Program website for details.</p>";
    const result = parseRequisite(raw, { courseCode: "FSC407H5", kind: "prereq" });
    expect(outline(result.root)).toBe(
      "all(any(all(FSC239Y5, FSC302H5), text[Permission of Instructor.]), " +
        "any(all(FSC302H5, any(ANT407H5, BIO259H5, FSC341H5)), text[Only needed by students seeking to use FSC407H5 as their capstone placement]), " +
        "text[Course Application is required.])",
    );
    // Everything but the application can be met.
    expect(status(raw, "FSC239Y5 FSC302H5 BIO259H5")).toBe("unknown");
  });

  it("starts EDS325H5's advice as a sentence of its own", () => {
    const raw =
      "Open to all students, but the completion of EDS100H5 or other EDS courses or experience that has directly supported an understanding of teaching and learning are recommended but not required.";
    const result = parseRequisite(raw, { courseCode: "EDS325H5", kind: "recprep" });
    expect(result.notes[0]).toMatch(/^The completion of EDS100H5 or other EDS courses/);
    expect(status(raw, "EDS100H5", { kind: "recprep" })).toBe("met");
    expect(parseRequisite(raw, { kind: "prereq" }).root).toBeNull();
  });

  it("does not read an ordinary heading as a group of students", () => {
    expect(tree("Prerequisite: CSC108H1, MAT135H1")).toBe("all(CSC108H1, MAT135H1)");
  });
});
