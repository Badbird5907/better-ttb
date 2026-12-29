import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements, parseCoursePool } from "../src";
import type { ClauseProgress, DegreeProgram, ProgramClause } from "../src";

// Wording is shortened from the official calendars; each test names a program that uses it.

/** The clause the calendar sentence becomes when it is one rule of a program. */
function clauseOf(text: string): ProgramClause {
  const completion = parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);
  const clauses = completion.sections.flatMap((section) => section.clauses);
  expect(clauses).toHaveLength(1);
  return clauses[0]!;
}

function progressOf(text: string, codes: string): ClauseProgress {
  const completion = parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as unknown as DegreeProgram, completed, new Set()).clauses["0.0"]!;
}

/** What a student with these courses (separated by spaces) sees for the rule. */
const statusOf = (text: string, codes: string) => progressOf(text, codes).status;

describe("the subject of a level rule", () => {
  it.each([
    ["ERMAJ0714", "1.0 credit of FAH or VCC or VST at the 300/400 level", "VCC338H5 VST410H5"],
    ["ERMAJ0615", "2.0 credits in FAH or VCC at the 300/400 level", "FAH337H5 FAH385H5 VCC338H5 VCC405H5"],
    ["ERMIN1135", "1.0 credit of FRE at the 300/400 level.", "FRE342H5 FRE442H5"],
    ["ASMIN0120", "1.0 credit of FSL or FRE courses at the 200+ level", "FSL221Y1"],
    ["ASSPE2599", "1.0 credit from 300-level or higher MAT (or APM) courses (in addition to APM462H1).", "MAT401H1 MAT402H1"],
  ])("is read from before or after the level in %s", (_program, text, codes) => {
    expect(statusOf(text, codes)).toBe("met");
    expect(statusOf(text, "CSC301H5 CSC302H5 HIS301H1 HIS302H1")).toBe("unmet");
  });

  it("still refuses a course of the right subject at another level (ASMIN0120)", () => {
    expect(statusOf("1.0 credit of FSL or FRE courses at the 200+ level", "FSL121Y1")).toBe("unmet");
  });

  it("leaves a level rule about unnamed courses for the student to check (ASMAJ0115)", () => {
    const text = "Of the courses chosen, at least 2.0 credits must be at the 300+ level, of which a 0.5 credit must be at the 400-level.";
    expect(statusOf(text, "CSC301H1 CSC302H1 CSC401H1 CSC402H1 CSC403H1")).toBe("unknown");
  });
});

describe("lists of subjects", () => {
  it.each([
    ["ASMAJ0115", "2.0 credits from INS, JFP, JIG or JPI (note: some of these courses have prerequisites)", "INS201Y1 JFP450H1 JIG322H1"],
    ["ASMAJ0826", "2.0 credits from CRI100H1/ ECO/ HIS/ PHL/ POL/ PSY/ SOC", "PHL100Y1 POL101H1 SOC100H1"],
    ["ASMAJ1451", "Additional 1.0 credit from CLA/GRK/LAT", "GRK101H1 LAT101H1"],
    ["ASMAJ2207", "1.5 credits in URB or JGU courses", "URB301H1 JGU346H1 URB432H1"],
    ["SCMAJ1620", "2.5 additional credits in ENG and FLM courses", "ENGB01H3 ENGC02H3 ENGD03H3 FLMB75H3 FLMC75H3"],
    ["SCMAJ2015", "1.0 credit in POL or PPG courses", "POLB56H3 PPGC67H3"],
  ])("accept a course of every listed subject in %s", (_program, text, codes) => {
    expect(statusOf(text, codes)).toBe("met");
    expect(statusOf(text, "CHM135H1 CHM136H1 CHM247H1 CHM249H1 CHM220H1")).toBe("unmet");
  });

  it("stand beside named courses as one more option (ASMIN1135)", () => {
    const text = "0.5 credit selected from CDN202H1, JFG388H1/ JFL388H1, or any FRE or FCS half-course at the 200+ level";
    for (const code of ["CDN202H1", "FRE272H1", "FCS390H1"]) expect(statusOf(text, code)).toBe("met");
    for (const code of ["FCS195H1", "CSC207H1"]) expect(statusOf(text, code)).toBe("unmet");
  });

  it("may each carry a level with a hyphen (ASSPE1944 in older calendars)", () => {
    const text = "0.5 credit from PHY-300 level courses/PHY-400 level courses/ JPE395H1/ JPE493H1, excluding JPH311H1";
    for (const code of ["PHY356H1", "PHY489H1", "JPE395H1"]) expect(statusOf(text, code)).toBe("met");
    for (const code of ["PHY256H1", "JPH311H1", "CHM326H1"]) expect(statusOf(text, code)).toBe("unmet");
  });

  it.each([
    ["ASMAJ0151", "2.0 credits chosen from other Department for the Study of Religion courses carrying any of the following designators: RLG, JAR, JCR, JPR", "RLG100Y1 JAR120H1 JPR364H1", "CSC110Y1 HIS102Y1"],
    ["ASMAJ1021", "1.5 credits from: courses carrying the CHC designator, RLG100Y1/ RLG280Y1", "RLG100Y1 CHC200H1", "RLG200H1 HIS102Y1"],
    ["ASMIN1400", "1.0 credit in courses with a GER designator, but cannot be GER400H1 or GER401H1.", "GER300Y1", "GER400H1 GER401H1"],
  ])("can be called designators in %s", (_program, text, accepted, refused) => {
    expect(statusOf(text, accepted)).toBe("met");
    expect(statusOf(text, refused)).toBe("unmet");
  });

  it("leaves a designator minimum over groups listed elsewhere to the student (ASMAJ1231 in older calendars)", () => {
    const text = "4.5 credits from the following elective courses, with at least 1.5 credits from courses with an SMC/CHC/CLT/MST designator. Students can choose courses from all four groups.";
    expect(statusOf(text, "MST201H1 MST202H1 CHC200H1")).toBe("unknown");
  });

  it("applies the level to every subject of the list (SCMAJ1165)", () => {
    const text = "0.5 credit from any C- or D-level MAT, STA, or CSC course, excluding STAC32H3, STAC53H3 and STAD29H3";
    for (const code of ["MATC01H3", "STAC58H3", "CSCD01H3"]) expect(statusOf(text, code)).toBe("met");
    for (const code of ["MATB41H3", "STAC32H3", "STAD29H3"]) expect(statusOf(text, code)).toBe("unmet");
  });

  it("does not ignore a condition a course code cannot show (ASCER0120)", () => {
    expect(statusOf("2.0 FSL or FRE credits taught in French.", "FRE180H1 FRE181H1 FRE272H1 FRE273H1")).toBe("partial");
  });
});

describe("open-ended levels", () => {
  it.each([
    ["ERMIN1160", "1.0 credit in PSY at the 300 level or above, excluding PSY399H5, PSY400Y5 and PSY406H5", "PSY410H5 PSY420H5", "PSY210H5 PSY220H5"],
    ["ERMAJ0797", "2.0 credits of CIN (or cross-listed courses) at the 200-level or above", "CIN401H5 CIN402H5 CIN403H5 CIN404H5", "CIN101H5 CIN102H5"],
    ["ASSPE1478", "1.0 credit from 300-level or higher ECO courses", "ECO406H1 ECO431H1", "ECO200Y1"],
    ["ASMAJ0110", "0.5 credit: EEB 400-series level course", "EEB440H1", "EEB340H1"],
  ])("count higher courses in %s", (_program, text, accepted, refused) => {
    expect(statusOf(text, accepted)).toBe("met");
    expect(statusOf(text, refused)).toBe("unmet");
  });

  it("keeps the exclusions that follow the level (ERMIN1160)", () => {
    const text = "1.0 credit in PSY at the 300 level or above, excluding PSY399H5, PSY400Y5 and PSY406H5";
    expect(statusOf(text, "PSY399H5 PSY406H5")).toBe("unmet");
  });

  it("accepts the named courses beside the subject (ERMIN0797)", () => {
    const text = "1.0 credit from any remaining CIN courses at the 200 level or above, VCC205H5, GER353H5, PHL221H5.";
    expect(statusOf(text, "CIN401H5 PHL221H5")).toBe("met");
    expect(statusOf(text, "CIN101H5 PHL222H5")).toBe("unmet");
  });

  it("keeps a plain level exact", () => {
    expect(statusOf("0.5 credit from 300-level ECO courses", "ECO406H1")).toBe("unmet");
  });
});

describe("UTSC letter levels", () => {
  it.each([
    ["SCMIN2289", "0.5 credit must be chosen from any C- or D-level STA course (excluding STAC32H3, STAC53H3 and STAD29H3).", "STAC58H3", "STA130H1 STAB22H3 STAC32H3"],
    ["SCSPE2431Q", "0.5 credit at the D-level in CSC courses.", "CSCD43H3", "CSC108H1 CSCC43H3"],
    ["SCMAJ1666P", "At least 1.0 credit at the C- or D-level from EES courses", "EESC03H3 EESC04H3", "EESB03H3 EESB15H3"],
    ["SCMAJ1666H", "2.5 credits at the C- and/or D-level in GGR courses", "GGRC02H3 GGRC10H3 GGRC13H3 GGRD08H3 GGRD14H3", "GGRA02H3 GGRB02H3 GGRB05H3 GGRB13H3 GGRB28H3"],
    ["SCMAJ1688", "1.0 credits in any C- or D-level CSC courses.", "CSCC01H3 CSCD01H3", "CSCA08H3 CSCB07H3"],
    ["SCMIN1688", "CSC electives, 1.0 credit as follows: Any C- or D-level CSC courses*", "CSCC01H3 CSCC09H3", "CSC108H1 CSC148H1"],
  ])("limit the courses of a subject in %s", (_program, text, accepted, refused) => {
    expect(statusOf(text, accepted)).toBe("met");
    expect(statusOf(text, refused)).toBe("unmet");
  });

  it("read the minimum of a subject rule as part of it (SCMIN1666H)", () => {
    const text = "3.0 credits in GGR courses, of which at least 1.0 credit must be at the C- or D-level";
    expect(clauseOf(text).credits).toBe(3);
    expect(statusOf(text, "GGRA02H3 GGRA03H3 GGRB02H3 GGRB05H3 GGRC02H3 GGRC10H3")).toBe("met");
    expect(statusOf(text, "GGRA02H3 GGRA03H3 GGRB02H3 GGRB05H3 GGRB13H3 GGRB28H3")).toBe("partial");
  });
});

describe("minimums inside an amount", () => {
  it("may name several levels (ASMAJ1451)", () => {
    const text = "4.0 credits from LAT courses, of which 1.0 credit must be at the 300-level and 1.0 credit at the 400-level";
    expect(statusOf(text, "LAT101H1 LAT102H1 LAT201H1 LAT202H1 LAT350H1 LAT351H1 LAT430H1 LAT431H1")).toBe("met");
    expect(statusOf(text, "LAT101H1 LAT102H1 LAT201H1 LAT202H1 LAT350H1 LAT351H1 LAT352H1 LAT353H1")).toBe("partial");
  });

  it("may stand in brackets before the list (ASSPE1545)", () => {
    const text = "2.0 credits from the Core Group (including at least 1.0 credit at the 300+ level, at least 0.5 credit of which must be at the 400-level): "
      + "CAR215H1, CAR220H1, CAR221H1, CAR225H1, CAR315H1, CAR316H1, CAR421H1";
    expect(clauseOf(text).credits).toBe(2);
    expect(statusOf(text, "CAR215H1 CAR220H1 CAR315H1 CAR421H1")).toBe("met");
    expect(statusOf(text, "CAR215H1 CAR220H1 CAR221H1 CAR225H1")).toBe("partial");
    expect(statusOf(text, "CAR215H1 CAR220H1 CAR315H1 CAR316H1")).toBe("partial");
  });

  it("may come between the total and its list (ASMAJ1228 in older calendars)", () => {
    const text = "2.0 FCE of complementary courses, at least 1.0 FCE of which must be at the 300+ series level, from: GGR239H1; HIS241H1; HIS242H1; PHL278H1; HIS300H1; HIS343Y1";
    expect(statusOf(text, "GGR239H1 HIS241H1 HIS343Y1")).toBe("met");
    expect(statusOf(text, "GGR239H1 HIS241H1 HIS242H1 PHL278H1")).toBe("partial");
  });

  it("may follow the total as a sentence of its own (ASMIN2015)", () => {
    const text = "1.5 POL/ JPA/ JPF credits. Of these, at least 1.0 credit must be at the 300+ level.";
    expect(statusOf(text, "POL101H1 JPA331H1 JPF455H1")).toBe("met");
    expect(statusOf(text, "POL101H1 POL106H1 JPA331H1")).toBe("partial");
    expect(statusOf(text, "BIO120H1 CHM301H1 CHM302H1")).toBe("unmet");
  });

  it.each([
    ["ASMIN1438", "1.0 credit from 300+ level ECO courses, including at least 0.5 credit from ECO313H1/ ECO314H1", "ECO313H1", "ECO325H1 ECO326H1"],
    ["ASMIN1451", "1.0 credit from CLA courses, including CLA160H1/ CLA170H1", "CLA160H1", "CLA201H1 CLA204H1"],
    ["ERSPE2722", "1.0 credits of ECO at the 300/400-level of which at least 0.5 credits must be chosen from ECO348H5, ECO349H5", "ECO349H5", "ECO302H5 ECO402H5"],
  ])("that name courses stay required without adding credits in %s", (_program, text, named, others) => {
    expect(clauseOf(text).credits).toBe(1);
    expect(progressOf(text, named).matchedCourses).toEqual([named]);
    expect(statusOf(text, others)).toBe("partial");
    expect(progressOf(text, "POL301H1 POL302H1").matchedCourses).toEqual([]);
  });
});

describe("a limit on what counts", () => {
  it("does not become a list of required courses (ASMIN1645)", () => {
    const text = "Only 1.0 credit from 100-level ENG courses may be counted. We do not accept ENG100H1, ENG102H1, or any CR/NCR courses toward our programs.";
    expect(clauseOf(text).req).toMatchObject({ kind: "text" });
    expect(progressOf(text, "ENG100H1 ENG102H1 ENG140Y1")).toMatchObject({ status: "unknown", matchedCourses: [] });
  });
});

describe("two amounts in one rule", () => {
  it("are both required when each has its own list (ASSPE1006)", () => {
    const text = "0.5 credit in computational science from: EEB125H1/ CSC108H1/ CSC148H1, and 0.5 credit in statistics from: EEB225H1/ STA220H1/ STA257H1";
    expect(clauseOf(text).credits).toBe(1);
    expect(statusOf(text, "CSC108H1")).toBe("partial");
    expect(statusOf(text, "CSC108H1 CSC148H1")).toBe("partial");
    expect(statusOf(text, "CSC108H1 STA220H1")).toBe("met");
  });

  it("are both required when the page only puts a space between them (ERMIN0615)", () => {
    const text = "1.5 credits in FAH at the 200 level 1.5 credits in FAH/VCC/VST at the 300/400 level";
    expect(clauseOf(text).credits).toBe(3);
    expect(statusOf(text, "FAH202H5 FAH215H5 FAH216H5")).toBe("partial");
    expect(statusOf(text, "FAH202H5 FAH215H5 FAH216H5 FAH337H5 VCC338H5 VST410H5")).toBe("met");
  });

  it("stay alternatives when joined by 'or'", () => {
    const text = "0.5 credit from CSC108H1/ CSC148H1, or 0.5 credit from STA220H1/ STA257H1";
    expect(statusOf(text, "CSC108H1")).toBe("met");
    expect(statusOf(text, "STA257H1")).toBe("met");
  });
});

describe("credits stated without the word 'courses'", () => {
  it.each([
    ["ERSPE1775", "1.5 additional ANT credits of which:", 1.5, "ANT202H5 ANT305H5 ANT306H5"],
    ["ERMAJ2015", "2.0 additional POL credits", 2, "POL111H5 POL112H5 POL209H5 POL218Y5"],
    ["ERMAJ0231", "2.5 additional credits in PHL", 2.5, "PHL101H5 PHL204H5 PHL210Y5 PHL220H5"],
    ["ERSPE1478", "1.5 additional 300+ level ECO credits, including at least 0.5 at the 400 level", 1.5, "ECO302H5 ECO303H5 ECO400Y5"],
  ])("are a rule, not a note, in %s", (_program, text, credits, codes) => {
    expect(clauseOf(text)).toMatchObject({ advisory: false, credits });
    expect(statusOf(text, codes)).toBe("met");
    expect(statusOf(text, "CSC108H5 CSC148H5 CSC207H5")).toBe("unmet");
  });

  it("stay a manual check when the campus or department cannot be read (ERSPE2364)", () => {
    const text = "5.5 additional UTM BIO or JCB credits. At least 5.0 of these credits must be at the 300 level or above";
    expect(clauseOf(text)).toMatchObject({ advisory: false, credits: 5.5 });
    expect(statusOf(text, "CSC301H5 CSC302H5")).toBe("unknown");
  });

  it("do not turn a recommendation into a rule", () => {
    expect(clauseOf("Students are encouraged to take 1.0 additional credit in POL.").advisory).toBe(true);
  });
});

describe("credit ranges", () => {
  it.each([
    ["ASMAJ1019", "3.0 to 4.0 credits from any NMC courses", 3, "NMC101H1 NMC102H1 NMC103H1 NMC104H1 NMC251H1 NMC255H1"],
    ["ASMAJ2289", "1.0 to 1.5 credits from STA130H1, CSC108H1/ CSC148H1, MAT137Y1.", 1, "STA130H1 CSC108H1"],
    ["ASMIN1029", "0.5 or 1.0 credit from EDS360H1, EDS360Y1, VIC435H1", 0.5, "EDS360H1"],
  ])("ask for the lower amount in %s", (_program, text, credits, codes) => {
    expect(clauseOf(text).credits).toBe(credits);
    expect(statusOf(text, codes)).toBe("met");
  });

  it("do not join two separate amounts", () => {
    expect(clauseOf("1.0 credit from CSC108H1, CSC148H1, CSC165H1 and 0.5 credit from STA130H1, STA220H1").credits).toBe(1.5);
  });
});

describe("parseCoursePool with letter levels and either word order", () => {
  it.each([
    ["at the C-level in PHL", { subject: "PHL", levels: [300] }],
    ["PHL courses at the C- or D-level", { subject: "PHL", levels: [300, 400] }],
    ["at the B-level or higher in CSC courses", { subject: "CSC", minLevel: 200 }],
  ])("reads '%s'", (text, pool) => {
    expect(parseCoursePool(text)).toMatchObject({ kind: "pool", ...pool });
  });

  it("reads nothing when part of the condition is not understood", () => {
    expect(parseCoursePool("C-level PHL courses with a grade of 70%")).toBeNull();
    expect(parseCoursePool("at the C-level in courses approved by the department")).toBeNull();
  });
});
