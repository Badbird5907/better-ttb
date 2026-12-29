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
    const text = "( PSL300H1 , PSL301H1 )/ PSL302Y1 ; CSB349H1 / PSL350H1 ; any two of: NFS382H1 , NFS386H1 ; NFS302H1";
    expect(statusOf(text, "PSL302Y1 PSL350H1 NFS386H1 NFS302H1")).toBe("met");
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
    expect(clauseOf(options).req.kind).toBe("text");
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
