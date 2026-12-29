import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import type { RequisiteKind } from "./ast";
import { buildRequisiteGraph, creditWeights } from "./graph";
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

describe("course counts, credit equivalents and levels", () => {
  it.each([
    ["HIS388H1", "EUR200Y1 or one course in HIS/ FRE", "HIS101Y1", "PHL100Y1"],
    ["HPS497H1", "Two HPS courses", "HPS100H1 HPS200H1", "HPS100Y1"],
    ["PHL345H1", "PHL245H1/ MAT157Y1 and a full course in PHL/CSC/MAT", "PHL245H1 PHL100Y1", "PHL245H1"],
    ["PHL356H1", "One full course in MAT/PHY; two full courses are recommended.", "MAT137Y1", "MAT135H1"],
    ["LIN495Y5", "One half course at the 300 level in LIN.", "LIN310H5", "LIN228H5"],
    ["STA490Y1", "STA355H1; one additional 400-level STA course", "STA355H1 STA447H1", "STA355H1 STA302H1"],
    ["MATC32H3", "[MATB24H3 or CSCB36H3] and at least one other B-level course in Mathematics or Computer Science",
      "MATB24H3 MATB41H3", "MATB24H3"],
    ["BIOC70H3", "Any of the following B-level courses: any B-level BIO course, any B-level PSY course, ANTB14H3 or HLTB22H3",
      "PSYB10H3", "PSYA02H3"],
    ["EESB04H3", "EESA01H3 or EESA06H3 or any B-level EES course.", "EESB15H3", "EESC03H3"],
    ["PSL305H1", "PSL301H1, MAT100-series", "PSL301H1 MAT137Y1", "PSL301H1 MAT235Y1"],
    ["PSL372H1", "MAT100-series/PHY100-series, PSL300H1, PSL301H", "PHY131H1 PSL300H1 PSL301H1", "PHY131H1 PSL301H1"],
    ["EEB319H1", "BIO220H1, MAT136H1, and a course in statistics from EEB225H1/ PSY201H1/ STA220H1",
      "BIO220H1 MAT136H1 EEB225H1", "BIO220H1 MAT136H1"],
    ["EEB321H1", "BIO220H1 and a course in statistics from<br>EEB225H1/ GGR270H1/ PSY201H1",
      "BIO220H1 GGR270H1", "GGR270H1"],
  ])("checks %s's %s", (_course, text, enough, short) => {
    expect(status(text, enough)).toBe("met");
    expect(status(text, short)).toBe("unmet");
  });

  it("can rule out PHY407H1's lecture requirement by level, but cannot confirm the format", () => {
    const text = "Any 300/ 400-level lecture course in Physics (PHY/ JPE)";
    expect(status(text, "PHY250H1")).toBe("unmet");
    expect(status(text, "PHY350H1")).toBe("unknown");
  });

  it("checks DRE392H5's three credits independently of permission", () => {
    const text = "Permission of the U of T Mississauga program director, and completion of three DRM/DRE/DRS credits.";
    expect(status(text, "DRE100Y5 DRM200Y5")).toBe("unmet");
    expect(status(text, "DRE100Y5 DRM200Y5 DRS300Y5")).toBe("unknown");
  });
});

describe("subjects named in full", () => {
  it.each([
    ["PSY480H5", "PSY280H5 and 1.0 300 level credit in Psychology", "PSY280H5 PSY320H5 PSY321H5", "PSY280H5 PSY320H5 SOC310H5", "unknown"],
    ["POLD54H3", "1.5 credits at the C-level in Political Science (POL and PPG courses)",
      "POLC32H3 POLC36H3 PPGC67H3", "POLC32H3 POLC36H3 POLB50Y3"],
    ["VPHC75H3", "VPHB39H3 and [an additional 1.0 credit at the B-level in Art History, Studio Art or Arts Management courses]",
      "VPHB39H3 VPSB56H3 VPHB63H3", "VPHB39H3 VPSB56H3"],
    ["PHL408H1", "4.0 credits in philosophy", "PHL100Y1 PHL101Y1 PHL200Y1 PHL210Y1", "PHL100Y1 PHL101Y1 PHL200Y1 HIS101Y1", "unknown"],
    ["PHL406H1", "4.0 credits in Philosophy including (one of PHL245H1/ MAT157Y1) and (PHL232H1/PHL233H1)",
      "PHL245H1 PHL232H1 PHL100Y1 PHL101Y1 PHL200Y1", "PHL245H1 PHL100Y1 PHL101Y1 PHL200Y1 PHL210Y1"],
    ["PHL447H1", "PHL245H1; one of PHL246H1/PHL345H1; 4.0 credits in philosophy",
      "PHL245H1 PHL246H1 PHL100Y1 PHL101Y1 PHL200Y1 PHL210Y1", "PHL245H1 PHL246H1 PHL100Y1 PHL101Y1"],
    ["ANT329H1", "ANT204H1 or 0.5 credit at the 200+ level in SOC or POL or LIN or Women's Studies", "WGS201H1", "ENG100H1"],
    ["ANT402H5", "2.0 credits in 300-400 level Anthropology or Psychology or Biology courses",
      "ANT332H5 ANT334H5 PSY353H5 BIO341H5", "ANT202H5 ANT334H5 PSY353H5 BIO341H5"],
    ["BIO394H5", "2.0 credits in Biology", "BIO152H5 BIO153H5 BIO206H5 BIO207H5", "BIO152H5 BIO153H5 ENG110Y5", "unknown"],
    ["BIOD66H3", "BIOB51H3 and [Completion of at least 0.5 credit at the C level in Biological Sciences]",
      "BIOB51H3 BIOC50H3", "BIOB51H3 BIOB35H3"],
    ["EESD02H3", "At least 1 full credit in Environmental Science at the C-level.", "EESC03H3 EESC04H3", "EESB15H3 EESC04H3"],
    ["LINC29H3", "[LINB29H3 or PSYB07H3] and an additional 1.0 FCE at the B-level or above in Linguistics or Psycholinguistics",
      "PSYB07H3 LINB06H3 LINB09H3", "LINB29H3 LINB06H3"],
  ])("uses the subjects and levels in %s", (_course, text, enough, short, expected = "unmet") => {
    expect(status(text, enough)).toBe("met");
    expect(status(text, short)).toBe(expected);
  });

  it("can establish PHL233H1 through Computer Science without guessing Engineering membership", () => {
    const text = "1.0 credit in Mathematics, Physics, Chemistry, Engineering, or Computer Science";
    expect(status(text, "CSC108H1 CSC148H1")).toBe("met");
    expect(status(text, "CSC108H1")).toBe("unmet");
    expect(status(text, "CIV312H1 CIV313H1")).toBe("unknown");
  });
});

describe("minimum marks on credits", () => {
  it("counts only STA496H1 credits clearing the stated mark", () => {
    const text = "At least 1.0 STA credit at the 300+ level with a minimum grade of 80% in each course";
    expect(status(text, "STA302H1:80 STA303H1:85")).toBe("met");
    expect(status(text, "STA302H1:90 STA303H1:79")).toBe("unmet");
    expect(status(text, "STA302H1:80 STA303H1")).toBe("unknown");
    expect(status(text, "STA302H1:79 STA303H1")).toBe("unmet");
    expect(status(text, "STA302H1:80 STA303H1:81 STA304H1:60")).toBe("met");
  });

  it("checks MAT405H5's mark only on the additional upper-year credit", () => {
    const text = "MAT257Y5 or [MAT236H5 and at least 0.5 additional credit of MAT at the 300+ level with a mark of at least 65%]";
    expect(status(text, "MAT236H5 MAT301H5:65")).toBe("met");
    expect(status(text, "MAT236H5 MAT301H5:64")).toBe("unmet");
    expect(status(text, "MAT236H5 MAT301H5")).toBe("unknown");
    expect(status(text, "MAT257Y5")).toBe("met");
  });
});

describe("recommended preparation", () => {
  it.each([
    ["EDS325H5", "Open to all students, but the completion of EDS100H5 or other EDS courses or experience that has directly " +
      "supported an understanding of teaching and learning are recommended but not required.", "EDS100H5", "unknown"],
    ["FSC340H5", "It is <em><strong>highly recommended</strong></em> that students complete FSC341H5 prior to enrolment in this course.",
      "FSC341H5", "unmet"],
    ["TRN410H1", "POL208Y1 or HIS344H1 are recommended as preparation or taken concurrently.", "POL208Y1", "unmet"],
  ])("checks %s's suggestion without requiring it for admission", (_course, text, enough, absent) => {
    expect(status(text, enough, "recprep")).toBe("met");
    expect(status(text, "", "recprep")).toBe(absent);
    expect(parseRequisite(text, { kind: "prereq" }).root).toBeNull();
    expect(parseRequisite(text, { kind: "coreq" }).root).toBeNull();
  });
});

describe("credit categories from the timetable", () => {
  function course(code: string, category: string) {
    return {
      code,
      maxCredit: code.includes("Y1") ? 1 : 0.5,
      sectionCode: "F",
      breadths: [],
      cmCourseInfo: {
        distributionRequirements: [category],
        breadthRequirements: [category],
      },
    } as unknown as Course;
  }
  const graph = buildRequisiteGraph([
    course("SOC100H5", "Social Science"),
    course("SOC109H5", "Social Science"),
    course("SOC205H5", "Social Science"),
    course("SOC221H5", "Social Science"),
    course("SOC310H5", "Social Science"),
    course("PHL245H5", "Humanities"),
    course("PHL100Y1", "Thought, Belief and Behaviour (2)"),
    course("PHY131H1", "The Physical and Mathematical Universes (5)"),
    course("STA220H1", "The Physical and Mathematical Universes (5)"),
    course("ENG140Y1", "Creative and Cultural Representations (1)"),
    course("HIS300H1", "Category (1)"),
    course("HIS300H1", "Category (3)"),
  ]);

  it.each([
    ["SOC212H5, SOC217H5, SOC228H5 and SOC302H5", "1.0 SSC credit", "SOC100H5 SOC109H5", "SOC100H5 PHL245H5"],
    ["SOC304H5 and SOC373H5", "SOC100H5 and 1.0 SSc credit at the 200 level", "SOC100H5 SOC205H5 SOC221H5", "SOC100H5 SOC205H5 PHL245H5"],
    ["SOC415H5 and SOC431H5", "1.0 SSC credit, including 0.5 credit at the 300-level", "SOC100H5 SOC310H5", "SOC100H5 SOC109H5"],
    ["SOC438H5 and SOC442H5", "0.5 SOC credit at the 300 level (SSc)", "SOC310H5", "SOC221H5"],
    ["HPS321H1", "0.5 credit in BR=1/ BR=2", "PHL100Y1", "STA220H1"],
    ["JSN242H1", "2.0 credits in BR= 1/ BR= 2", "PHL100Y1 ENG140Y1", "ENG140Y1 PHY131H1 STA220H1"],
    ["CRE247H1", "Any 1.0 credit combination of courses carrying a breadth requirement (BR) category of 4 or 5.",
      "PHY131H1 STA220H1", "PHL100Y1"],
  ])("uses published categories for %s only when available", (_course, text, enough, short) => {
    const check = (codes: string) => {
      const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
      return evaluateReq(parseRequisite(text).root, completed, creditWeights(graph));
    };
    expect(check(enough)).toBe("met");
    expect(check(short)).toBe("unmet");
    expect(status(text, enough)).toBe("unknown");
  });

  it("leaves HPS321H1 open when the same code changes category between offerings", () => {
    const rule = parseRequisite("0.5 credit in BR=1/ BR=2").root;
    expect(evaluateReq(rule, { HIS300H1: null }, creditWeights(graph))).toBe("unknown");
    expect(evaluateReq(rule, { STA220H1: null }, creditWeights(graph))).toBe("unmet");
  });
});

describe("conditions on a course option", () => {
  it("keeps HMB491Y1's module requirement unless both exempting courses are complete", () => {
    const text = "HMB201H1/ HMB301H1/ HMB360H1 (NOTE: students that did not take HMB201H1 &amp; HMB301H1 " +
      "would be required to complete 16 CS-Biotech online modules)";
    expect(status(text, "HMB360H1", "recprep")).toBe("unknown");
    expect(status(text, "HMB201H1", "recprep")).toBe("unknown");
    expect(status(text, "HMB201H1 HMB301H1", "recprep")).toBe("met");
    expect(status(text, "", "recprep")).toBe("unmet");
    const result = parseRequisite(text, { kind: "recprep" });
    expect(result.confidence).toBe("partial");
    expect(result.ruleCodes).toEqual(["HMB201H1", "HMB301H1", "HMB360H1"]);
    expect(JSON.stringify(result.root)).toContain("complete 16 CS-Biotech online modules");
  });

  it("keeps DRM300Y1's Group A fallback conditional on prior completion, unlike DRM302H1", () => {
    const plain = "DRM220Y1 or any course from Group A";
    const conditional = `${plain} if DRM220Y1 is complete`;
    expect(status(conditional, "DRM220Y1", "coreq")).toBe("unknown");
    expect(status(conditional, "", "coreq")).toBe("unknown");
    expect(parseRequisite(conditional, { kind: "coreq" }).ruleCodes).toEqual(["DRM220Y1"]);
    expect(status(plain, "DRM220Y1", "coreq")).toBe("met");
    expect(status(plain, "", "coreq")).toBe("unknown");
  });
});

describe("courses allowed alongside a prerequisite", () => {
  it.each([
    ["CITB01H3", ""],
    ["CITB04H3", " or [any 4.0 credits and enrolment in Minor Program in Urban Public Policy and Governance]"],
  ])("keeps %s's concurrent option subject to permission", (_course, extra) => {
    const text = "[CITA01H3 and CITA02H3] or [CITA01H3 and CITA02H3 as co-requisites with permission]" + extra;
    expect(status(text, "")).toBe("unknown");
    expect(status(text, "CITA01H3")).toBe("unknown");
    expect(status(text, "CITA01H3 CITA02H3")).toBe("met");
    expect(JSON.stringify(parseRequisite(text).root)).toContain("as co-requisites with permission");
    expect(parseRequisite(text).ruleCodes).toEqual(["CITA01H3", "CITA02H3"]);
  });

  it.each([
    ["MAT363H1", "MAT224H1/ MAT247H1, MAT237Y1/ MAT257Y1 (MAT257Y1 can be taken concurrently)", "MAT224H1", "MAT257Y1"],
    ["STA255H1", "STA220H1/ ECO220Y1 (note: ECO220Y1 may be taken as a co-requisite)/ STAB22H3; MAT133Y1 (70%)/ MAT137Y1",
      "MAT137Y1", "ECO220Y1"],
    ["EDS388H5", "EDS200H5 and EDS210H5 and EDS220H5 and EDS300H5 (may be taken as a co-requisite).",
      "EDS200H5 EDS210H5 EDS220H5", "EDS300H5"],
  ])("leaves only the named course open for %s", (_course, text, required, alongside) => {
    expect(status(text, required)).toBe("unknown");
    expect(status(text, `${required} ${alongside}`)).toBe("met");
    expect(status(text, alongside)).toBe("unmet");
    expect(status(text, "")).toBe("unmet");
    expect(parseRequisite(text).ruleCodes).toContain(alongside);
  });

  it("honours CIV501H1's alongside note but still accepts either completed course", () => {
    const text = "CIV375H1/CIV575H1; Note: Students may take CIV575H1 alongside this course to fulfill the pre-requisite.";
    expect(status(text, "")).toBe("unknown");
    expect(status(text, "CIV575H1")).toBe("met");
    expect(status(text, "CIV375H1")).toBe("met");
    expect(status("CIV375H1/CIV575H1", "")).toBe("unmet");
  });

  it("distinguishes timing advice for CSB330H1, CSB350H1 and BIO255H1", () => {
    const choices = "BCH311H1/ CSB349H1/ MGY311Y1";
    expect(status(choices + " taken concurrently", "", "recprep")).toBe("unknown");
    expect(status("BIO251H1; " + choices + " concurrently", "", "recprep")).toBe("unmet");
    expect(status("BIO251H1; " + choices + " concurrently", "BIO251H1", "recprep")).toBe("unknown");
    expect(status("BCH210H1 (taken concurrently or previously)", "BCH210H1", "recprep")).toBe("met");
    expect(status("BCH210H1 (taken concurrently or previously)", "", "recprep")).toBe("unknown");
  });
});
