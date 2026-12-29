import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements } from "../src";
import type { ClauseProgress, DegreeProgram, ProgramClause } from "../src";

// Wording is shortened from the official calendars; each test names a program that uses it.

const rule = (text: string) => parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);

/** The clause the calendar sentence becomes when it is one rule of a program. */
function clauseOf(text: string): ProgramClause {
  const clauses = rule(text).sections.flatMap((section) => section.clauses);
  expect(clauses).toHaveLength(1);
  return clauses[0]!;
}

function progressIn(completion: DegreeProgram["completion"], codes: string): Record<string, ClauseProgress> {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses;
}

/** What a student with these courses (separated by spaces) sees for the rule. */
const statusOf = (text: string, codes: string) => progressIn(rule(text), codes)["0.0"]!.status;

describe("two half courses beside the year course that covers both", () => {
  const calculus = "( MAT130H1 / MAT135H1 , MAT136H1 )/ ( MAT148H1 , MAT149H1 / MAT137Y1 )/ ( MAT158H1 , MAT159H1 / MAT157Y1 )";

  it("are replaced by the year course alone (ASMAJ2543, ASMAJ1376, ASSPE1002)", () => {
    for (const codes of ["MAT137Y1", "MAT157Y1", "MAT148H1 MAT149H1", "MAT158H1 MAT159H1", "MAT135H1 MAT136H1"]) {
      expect(statusOf(calculus, codes)).toBe("met");
    }
    expect(clauseOf(calculus).credits).toBe(1);
  });

  it("are both needed without it", () => {
    for (const codes of ["MAT148H1", "MAT159H1", "MAT149H1 MAT159H1"]) {
      expect(statusOf(calculus, codes)).not.toBe("met");
    }
  });

  it.each([
    ["ASSPE1758", "Computer Programming: CSC108H1 , CSC148H1 / CSC110Y1", "CSC110Y1", "CSC108H1"],
    ["ASMAJ2660", "1.0 credit from ECO101H1 , ECO102H1 / ECO105Y1", "ECO105Y1", "ECO102H1"],
    ["ASMAJ1536 in 2019-20", "ECO101H1 and ECO102H1 or ECO105Y1", "ECO105Y1", "ECO102H1"],
    ["ASSPE0463 in 2020-21", "SMC103Y1/ SMC188Y1/ SMC188H1 and SMC189H1", "SMC103Y1", "SMC188H1"],
  ])("are read the same without brackets in %s", (_program, text, year, half) => {
    expect(statusOf(text, year)).toBe("met");
    expect(statusOf(text, half)).not.toBe("met");
  });

  it.each([
    ["ASMAJ1446A in 2024-25", "CSC148H1; MAT135H1 and MAT136H1 (or MAT137Y1 )", "CSC148H1 MAT137Y1", "CSC148H1 MAT136H1"],
    ["ERMIN1000", "FSL205H5 and FSL206H5 (or FSL205Y5 )", "FSL205Y5", "FSL206H5"],
    ["ASMIN1438 in 2019-20", "ECO100Y1/ ECO101H1+ ECO102H1/ ECO105Y1", "ECO105Y1", "ECO101H1"],
    ["ASMAJ1376", "( CHM151Y1 strongly recommended)/( CHM135H1 and CHM136H1 )", "CHM151Y1", "CHM135H1"],
  ])("are read the same when the calendar adds a remark or a plus sign in %s", (_program, text, year, half) => {
    expect(statusOf(text, year)).toBe("met");
    expect(statusOf(text, half)).not.toBe("met");
  });

  it("does not free a course listed beside another one's half and year versions", () => {
    // ASMAJ1023: only the second course has a year version.
    expect(statusOf("LCT403H1 , LCT494H1 / LCT494Y1", "LCT494Y1")).toBe("partial");
  });
});

describe("a number of courses to pick from a list", () => {
  it.each([
    ["ASMAJ1240", "One course from: SDS199H1 , WGS160Y1 , CSE240H1 , or SOC209H1", "WGS160Y1", "HIS101Y1"],
    ["ERMAJ1160", "one of the following: PSY270H5 , PSY280H5 , JLP285H5", "JLP285H5", "PSY290H5"],
    ["ASMIN1552", "Any two of: GGR332H1 / ENV462H1 , GGR310H1 / FOR310H1 , GGR314H1 , GGR347H1", "GGR314H1 GGR347H1", "GGR314H1"],
    ["ASMAJ1068", "Any three of: NFS400H1 , NFS481H1 , NFS482H1 , NFS494Y1", "NFS400H1 NFS481H1 NFS494Y1", "NFS400H1 NFS494Y1"],
    ["ASMAJ1376", "At least two of CHM317H1 , CHM327H1 , CHM338H1 , CHM343H1", "CHM327H1 CHM343H1", "CHM343H1"],
    ["ASMAJ1376", "At least two of the following four options: CHM217H1 CHM220H1 / CHM222H1 ( CHM236H1 and CHM237H1 )/ CHM238Y1 CHM249H1 / CHM247H1", "CHM217H1 CHM238Y1", "CHM238Y1"],
    ["ASSPE2276 in 2019-20", "Three of the following half-courses: HMU425H1, HMU426H1, HMU430H1, HMU431H1", "HMU425H1 HMU430H1 HMU431H1", "HMU425H1 HMU430H1"],
    ["SCCEVAN", "Choose 3 from: ANTC16H3 Human Innovations ANTC17H3 Human Origins: New Discoveries ANTC99H3 Primate Evolution ANTD35H3 Bioarchaeology", "ANTC17H3 ANTC99H3 ANTD35H3", "ANTC17H3 ANTC99H3"],
  ])("is met by that many of them in %s", (_program, text, enough, tooFew) => {
    expect(statusOf(text, enough)).toBe("met");
    expect(statusOf(text, tooFew)).not.toBe("met");
  });

  it("is worth what the student has to take, not the whole list", () => {
    expect(clauseOf("Any two of: HMU425H1, HMU426H1, HMU430H1, HMU431H1, HMU432H1").credits).toBe(1);
    expect(clauseOf("One course from: SDS199H1 , CSE240H1 , or SOC209H1").credits).toBe(0.5);
  });

  it("leaves the rules around the list alone (ASMAJ1068)", () => {
    const text = "( PSL300H1 , PSL301H1 )/ PSL302Y1 ; CSB349H1 / PSL350H1 ; any two of: NFS382H1 , NFS386H1 , NFS301H1 ; NFS302H1";
    expect(statusOf(text, "PSL302Y1 PSL350H1 NFS382H1 NFS386H1 NFS302H1")).toBe("met");
    expect(statusOf(text, "PSL302Y1 PSL350H1 NFS386H1 NFS302H1")).toBe("partial");
    expect(statusOf(text, "PSL302Y1 PSL350H1 NFS386H1 NFS382H1")).toBe("partial");
    expect(statusOf("One of PHL373H1 , ENV333H1 ; JGE321H1 , JGE331H1", "JGE321H1")).toBe("met"); // ASMIN1107
    expect(statusOf(text, "PSL302Y1 NFS386H1 NFS302H1 NFS382H1")).toBe("partial");
    expect(statusOf(text, "PSL302Y1 PSL350H1 NFS302H1")).toBe("partial");
  });

  it("does not hide the condition or the way out printed with the list", () => {
    // ASSPE2424 in 2020-21
    const series = "At least three of the following one of which must be a 400-series: MSE302H1, MSE316H1, MSE343H1, MSE415H1";
    expect(statusOf(series, "MSE302H1 MSE316H1 MSE343H1")).not.toBe("met");
    // ASMAJ1240
    const approval = "One course from: SDS199H1 , CSE240H1 , or SOC209H1 . Students may substitute with another introductory course, with the approval of the Director.";
    expect(statusOf(approval, "SOC209H1")).toBe("met");
    expect(JSON.stringify(clauseOf(approval).req)).toContain("with the approval of the Director");
    // ASSPE0605
    const activity = "The requirement for an integrative, inquiry-based and/or experiential activity must be met by completing at least one of the following: ENV421Y1 , PCL297H1 . Students who complete the Arts & Science Internship Program (ASIP) stream will also meet this requirement.";
    expect(statusOf(activity, "PCL297H1")).toBe("met");
    // ERMAJ1688
    const coop = "This requirement may be met by participating in the UTM Co-op Internship Program (UTMCIP)* or by completing one of the following half-courses: CSC318H5 , CSC367H5";
    expect(statusOf(coop, "CSC367H5")).toBe("met");
    expect(JSON.stringify(clauseOf(coop).req)).toContain("UTM Co-op Internship Program");
  });

  it("does not turn a limit or unclear options into a choice", () => {
    expect(statusOf("4.0 credits of CSC courses, no more than one of CSC491H1 , CSC492H1", "CSC491H1")).not.toBe("met");
    // ASMAJ2660: nothing shows where each option ends.
    const options = "One of the following three options (1.0 credit): POL214Y1 1.0 credit from POL201H1 , POL223H1 . POL218H1 and POL219H1";
    expect(statusOf(options, "POL201H1")).toBe("unknown");
    expect(clauseOf(options).req?.kind).toBe("text");
  });
});

describe("ways to meet a rule that hold several courses", () => {
  it.each([
    ["ASMAJ1469", "ECO101H1 and ECO102H1 , OR ECO105Y1", "ECO105Y1", "ECO101H1"],
    ["ASMAJ0135 in 2023-24", "AMS200H1 HIS271Y1 (or) ENG250H1 AND either ENG270H1 or ENG235H1 (or) POL386Y1", "AMS200H1 ENG250H1 ENG235H1", "AMS200H1 ENG250H1"],
    ["ASMAJ1013 in 2020-21", "SOC101Y1, or a combination of SOC102H1+ SOC103H1, SOC102H1+ SOC150H1, or SOC100H1+ SOC150H1.", "SOC102H1 SOC150H1", "SOC102H1 SOC100H1"],
    ["ASSPE1252", "Either GGR491Y1 or one of GGR416H1 , GGR492H1 and one additional 0.5 credit from GGR413H1 , GGR434H1", "GGR492H1 GGR434H1", "GGR416H1 GGR492H1"],
    ["ASSPE2025", "Choose one of the options below: Option A: Immunology: ( IMM341H1 , IMM351H1 ) Option B: Anatomy: ANA300Y1", "IMM341H1 IMM351H1", "IMM341H1"],
    ["ASSPE1160 in 2023-24", "PSY201H1 (or one of ECO220Y1/ EEB225H1) and PSY202H1 (or one of ECO220Y1/ STA221H1)", "EEB225H1 PSY202H1", "PSY201H1"],
    ["ASSPE0155", "NMC268H1 or GGR270H1 ; or 0.5 credit from STA220H1 , STA221H1", "STA221H1", "STA247H1"],
  ])("are alternatives in %s", (_program, text, enough, tooFew) => {
    expect(statusOf(text, enough)).toBe("met");
    expect(statusOf(text, tooFew)).not.toBe("met");
  });

  it("keeps a plain list of courses compulsory", () => {
    expect(statusOf("BCH210H1 , BIO230H1 , BIO260H1 / HMB265H1", "BCH210H1 HMB265H1")).toBe("partial");
    expect(statusOf("LIN232H1 and LIN241H1 or LIN341H1", "LIN241H1")).toBe("partial");
  });
});

describe("an amount that says what the courses beside it are worth", () => {
  it.each([
    ["ERMAJ2431", "Core courses (1.5 credits): MGT262H5 and MGT270H5 and MGT492H5", "MGT262H5 MGT270H5 MGT492H5", 1.5],
    ["ASMIN1552", "ENV221H1 , ENV222H1 / GGR223H1 (1.0 credit)", "ENV221H1 GGR223H1", 1],
    ["ASMAJ0135", "AMS200H1 , AMS201H1 , AMS300H1 (total of 1.5 credit).", "AMS200H1 AMS201H1 AMS300H1", 1.5],
    ["ASSPE1253", "3rd and 4th year required courses (2.0 credits): ESS312H1 , ESS363H1 , ESS410H1 , ESS461H1",
      "ESS312H1 ESS363H1 ESS410H1 ESS461H1", 2],
    ["SCSPE0455", "Writing Requirement (0.5 credit)* 0.5 credit from the following: ANTA01H3 , CLAA06H3 , ENGA10H3", "ENGA10H3", 0.5],
  ])("is not a second rule in %s", (_program, text, codes, credits) => {
    expect(clauseOf(text).credits).toBe(credits);
    expect(statusOf(text, codes)).toBe("met");
    const allButOne = codes.split(" ").slice(1).join(" ") || "PSY100H1";
    expect(statusOf(text, allButOne)).not.toBe("met");
  });

  it.each([
    ["ASMIN1552", "Any two of: GGR332H1 / ENV462H1 , GGR314H1 , GGR347H1 , GGR348H1 (1.0 credit)", "GGR314H1 GGR347H1"],
    ["ASMAJ1667", "Physical Geography Course : Any course (0.5 credit) not used to satisfy first year course requirement from JEG100H1 , GGR101H1 , GGR203H1", "GGR203H1"],
    ["SCMAJCIT", "Core courses (1.0 credit from among the following): CITB01H3 , CITB03H3 , CITB04H3", "CITB03H3 CITB04H3"],
    ["ASMIN1390 in 2024-25", "B. biological diversity (no more than 0.5 credit): EEB263H1, EEB266H1, EEB267H1, EEB268H1", "EEB266H1"],
  ])("is how much to pick when the words say so in %s", (_program, text, codes) => {
    expect(statusOf(text, codes)).toBe("met");
  });

  it("does not hide what the bracket asks for besides the total", () => {
    // ASSPE2364 in 2020-21: the condition covers the whole program.
    const firstYear = "(12.0 credits including at least 1.0 credit at the 400-level) First Year (1.0 credit): BIO120H1; BIO130H1";
    expect(statusOf(firstYear, "BIO120H1 BIO130H1")).not.toBe("met");
    // ASMIN1124 in 2024-25
    const hungarian = "(1.0 credit, including at least 0.5 credit at the 300+ level) 1.0 credit from: HUN100Y1, HUN335H1, HUN345H1";
    expect(statusOf(hungarian, "HUN100Y1")).not.toBe("met");
    expect(statusOf(hungarian, "HUN335H1 HUN345H1")).toBe("met");
  });

  it("stays a rule when the courses fall short of it or it covers other rules", () => {
    // ASMAJ2015, ASMAJ1058: the total also counts the courses of the rules above.
    const total = "Additional POL/ JPA/ JPF courses to a total of 7.0 credits.";
    expect(clauseOf(total).req).toEqual({ kind: "text", text: total });
    // SCMAJ2015: a second course is missing from the text.
    expect(statusOf("Research Methods (1.0 credit): POLC78H3", "POLC78H3")).not.toBe("met");
    // ASMAJ1667: the list is in another rule.
    expect(statusOf("Applications : Any 7 courses (3.5 credits) from Group E", "GGR300H1")).not.toBe("met");
  });
});

describe("a list whose amount comes with a condition", () => {
  it.each([
    ["ASFOC0652A", "1.0 credit from the following list, including at least 0.5 credit at the 300+ level. HIS101Y1 , HIS262H1 , HIS310H1 , HIS311H1",
      "HIS262H1 HIS310H1", "HIS101Y1"],
    ["ASMAJ1944", "1.5 credits, including at least a 0.5 credit at the PHY 400-level, from APM346H1 / MAT334H1 / PHY 300-level courses/ PHY 400-level courses. A maximum of a 0.5 credit from APM346H1 / MAT334H1 may be used to fulfil this requirement",
      "APM346H1 PHY350H1 PHY456H1", "APM346H1 MAT334H1 PHY456H1"],
    ["ASSPE1762 in 2025-26", "1.0 credit including at least 0.5 credit in BCH from: BCH422H1, BCB420H1, CHM447H1", "BCH422H1 CHM447H1", "BCB420H1 CHM447H1"],
    ["ERMIN0305", "1.5 credits from the following (limited to 0.5 credits from ERS or CSC courses): CSC311H5 or CSC343H5 or ERS304H5 or GGR311H5 or GGR321H5",
      "CSC311H5 GGR311H5 GGR321H5", "CSC311H5 CSC343H5 GGR311H5"],
    ["SCSPE1172", "1.0 credit from the following: PSYD17H3 , PSYD50H3 , NROD98Y3 *Note: only 0.5 credit of NROD98Y3 can be counted towards the Capstone course requirement",
      "PSYD17H3 NROD98Y3", "NROD98Y3"],
    ["ASFOC1689U", "1.0 credit including: Up to 0.5 credit from CSC301H1 , CSC302H1 , and CSC343H1 (if not taken in list 3) Up to 1.0 credit from CSC404H1 , CSC413H1",
      "CSC301H1 CSC404H1", "CSC301H1 CSC302H1"],
  ])("offers the whole list and still checks the condition in %s", (_program, text, enough, short) => {
    expect(statusOf(text, enough)).toBe("met");
    expect(statusOf(text, short)).not.toBe("met");
  });

  it("counts one course towards the condition and the amount (ASSPE2573, ASMAJ1003)", () => {
    const pharmacology = "1.5 credits at least 1.0 credits from PCL courses: JPM300H1 / PCL345H1 / PCL386H1 / PCL389H1 / CHM310H1";
    expect(clauseOf(pharmacology).credits).toBe(1.5);
    expect(statusOf(pharmacology, "PCL345H1 PCL386H1 CHM310H1")).toBe("met");
    expect(statusOf(pharmacology, "PCL345H1 JPM300H1 CHM310H1")).not.toBe("met");
    const capped = "1.0 credit from: BCH422H1 , BCH426H1 , CSB299Y1 , CSB327H1 , CSB330H1 . No more than 0.5 credit in BCH can be used towards this requirement.";
    expect(statusOf(capped, "BCH422H1 CSB327H1")).toBe("met");
    expect(statusOf(capped, "BCH422H1 BCH426H1")).not.toBe("met");
  });

  it("lets a person check what the words leave open", () => {
    // ERSPE0137, ERSPE1883
    const oneOnly = "1.0 credit from the following: ANT204H5 or ECO302H5 or ECO303H5 (only one ECO course from the list may be taken)";
    expect(statusOf(oneOnly, "ECO302H5 ECO303H5")).not.toBe("met");
    // ASMIN1254
    const mixed = "Additional 1.0 credit, of which a maximum 0.5 credit may be environmental courses offered by other units. The remainder must be selected from the following: ENV261H1 / ENV360H1 , ENV281H1 , ENV282H1";
    expect(statusOf(mixed, "ENV281H1 ENV282H1")).toBe("met");
    expect(statusOf(mixed, "ENV281H1")).not.toBe("met");
    expect(JSON.stringify(clauseOf(mixed).req)).toContain("maximum 0.5 credit");
  });
});

describe("an amount from each of several lists", () => {
  const politics = "Politics & Policy JSU237H1 , SDS345H1 Formations & Practices JSR312H1 , SDS377H1 Media & Aesthetics CIN336H1 , SDS470H1";

  it("needs every list when each of them counts (ASMAJ1240)", () => {
    const text = `Thematic Clusters (1.5 credits): 0.5 credit from each of the three Thematic Clusters. ${politics}`;
    expect(statusOf(text, "SDS345H1 JSR312H1 CIN336H1")).toBe("met");
    expect(statusOf(text, "JSU237H1 SDS345H1 JSR312H1")).not.toBe("met");
    expect(clauseOf(text).credits).toBe(1.5);
  });

  it("needs only as many lists as the rule says (ERMAJ2015, ASSPE1006)", () => {
    const fields = "0.5 credit each (totaling 1.0 credit) from two of the following three fields: Comparative Politics - POL203Y5 or POL218H5 International Relations - POL209H5 or POL210H5 Public Policy - POL316Y5 or POL317H5";
    expect(statusOf(fields, "POL209H5 POL317H5")).toBe("met");
    expect(statusOf(fields, "POL209H5 POL210H5")).not.toBe("met");
    const categories = "1.0 to 1.5 credits in at least two of the three following categories: (1) one field course (0.5 credit) from EEB401H1 , EEB403H1 ; (2) one seminar (0.5 credit) from EEB491H1 , EEB495H1 ; and/or (3) one independent research course (0.5 credit) from EEB497H1 / (1.0 credit) from EEB498Y1";
    expect(statusOf(categories, "EEB495H1 EEB498Y1")).toBe("met");
    expect(statusOf(categories, "EEB401H1 EEB403H1")).not.toBe("met");
  });
});

describe("an amount that every group of its list is needed for", () => {
  it.each([
    ["ASSPE1361", "Logic: 1.0 credit from MAT309H1 / PHL348H1 , PHL345H1", "PHL348H1 PHL345H1", "MAT309H1 PHL348H1"],
    ["ASMAJ0482", "1.0 credit from PSL372H1 , PSL350H1 / BCH311H1 / CSB349H1", "PSL372H1 CSB349H1", "PSL350H1 BCH311H1"],
    ["ERMIN0305", "Second Year: 1.0 credit: ( GGR276H5 or STA256H5 ) and GGR278H5", "STA256H5 GGR278H5", "GGR276H5 STA256H5"],
    ["ASMAJ2289", "2.0 to 2.5 credits from STA130H1 , CSC108H1 / CSC110Y1 / CSC148H1 , ( MAT130H1 / MAT135H1 , MAT136H1 )/ MAT137Y1",
      "STA130H1 CSC108H1 MAT137Y1", "CSC108H1 CSC148H1 MAT137Y1"],
    ["ASSPE2270", "2.0 to 2.5 credits from STA130H1 , ( CSC108H1 , CSC148H1 )/ ( CSC110Y1 , CSC111H1 ), ( MAT148H1 , MAT149H1 )/ MAT137Y1 . [( MAT148H1 , MAT149H1 )/ MAT137Y1 recommended]",
      "STA130H1 CSC108H1 CSC148H1 MAT137Y1", "CSC108H1 CSC148H1 MAT137Y1"],
  ])("needs a course from each group in %s", (_program, text, enough, short) => {
    expect(statusOf(text, enough)).toBe("met");
    expect(statusOf(text, short)).not.toBe("met");
  });

  it("is the smaller amount of a range when that covers the lightest courses", () => {
    expect(clauseOf("2.0 to 2.5 credits from STA130H1 , CSC108H1 / CSC110Y1 , ( MAT135H1 , MAT136H1 )/ MAT137Y1").credits).toBe(2);
  });

  it.each([
    ["the list is longer (ASFOC1689F)", "1.0 credit from the following: CSC343H1 , CSC367H1 , CSC457H1 / CSC458H1", "CSC343H1 CSC367H1"],
    ["\"or\" joins its last course (ASFOC2270I)", "1.0 credit from JLP374H1 , JLP315H1 or JLP471H1", "JLP374H1 JLP315H1"],
    ["a separator is missing (ASMAJ1469)", "1.0 credit from RLG209H1 / RLG309H1 or with permission of the Director: HIS304H1", "RLG209H1 RLG309H1"],
  ])("leaves the student a choice when %s", (_reason, text, codes) => {
    expect(clauseOf(text).req).toMatchObject({ kind: "chooseCredits", credits: 1 });
    expect(statusOf(text, codes)).toBe("met");
  });

  it("counts a slash group only once in a longer pick list (ASFOC1689O, ASFOC1689P)", () => {
    const options = "1.0 credit from the following: CSC317H1 / CSC320H1 , CSC311H1 , CSC343H1 , CSC457H1 / CSC458H1";
    expect(statusOf(options, "CSC317H1 CSC320H1")).not.toBe("met");
    expect(statusOf(options, "CSC317H1 CSC458H1")).toBe("met");
    expect(statusOf("1.0 credit from CSC317H1 / CSC320H1 / CSC311H1", "CSC317H1 CSC320H1")).toBe("met");
  });

  it("does not add halves of two pairs together (ASSPE0271, ERSPE2470)", () => {
    const calculus = "1.0 credit from ( MAT148H1 , MAT149H1 / MAT137Y1 )/ ( MAT158H1 , MAT159H1 / MAT157Y1 ) (( MAT148H1 , MAT149H1 / MAT137Y1 ) recommended)";
    expect(statusOf(calculus, "MAT158H1 MAT159H1")).toBe("met");
    expect(statusOf(calculus, "MAT148H1 MAT158H1")).not.toBe("met");
    const statistics = "1.0 credit from the following combinations: ( PSY201H5 and PSY202H5 ), ( STA220H5 and STA221H5 ), (or equivalent)";
    expect(statusOf(statistics, "STA220H5 STA221H5")).toBe("met");
    expect(statusOf(statistics, "PSY201H5 STA220H5")).not.toBe("met");
    // ASMAJ0135 offers a single half course beside whole pairs. Half of a pair may
    // or may not count there, so the page neither accepts nor rules it out.
    const gateway = "1.0 credit from American Studies ( AMS100H1 ), English ( ENG250H1 and ENG270H1 ), Geography ( GGR240H1 and GGR254H1 )";
    expect(statusOf(gateway, "AMS100H1 GGR240H1")).toBe("partial");
    expect(statusOf(gateway, "GGR240H1 GGR254H1")).toBe("met");
  });

  it("does not turn advice about a listed course into a rule (ASSPE1762, ASSPE1687)", () => {
    expect(statusOf("( PHY131H1 , PHY132H1 )/ ( PHY151H1 , PHY152H1 ) [ PHY131H1 , PHY132H1 recommended]", "PHY151H1 PHY152H1")).toBe("met");
    expect(statusOf("STA130H1 , MAT223H1 / MAT240H1 ( MAT240H1 is recommended)", "STA130H1 MAT223H1")).toBe("met");
    // The advice names the only course that can count here (ASMAJ1376).
    expect(statusOf("( CHM151Y1 strongly recommended)/( CHM135H1 and CHM136H1 )", "CHM151Y1")).toBe("met");
  });
});

/** A program page: rules are numbered and printed lists follow them as paragraphs.
 * A line of "## Name" starts a new section. */
function programOf(page: string) {
  const html = page.trim().split("\n").map((line) => {
    const [, heading] = line.match(/^\s*## (.+)$/) ?? [];
    const [, item] = line.match(/^\s*\d+\. (.+)$/) ?? [];
    if (heading) return `<p><strong>${heading}</strong></p>`;
    return item ? `<ol><li>${item}</li></ol>` : `<p>${line.trim()}</p>`;
  });
  return parseCompletionRequirements(html.join(""));
}

const clausesOf = (page: string) => programOf(page).sections.flatMap((section) => section.clauses);
/** The first words of every clause that is a rule, not a note. */
const rulesOf = (page: string) => clausesOf(page).filter((clause) => !clause.advisory).map((clause) => clause.text.split(/[:,;.]/)[0]);

describe("a list of courses printed for another rule", () => {
  it.each([
    ["ASMAJ1205", `1. 1.0 credit of Common Core: SLA200H1 , SLA201H1 , SLA231H1
      2. 2.0 credits of language coursework in one language area chosen from the list below:
      Czech and Slovak: SLA105Y1 , SLA204Y1 , SLA214H1
      Estonian: EST100H1 , EST101H1 , EST200H1 , EST201H1
      3. 2.0 credits from culture courses corresponding to the student's chosen language area:
      Czech and Slovak: SLA200H1 , SLA215H1 , SLA225H1 , SLA333H1
      Polish: SLA216H1 , SLA226H1 , SLA229H1 , SLA236H1`, 3],
    ["ASMAJ0235", `1. CAS400H1
      2. 1.0 credit at any level of an Asian language (see Accepted Language Courses below)
      Accepted Language Courses EAS100Y1 , EAS101Y1 , EAS200Y1 , EAS201H1`, 2],
    ["ERMIN1407", `1. DTS201H5 and DTS202H5
      2. 2.5 credits from the list of electives below; 1.0 credits must be at the 300+level
      Electives: Anthropology: ANT209H5 , ANT350H5 Cinema Studies: CIN303H5 , CIN304H5. Students are invited to contact the department.`, 2],
    ["ASMAJ2207", `1. URB235H1 and URB236H1
      2. 2.5 credits in at least two of the following groups, including at least 0.5 credit at the 300-level or above
      Economics: ECO305H1 / ECO310H1 / ECO313H1 / ECO314H1
      Other: AFR250Y1 / ANT200Y1 / ANT318H1 / ANT347H1
      ARC253H1 / ARC331Y0 / ARC354H1`, 2],
    ["ERSPE1295", `1. 4.5 FRE credits to be completed within ONE area of concentration: - French Linguistics - French Cultural Studies
      Course Categories: French Linguistics : FRE325H5 , FRE355H5 , FRE376H5 , FRE377H5
      French Cultural Studies : FRE312H5 , FRE316H5 , FRE342H5 , FRE343H5`, 1],
  ])("is a note in %s", (_program, page, rules) => {
    const clauses = clausesOf(page);
    expect(clauses.slice(-1)[0]).toMatchObject({ advisory: true, req: null, credits: null });
    expect(clauses.filter((clause) => !clause.advisory)).toHaveLength(rules);
    // Saved ticks are kept by the place of a clause, so the lists keep theirs.
    expect(clauses).toHaveLength(page.split("\n").length);
  });

  it("is a note under a heading of its own (ASMIN1163, ASMAJ2745)", () => {
    expect(rulesOf(`1. GER460H1 / GER462H1
      Course Groups
      Centre for Jewish Studies Courses: CJS200H1 , CJS201H1 , CJS390H1 , CJS498Y1
      Anthropology Courses: ANT384H1 , ANT426H1`)).toEqual(["GER460H1 / GER462H1"]);
    expect(rulesOf(`2.5 credits of electives, from any of the courses listed in categories A to B below.
      a) Earth Surface Processes
      ESS224H1 , ESS241H1 , ESS245H1 , ESS311H1
      b) Paleoclimate
      ESS261H1 , ESS331H1 , ESS361H1 , ESS362H1`)).toHaveLength(1);
  });

  it("adds nothing to the progress of the program (ASMAJ1205)", () => {
    const completion = programOf(`(3.0 credits)
      1. SLA200H1 , SLA201H1
      2. 2.0 credits of language coursework in one language area chosen from the list below:
      Czech and Slovak: SLA105Y1 , SLA204Y1 , SLA214H1
      Estonian: EST100H1 , EST101H1 , EST200H1 , EST201H1`);
    const completed = { SLA105Y1: null, SLA204Y1: null, EST100H1: null };
    const { percent } = evaluateProgram({ id: "ASMAJ1205", completion } as DegreeProgram, completed, new Set());
    expect(percent).toBe(0);
  });
});

describe("courses that are required although a rule before them mentions a list", () => {
  it.each([
    ["their title says so (ASMAJ1445A)", `1. 3.0 credits from the list of stream courses below
      First year core courses: COG100H1 ; CSC108H1 ; PSY100H1 ; LIN102H1`],
    ["the rule takes all of them (ASSPE1868 in 2019-20)", `The following courses are required (2.0 credits), as listed below:
      SOC201H1 ; SOC202H1 ; SOC204H1 ; SOC254H1`],
    ["the paragraph states what to take (ASMAJ1625 in 2020-21)", `Some of the courses listed below may have prerequisites.
      One of the following: EST100Y1, FIN100Y1, FSL121Y1, GER100Y1`],
    ["the program asks for the following courses (SCSPE1160A)", `1. 4.0 credits of C- and D-level courses from the lists below.
      Co-op students complete the following Co-op-specific courses as part of their degree:
      Work Term Search Courses: COPB55H3 COPC98H3 COPC99H3 COPC01H3`],
    ["nothing refers to them (ASSPE1762)", `(14.0 credits, including at least 5.0 credits at the 300+ level)
      BIO120H1 , BIO130H1 ; CHM135H1 , CHM136H1`],
  ])("stay a rule when %s", (_reason, page) => {
    const last = clausesOf(page).at(-1)!;
    expect(last.advisory).toBe(false);
    expect(last.req).not.toBeNull();
  });
});

/** The status of the first rule of a page whose lists come below it. */
const firstStatus = (page: string, codes: string) => progressIn(programOf(page), codes)["0.0"]!.status;

describe("a rule that names lists printed elsewhere", () => {
  const groups = `Group A: Methods HST209H1 , HST250H1 , HST330H1 , HST440H1
    Group B: Cases JGE321H1 , JGE331H1 , ENV222H1 , ENV461H1
    Group C
    GGR203H1 , GGR314H1 , GGR413H1 , GGR416H1`;

  it.each([
    ["ASMIN0115", "1.0 additional credit from Group A below (note: some of these courses have prerequisites)", "HST209H1 HST440H1", "HST209H1 JGE321H1"],
    ["ASSPE1707", "1.0 credit from Groups A or B", "HST209H1 JGE321H1", "HST209H1 GGR203H1"],
    ["ASMIN1141", "An additional 1.0 credit from Groups A, B, C", "ENV461H1 GGR203H1", "GGR203H1"],
    ["ASMIN1939 in 2020-21", "1.0 credit from Groups A-C.", "JGE321H1 GGR203H1", "JGE321H1"],
    ["ASMIN1555", "0.5 credit from courses in Group A or B**", "JGE331H1", "GGR416H1"],
    ["ASMAJ2112", "1.0 additional credits from Group C, or Group A", "HST209H1 GGR203H1", "HST209H1 ENV461H1"],
    ["ASMAJ0115", "One 0.5 credit from Group A or one 0.5 credit from Group B below (note: some of these courses have prerequisites)", "ENV222H1", "GGR203H1"],
    ["ASMIN1141", "1.5 additional credits in any area from Group A, or 1.0 credit from Groups B, C", "ENV222H1 GGR203H1", "HST209H1 HST250H1"],
  ])("offers their courses (%s)", (_program, text, enough, tooFew) => {
    const page = `1. ${text}\n${groups}`;
    expect(firstStatus(page, enough)).toBe("met");
    expect(firstStatus(page, tooFew)).not.toBe("met");
  });

  it.each([
    ["ASMAJ1510", "0.5 credit at the 400-level from Group A", "HST440H1", "HST330H1"],
    ["ASMAJ1667", "Any course (0.5 credit) from 400-level courses from Group C.", "GGR413H1", "GGR314H1"],
    ["ASSPE1545", "1.0 credit from Group A (including at least 0.5 credit at the 300+ level).", "HST209H1 HST330H1", "HST209H1 HST250H1"],
    ["ERSPE1160", "0.5 credits at 300-level from Group C", "GGR314H1", "GGR413H1"],
    ["ERMAJ0727", "0.5 credit from Group A or B or C (below) at the 300-/400-level", "GGR314H1", "GGR203H1"],
  ])("keeps the level it asks for (%s)", (_program, text, right, wrong) => {
    const page = `1. ${text}\n${groups}`;
    expect(firstStatus(page, right)).toBe("met");
    expect(firstStatus(page, wrong)).not.toBe("met");
  });

  it("needs its amount from each list when it says so (ASSPE0908)", () => {
    const page = `1. At least 0.5 credit from each of Groups A, B, and C (see below for definitions).\n${groups}`;
    expect(clausesOf(page)[0]!.credits).toBe(1.5);
    expect(firstStatus(page, "HST209H1 JGE321H1 GGR203H1")).toBe("met");
    expect(firstStatus(page, "HST209H1 HST250H1 GGR203H1")).not.toBe("met");
  });

  it.each([
    ["ASMIN1252", "Applications : Any 3 courses (1.5 credits) from Group A; up to 0.5 credit can be from Group B."],
    ["ASMIN1667", "Any 3 courses (1.5 credits) from Group A. One course (0.5 credit) can be from Group B."],
    ["ASMAJ1076", "1.5 credits from among the courses in Group A, and B, with no more than 0.5 credit from Group B."],
    ["ASMIN0797", "1.5 credits from Groups A through B, of which only a maximum 0.5 credit can be from Group B: Cases"],
  ])("counts only so much of a list with a limit (%s)", (_program, text) => {
    const page = `1. ${text}\n${groups}`;
    expect(clausesOf(page)[0]!.credits).toBe(1.5);
    expect(firstStatus(page, "HST209H1 HST250H1 JGE321H1")).toBe("met");
    expect(firstStatus(page, "HST209H1 JGE321H1 JGE331H1")).not.toBe("met");
  });

  it("counts a course from part of a list once (ASSPE2112 in 2023-24)", () => {
    const page = `1. 1.0 credit from Group C, including at least one 0.5 credit course from Subgroup C(i)
      Group C: ANT253H1 , ANT327H1 , ANT340H1 , ANT425H1
      Subgroup C(i): ANT327H1 , ANT340H1`;
    expect(clausesOf(page)[0]!.credits).toBe(1);
    expect(firstStatus(page, "ANT253H1 ANT327H1")).toBe("met");
    expect(firstStatus(page, "ANT253H1 ANT425H1")).not.toBe("met");
  });

  it("knows the group another rule spells out (ASMIN1545)", () => {
    const page = `1. 1.0 credit from the Core Group or Group A:
      2. 0.5 credit from the Core Group: CAR215H1 , CAR220H1 , CAR221H1
      Group A - Courses on Caribbean Studies: CRI493H1 , HIS221H1 , HIS222H1 , HIS291H1`;
    // The second row needs a Core course of its own.
    expect(firstStatus(page, "CAR215H1 CAR220H1 HIS221H1")).toBe("met");
    expect(firstStatus(page, "CAR215H1 CAR220H1 HIS101Y1")).not.toBe("met");
  });

  it("reads the options it gives before the lists (ASSPE1252, ASMAJ0797)", () => {
    const page = `1. Either GGR491Y1 or one of GGR416H1 , GGR492H1 and one additional 0.5 credit 400 level course from Group A (1.0 credit).
      2. CIN230H1 (a Breadth Category 3 course) or CIN240H1 ; and at least 0.5 credit from Groups A through B\n${groups}`;
    expect(firstStatus(page, "GGR491Y1")).toBe("met");
    expect(firstStatus(page, "GGR416H1 HST440H1")).toBe("met");
    expect(firstStatus(page, "GGR416H1 HST209H1")).not.toBe("met");
    expect(progressIn(programOf(page), "CIN240H1 JGE321H1")["0.1"]!.status).toBe("met");
  });
});

describe("a rule that points at the lists below it", () => {
  it.each([
    ["ERMAJ1407", `1. 1.0 credits from the list of electives below; 0.5 credits must be at the 300+level
      Please note: Students may enrol in DTS301H5 and DTS401H5 more than once.
      Electives: Anthropology: ANT209H5 , ANT350H5 Cinema Studies: CIN303H5 , CIN204H5`, "ANT209H5 CIN303H5", "ANT209H5 CIN204H5"],
    ["ASMIN1337", `1. 1.0 credit from the groups listed below.
      Group A: PHL235H1 , PHL338H1 , PHL236H1 , PHL347H1
      Group B: RLG200H1 , RLG211H1 , RLG212H1 , RLG213H1`, "PHL235H1 RLG213H1", "PHL235H1"],
    ["ASMIN0135", `1. 1.0 credit from AMS courses (excluding AMS200H1 ) or from the eligible courses listed below.
      Eligible courses: ENG250H1 , HIS271Y1 , HIS316H1 , MUS306H1`, "AMS300H1 MUS306H1", "AMS200H1 MUS306H1"],
  ])("offers their courses (%s)", (_program, page, enough, tooFew) => {
    expect(firstStatus(page, enough)).toBe("met");
    expect(firstStatus(page, tooFew)).not.toBe("met");
  });

  it("offers the lettered lists under it (ASMIN1255)", () => {
    const completion = parseCompletionRequirements(`<p>1. 1.0 credit from one or more of the groups below:</p>
      <ol style="list-style-type: upper-alpha;"><li>Ethics/ Culture: ENV333H1, PHL273H1</li><li>Policy/ Politics: ENV350H1, POL384H1</li></ol>`);
    expect(progressIn(completion, "ENV333H1 POL384H1")["0.0"]!.status).toBe("met");
    expect(progressIn(completion, "ENV333H1")["0.0"]!.status).toBe("partial");
  });
});

describe("a rule about lists that courses alone cannot settle", () => {
  const all = "HST209H1 HST250H1 HST330H1 HST440H1 JGE321H1 JGE331H1 ENV222H1 ENV461H1 GGR203H1 GGR314H1 GGR413H1 GGR416H1";
  const groups = `Group A: Methods HST209H1 , HST250H1 , HST330H1 , HST440H1
    Group B: Cases JGE321H1 , JGE331H1 , ENV222H1 , ENV461H1
    Group C: Places GGR203H1 , GGR314H1 , GGR413H1 , GGR416H1`;

  it("settles an explicit minimum from each of two printed groups (ASMIN1407)", () => {
    const page = `1. 2.0 credits from Group A and B courses, with at least 1.0 credit from each group.\n${groups}`;
    expect(firstStatus(page, all)).toBe("met");
    expect(firstStatus(page, "HST209H1 HST250H1 HST330H1 HST440H1")).not.toBe("met");
  });

  it.each([
    ["ASMAJ1141", "3.5 credits from Groups A, B, C (including one or more credits from at least two of the three groups)"],
    ["ASMAJ2207", "2.5 credits in at least two of the following groups, including at least 0.5 credit at the 300-level or above"],
    ["ASMAJ1252", "Any 3 courses (1.5 credits) from Group A; up to 1.0 credit can be from Group B; up to 0.5 credit can be from Group C."],
    ["ASSPE0826", "Additional credits (excluding those already counted) from Groups A, B or C for a total of 2.0 credits"],
    ["ASMAJ0463", "1.0 credits from any of the courses below, of which 0.5 credits must have the CHC/JCA/JCR designator."],
    ["a group that is not on the page", "1.0 credit from Group A or Group D"],
  ])("is left to the student (%s)", (_program, text) => {
    expect(["unknown", "partial"]).toContain(firstStatus(`1. ${text}\n${groups}`, all));
  });

  it("does not open a list that needs permission (ASMAJ1618)", () => {
    const page = `1. 1.0 credit from Group D
      Group D (Further Courses) AFR351Y1 , INS201Y1 , TRN320H1 , and with permission of the director: TRN300H1`;
    expect(firstStatus(page, "TRN300H1 TRN320H1")).toBe("unknown");
    expect(clausesOf(page)[1]).toMatchObject({ advisory: true, req: null });
  });

  it("does not guess between two groups of one name", () => {
    const page = `1. 0.5 credit from Group A
      Group A: Methods HST209H1 , HST250H1 , HST330H1 , HST440H1
      Group A: Cases JGE321H1 , JGE331H1 , ENV222H1 , ENV461H1`;
    expect(firstStatus(page, "HST209H1 JGE321H1")).toBe("unknown");
  });
});

describe("a remark in brackets between two options", () => {
  it("does not end the choice (ASMAJ0797, ASMAJ1400 in 2018-19)", () => {
    expect(statusOf("CIN230H1 (a Breadth Category 3 course) or CIN240H1", "CIN230H1")).toBe("met");
    expect(statusOf("GER150H1 (to be taken within the first two years of studies) or GER310H1", "GER310H1")).toBe("met");
    expect(statusOf("ECO101H1 & ECO102H1 (with a combined average of at least 67%) or ECO105Y1", "ECO105Y1")).toBe("met");
  });

  it("still shows the condition of the option it is about", () => {
    expect(statusOf("GER150H1 (to be taken within the first two years of studies) or GER310H1", "GER150H1")).not.toBe("met");
    expect(statusOf("ECO101H1 & ECO102H1 (with a combined average of at least 67%) or ECO105Y1", "ECO101H1 ECO102H1")).not.toBe("met");
  });
});

describe("separate rules joined by and after a list", () => {
  it("needs the amount from each list even after a course title (SCMAJ0272B)", () => {
    const text = "1.5 credits from the following: PHYB56H3 Introduction to Quantum Physics PHYB21H3 Electricity and Magnetism PHYB52H3 Thermal Physics PHYB54H3 Mechanics: From Oscillations to Chaos and 2.0 credits from the following: ASTC02H3 Practical Astronomy ASTC25H3 Astrophysics MATC34H3 Complex Variables MATC46H3 Differential Equations II PHYC50H3 Electromagnetic Theory";
    const upper = "ASTC02H3 ASTC25H3 MATC34H3 MATC46H3";
    expect(statusOf(text, "PHYB56H3 PHYB21H3 PHYB52H3 " + upper)).toBe("met");
    expect(statusOf(text, "PHYB56H3 PHYB21H3 PHYC50H3 " + upper)).not.toBe("met");
    expect(statusOf(text, "PHYB56H3 PHYB21H3 PHYB52H3 PHYB54H3 ASTC02H3 ASTC25H3 MATC34H3")).not.toBe("met");
  });

  it("keeps the fixed course between two choices (SCMAJ1160, SCSPE1160A)", () => {
    const methods = "0.5 credit from the following: PSYA06H3 Introduction to Data Analysis STAB22H3 Statistics I STAB23H3 Introduction to Statistics for the Social Sciences and: PSYB06H3 Applied Statistical Analysis for Psychology & Neuroscience";
    const major = "Statistical Methods (1.0 credit) " + methods + " Notes : *1. Department of Psychology students are strongly encouraged to choose the PSYA06H3 course option.";
    expect(statusOf(major, "STAB22H3 PSYB06H3")).toBe("met");
    expect(statusOf(major, "PSYA06H3 STAB22H3")).not.toBe("met");
    expect(statusOf(major, "PSYB06H3")).not.toBe("met");
    const specialist = methods + " and 0.5 credit from the following: PSYC06H3 Advanced Statistical Analysis PSYC08H3 Advanced Data Analysis";
    expect(statusOf(specialist, "STAB23H3 PSYB06H3 PSYC08H3")).toBe("met");
    expect(statusOf(specialist, "STAB23H3 STAB22H3 PSYC08H3")).not.toBe("met");
    expect(statusOf("0.5 credit from the following: PSYA06H3 , STAB22H3 and STAB23H3", "STAB22H3")).toBe("met");
  });

  it("keeps a titled required course in front of a choice (SCMIN1811, SCMAJ2156)", () => {
    const text = "Foundations - 1.0 credit as follows: CITB04H3 City Politics and 0.5 credit from the following: CITB01H3 Canadian Cities and Planning GGRA03H3 Cities and Environments";
    expect(statusOf(text, "CITB04H3 CITB01H3")).toBe("met");
    expect(statusOf(text, "CITB01H3 GGRA03H3")).not.toBe("met");
  });

  it("reserves the remaining credits for the second list (SCMAJ1472)", () => {
    const text = "Advanced Foundations (1.5 credits) at least 1.0 credit must be taken from: NROC36H3 Molecular Neuroscience NROC61H3 Learning and Motivation NROC64H3 Sensorimotor Systems the remaining 0.5 credit should be taken from the following: BIOC14H3 Genes, Environment and Behaviour PSYC62H3 Drugs and the Brain";
    expect(statusOf(text, "NROC36H3 NROC61H3 PSYC62H3")).toBe("met");
    expect(statusOf(text, "NROC36H3 NROC61H3 NROC64H3")).not.toBe("met");
  });
});

describe("a course count with a title", () => {
  it("reads and/or inside a heading as part of its name (SCMAJ2015)", () => {
    const text = "At least two of International Relations and/or Comparative Politics (1.0 credit): POLB80H3 Introduction to International Relations I POLB81H3 Introduction to International Relations II POLB91H3 Introduction to Comparative Politics";
    expect(statusOf(text, "POLB80H3 POLB91H3")).toBe("met");
    expect(statusOf(text, "POLB80H3")).not.toBe("met");
  });

  it("counts work terms even if they earn zero credits (SCSPE2432B, SCSPE01332)", () => {
    const text = "Students must complete COPC71H3 – Management Co-op Work Term 1 and at least two of the following co-op work term courses: COPC72H3 – Management Co-op Work Term 2 COPC73H3 – Management Co-op Work Term 3 COPC79H3 – Entrepreneurial Co-op Work Term";
    const program = { id: "SCSPE2432B", completion: rule(text) } as DegreeProgram;
    const status = (...codes: string[]) => evaluateProgram(program, Object.fromEntries(codes.map((code) => [code, 0])), new Set()).clauses["0.0"]!.status;
    expect(status("COPC71H3", "COPC72H3", "COPC79H3")).toBe("met");
    expect(status("COPC71H3", "COPC73H3")).not.toBe("met");
    expect(status("COPC72H3", "COPC73H3", "COPC79H3")).not.toBe("met");
  });

  it("requires a separate work term beyond the international placement (SCSPE2431J)", () => {
    const page = `1. COPC80H3
      2. In addition, students must complete at least one of the following co-op work term courses: COPC72H3 – Management Co-op Work Term 2 COPC80H3 – International Co-op Work Term (in addition to the required international co-op work term listed above)`;
    expect(progressIn(programOf(page), "COPC80H3 COPC72H3")["0.1"]!.status).toBe("met");
    expect(progressIn(programOf(page), "COPC80H3")["0.1"]!.status).not.toBe("met");
  });
});

describe("headings that introduce options", () => {
  it("needs two complete selections, not five selections or parts of three (ASMAJ2207)", () => {
    const text = "Two of the following selections: 1.0 credit from the following First year Economics courses: ECO101H1 , ECO102H1 , ECO105Y1 ; 1.0 credit from the following First year Geography courses: GGR107H1 , GGR112H1 , and GGR124H1 ; 1.0 credit from the following First year Sociology courses: SOC100H1 , SOC150H1";
    expect(clauseOf(text).credits).toBe(2);
    expect(statusOf(text, "ECO105Y1 GGR107H1 GGR124H1")).toBe("met");
    expect(statusOf(text, "ECO105Y1 GGR107H1 SOC100H1")).not.toBe("met");
  });

  it("continues an elective list across semicolons until the next amount (ASMAJ2655, ASMIN1006)", () => {
    const lab = "0.5 credit laboratory course from: CSB472H1 , CSB474H1 ; EEB460H1";
    expect(statusOf(lab, "CSB474H1")).toBe("met");
    expect(statusOf(lab, "EEB460H1")).toBe("met");
    const text = "1.0 credits: BIO120H1 ; BIO220H1 0.5 credits in organismal biology from: BIO251H1 ; EEB263H1 ; EEB266H1 0.5 credits in core ecology and evolution from: EEB314H1 ; EEB318H1 ; EEB319H1";
    expect(clauseOf(text).credits).toBe(2);
    expect(statusOf(text, "BIO120H1 BIO220H1 EEB266H1 EEB319H1")).toBe("met");
    expect(statusOf(text, "BIO120H1 BIO220H1 EEB263H1 EEB266H1")).not.toBe("met");
  });

  it("counts the minimum from the first list toward both lists combined (ASMAJ2027B, ASMAJ2276B)", () => {
    const text = "2.5 credits from electives in composition, music technology, music history, culture and theory, and music and health, of which at least 1.5 credits must be completed from composition or music technology courses: Composition or music technology courses : CMU113H1 ; CMU314Y1 ; CMU414H1 ; DMU313H1 Music history, culture and theory, and music and health courses: HMU200+ level courses ; JMU210H1 ; JMU215H1";
    expect(statusOf(text, "CMU314Y1 CMU414H1 JMU215H1 HMU425H1")).toBe("met");
    expect(statusOf(text, "CMU314Y1 CMU414H1 CMU113H1 DMU313H1")).toBe("met");
    expect(statusOf(text, "CMU314Y1 JMU210H1 JMU215H1 HMU425H1")).not.toBe("met");
  });

  it("leaves conditional offerings and approvals out of the automatic choice (ASFOC0652A, ASMAJ2289)", () => {
    const focus = "1.0 credit from the following list, including at least 0.5 credit at the 300+ level. HIS230H1 , HIS310H1 , HIS417H1 Some offerings of HIS357H1 , HIS389H1 may also count towards this focus. Check with the department for current offerings.";
    expect(statusOf(focus, "HIS230H1 HIS310H1")).toBe("met");
    expect(statusOf(focus, "HIS230H1 HIS357H1")).not.toBe("met");
    const stats = "1.0 credit from remaining STA300+ level courses not used toward other program requirements in the following list: STA303H1 , STA304H1 , STA305H1 ( STA399H1 and STA399Y1 may be considered on a case by case basis with the approval of the Associate Chair, Undergraduate Studies (Statistics)).";
    expect(statusOf(stats, "STA303H1 STA305H1")).toBe("met");
    expect(statusOf(stats, "STA303H1 STA399H1")).not.toBe("met");
    expect(statusOf(stats, "STA303H1 STA310H1")).not.toBe("met");
    expect(JSON.stringify(clauseOf(stats).req)).toContain("with the approval");
  });
});

describe("whole alternatives in a list that also offers individual courses", () => {
  it.each([
    ["ASMAJ0482", "MAT130H1 / MAT135H1 , MAT136H1 , ( MAT148H1 , MAT149H1 )/ MAT137Y1 , ( MAT158H1 , MAT159H1 )/ MAT157Y1 , PHY131H1 , PHY132H1"],
    ["ASMAJ1003", "JMB170Y1 / MAT130H1 / MAT135H1 / MAT136H1 / ( MAT148H1 , MAT149H1 )/ MAT137Y1 / ( MAT158H1 , MAT159H1 )/ MAT157Y1 / PHY131H1 / PHY132H1"],
  ])("keeps each calculus pair intact in %s", (_id, options) => {
    const text = `1.0 credit from ${options}`;
    expect(statusOf(text, "MAT148H1 MAT158H1")).not.toBe("met");
    expect(statusOf(text, "MAT148H1 PHY132H1")).not.toBe("met");
    for (const courses of ["MAT148H1 MAT149H1", "MAT157Y1", "PHY131H1 PHY132H1"]) {
      expect(statusOf(text, courses)).toBe("met");
    }
  });

  it("keeps open-ended gateway options together (ASMAJ1228)", () => {
    const text = "1.0 credit from gateway 100-level courses. Possibilities include but are not limited to: ( MUN100H1 and MUN110H1 ) or ( CAS100H1 and MUN120H1 ) or ECO105Y1";
    expect(statusOf(text, "MUN100H1 CAS100H1")).not.toBe("met");
    expect(statusOf(text, "MUN100H1 MUN110H1")).toBe("met");
  });

  it("accepts the year option even when the other code lacks its campus digit (ASMAJ1762)", () => {
    const text = "( MAT158H1 , MAT159H/ MAT157Y1 )";
    expect(statusOf(text, "MAT157Y1")).toBe("met");
    expect(statusOf(text, "MAT158H1")).not.toBe("met");
  });
});

describe("a credit from one language (ASMAJ1626)", () => {
  it("keeps languages with a shared subject separate and respects pairs under a heading", () => {
    const text = "1.0 credit from one the following languages: French: ( FSL100H1 and FSL102H1 )/ ( FSL120H1 and FSL122H1 ) Polish: SLA106H1 and SLA116H1 Bosnian, Croatian, and Serbian: SLA117H1 and SLA118H1";
    expect(statusOf(text, "FSL100H1 FSL120H1")).not.toBe("met");
    expect(statusOf(text, "SLA106H1 SLA118H1")).not.toBe("met");
    expect(statusOf(text, "FSL120H1 FSL122H1")).toBe("met");
    expect(statusOf(text, "SLA117H1 SLA118H1")).toBe("met");
  });

  it("allows two French options while keeping the consultation route manual", () => {
    const text = "1.0 credit from one of the following languages, or 1.0 credit in non-language courses related to your chosen language of study, selected in consultation with the Program Coordinator: French: FSL420H1 / FSL442H1 / FSL443H1 German: GER300Y1 / ( GER370H1 and GER372H1 )/ GER400H1";
    expect(statusOf(text, "FSL420H1 GER400H1")).not.toBe("met");
    expect(statusOf(text, "GER370H1 GER400H1")).not.toBe("met");
    expect(statusOf(text, "FSL420H1 FSL443H1")).toBe("met");
    expect(JSON.stringify(clauseOf(text).req)).toContain("selected in consultation");
  });
});

describe("references to another course list", () => {
  it("includes unused courses from the immediately preceding list (ASSPE1682)", () => {
    const page = programOf(`1. 1.0 credit from the following language courses: CLT141Y1 / CLT242Y1 / CLT243H1 / CLT244H1
      2. 1.0 credit from the list above and/or SMC165H1 / MST226H1 / CLT250H1`);
    expect(progressIn(page, "CLT141Y1 CLT243H1 SMC165H1")["0.1"]!.status).toBe("met");
    expect(progressIn(page, "CLT141Y1 SMC165H1")["0.1"]!.status).not.toBe("met");
  });

  it.each([
    ["ASMAJ0235", "1.0 additional credit from Group A or B, OR 1.0 credit at any level of an Asian language (see Accepted Language Courses below)"],
    ["ASMIN0235", "1.0 credit from Group A or B (excluding 100-level courses), or at any level in an Asian language (see Accepted Language Courses below)"],
  ])("resolves only the named language appendix as a separate option in %s", (_id, text) => {
    const page = `1. ${text}
      Group A: Social Science AFR389H1 , CAS200H1 , CAS201H1 , CAS202H1
      Group B: Humanities BPM214H1 , CAS310H1 , CAS320H1 , CAS350H1
      Accepted Language Courses EAS100Y1 , EAS101Y1 , EAS200Y1 , EAS201H1`;
    expect(firstStatus(page, "EAS100Y1")).toBe("met");
    expect(firstStatus(page, "CAS200H1 BPM214H1")).toBe("met");
    expect(firstStatus(page, "CAS200H1 EAS201H1")).not.toBe("met");
    expect(firstStatus(page.replace("Accepted Language Courses EAS", "Other Courses EAS"), "EAS100Y1")).not.toBe("met");
  });
});

it("keeps approval on the substitute for the listed courses (ERCER0714)", () => {
  const text = "3.0 credits are required. FAH289H5 FAH310H5 FAH451H5 VST410Y5 FAH479H5 or FAH498H5 or another course in which the study of curating is foregrounded (this course must be approved for certificate credit in advance; see Undergraduate Counsellor)";
  const fixed = "FAH289H5 FAH310H5 FAH451H5 VST410Y5";
  expect(statusOf(text, fixed + " FAH498H5")).toBe("met");
  expect(statusOf(text, fixed + " FAH490H5")).not.toBe("met");
  expect(JSON.stringify(clauseOf(text).req)).toContain("this course must be approved");
});

it("uses the amount printed inside the heading for a titled choice (SCMIN1810)", () => {
  const text = "Applications (1.5 credits at the C- or D-level, from the following): CITC01H3 Urban Communities and Neighbourhoods Case Study: East Scarborough CITC02H3 Placements in Community Development CITC03H3 Housing Policy and Planning CITC04H3 Current Municipal and Planning Policy and Practice in Toronto";
  expect(clauseOf(text).credits).toBe(1.5);
  expect(statusOf(text, "CITC01H3 CITC02H3 CITC03H3")).toBe("met");
  expect(statusOf(text, "CITC01H3 CITC02H3")).not.toBe("met");
});

it("continues the list after an example within a subject pool (ASSPE1762)", () => {
  const text = "An additional 1.0 credit at the 4th year level from the following list: any other BCH 400-series course including the 4th year BCH research project courses (see NOTE 2), BCB420H1 , CHM447H1 , MGY420H1 , MGY425H1";
  expect(statusOf(text, "CHM447H1 MGY420H1")).toBe("met");
  expect(statusOf(text, "BCH440H1 BCB420H1")).toBe("met");
  expect(statusOf(text, "BCH310H1 BCB420H1")).not.toBe("met");
});

describe("lists following a campus choice", () => {
  it("treats the prerequisite reminder as part of the electives heading (ERMAJ1443)", () => {
    const page = `1. 1.5 additional credits in WGS at any level or from the list of electives below
      Electives : Students are responsible for checking the co- and prerequisites for all courses. Anthropology: ANT211H5 or ANT331H5 or ANT335H5 Classical Civilization: CLA319H5`;
    expect(clausesOf(page)[1]!.advisory).toBe(true);
    expect(firstStatus(page, "ANT211H5 ANT335H5 CLA319H5")).toBe("met");
    expect(firstStatus(page, "ANT211H5 ANT335H5")).not.toBe("met");
  });

  it.each([" ", "\n"])("accepts either distribution across two groups (SCMAJ1160M, SCSPE1160M/N) %j", (gap) => {
    const page = `1. Psychosocial and Psychobiological Breadth (1.5 credits): Students are required to take 1.0 credit from one group and 0.5 credit from the other group:${gap}Psycho-Social Grouping PSYB38H3 PSYC15H3 PSYC17H3
      Psycho-Biological Grouping PSYB55H3 PSYB64H3 PSYC31H3`;
    expect(clausesOf(page).filter((clause) => !clause.advisory)).toHaveLength(1);
    expect(firstStatus(page, "PSYB38H3 PSYC15H3 PSYB55H3")).toBe("met");
    expect(firstStatus(page, "PSYB38H3 PSYB64H3 PSYC31H3")).toBe("met");
    expect(firstStatus(page, "PSYB38H3 PSYC15H3 PSYC17H3")).not.toBe("met");
  });

  it("stops optional concentrations before the next numbered rule (SCSPE24320)", () => {
    const page = `1. Concentration Courses – 1.5 credits from: MGEC11H3 MGSC05H3 MGSC10H3 MGSC14H3 MGSC35H3 MGSD15H3 MGSD55H3
      Based on courses selected, students can obtain the following concentrations within the Management Strategy stream:
      Quantitative Strategy and Analysis : MGSC10H3 , MGEC11H3 and MGSD55H3
      Technology Strategy : MGSC10H3 , MGSC35H3 , and [ MGSD15H3 or MGSD55H3 ]
      2. Advanced Course – 0.5 credit: MGSD01H3`;
    expect(clausesOf(page).map((clause) => clause.advisory)).toEqual([false, true, true, true, false]);
  });
});
