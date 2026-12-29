import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src";

function progress(text: string, codes: string, key = "0.0") {
  const html = text.startsWith("<") ? text : `<ol><li>${text}</li></ol>`;
  const completion = parseCompletionRequirements(`<p>(9.0 credits)</p>${html}`);
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses[key]!;
}

describe("explicit campus restrictions", () => {
  it.each([
    ["ERMAJ1944", "2.0 credits from UTM PHY or JCP courses at the 300 or 400-level", "PHY324H5 PHY325H5 JCP333H5 PHY343H5"],
    ["ERSPE1118", "1.0 credit from UTM CHM/BIO courses at the 400 level.", "CHM412H5 BIO403H5"],
    ["ERSPE0482", "1.0 additional BIO credit taken at U of T Mississauga campus", "BIO403H5 BIO405H5"],
    ["ASMAJ0151 (2021-22)", "1.0 RLG credit at the 100-level chosen from courses offered at the St. George campus", "RLG101H1 RLG102H1"],
  ])("checks the campus on every subject in %s", (_, text, codes) => {
    expect(progress(text, codes).status).toBe("met");
    expect(progress(text, codes.replace(/H[15]/g, "H3")).earnedCredits).toBe(0);
    expect(progress(text, codes.replace(/H[15]/g, codes.endsWith("5") ? "H1" : "H5")).earnedCredits).toBe(0);
  });

  it("keeps both level minimums inside the UTM amount in ERSPE2364", () => {
    const text = "5.5 additional UTM BIO or JCB credits. At least 5.0 of these credits must be at the 300 level or above, of which at least 1.0 must be at the 400 level";
    const upper = "BIO301H5 BIO302H5 BIO303H5 BIO304H5 BIO305H5 BIO306H5 BIO307H5 BIO308H5";
    const valid = `${upper} BIO201H5 BIO403H5 BIO405H5`;
    expect(progress(text, valid)).toMatchObject({ status: "met", earnedCredits: 5.5, requiredCredits: 5.5 });
    for (const other of ["BIO301H5", "BIO405H5"]) {
      expect(progress(text, valid.replace(other, "BIO202H5")).status).not.toBe("met");
    }
    expect(progress(text, valid.replaceAll("H5", "H1")).earnedCredits).toBe(0);
  });
});

describe("subject labels and lists", () => {
  it("reads the repeated subject once in ASSPE2737 (2020-21)", () => {
    const text = "1.5 FCE from BCH370H1/ CSB428H1/BCH400-level BCH courses. Excludes BCH472Y1, BCH473Y1, BCH478H1, BCH479H1";
    expect(progress(text, "BCH210H1 BCH242Y1 BCH473Y1 BCH478H1").earnedCredits).toBe(0);
    expect(progress(text, "BCH422H1 BCH425H1 BCH426H1").status).toBe("met");
    expect(progress(text, "BCH370H1 CSB428H1 BCH426H1").status).toBe("met");
  });

  it("limits ASMAJ1300 (2020-21) to the designated SMC courses", () => {
    const text = "1.5 FCE SMC courses as designated by the program: SMC155H1/ SMC165H1/ SMC188H1/ SMC188Y/ SMC189H1/ SMC203Y1";
    expect(progress(text, "SMC135H1 SMC192H1 SMC197H1").earnedCredits).toBe(0);
    expect(progress(text, "SMC155H1 SMC165H1 SMC189H1")).toMatchObject({ status: "met", requiredCredits: 1.5 });
  });

  it("requires each core selection once in ASMAJ1228", () => {
    const text = "2.0 credits comprised of the following core PCJ courses, all of which are required: PCJ200H1 , PCJ210H1 , PCJ350H1 / PCJ261H1 , PCJ362H1 .";
    expect(progress(text, "PCJ200H1 PCJ210H1 PCJ261H1 PCJ362H1")).toMatchObject({ status: "met", requiredCredits: 2 });
    expect(progress(text, "PCJ200H1 PCJ210H1 PCJ261H1 PCJ350H1").status).not.toBe("met");
  });

  it("uses the stated prefix and both levels in ASSPE1228", () => {
    const text = "2.5 additional credits in Peace, Conflict and Justice courses (i.e. PCJ prefix classes) at the 300 or 400 level, including at least 1.0 at the 400 level.";
    const four = "PCJ310H1 PCJ350H1 PCJ362H1 PCJ410H1";
    expect(progress(text, four + " PCJ499H1").status).toBe("met");
    for (const other of ["PCJ399H1", "PCJ261H1", "POL499H1"]) {
      expect(progress(text, four + " " + other).status).not.toBe("met");
    }
  });
});

describe("conditions and notes attached to options", () => {
  it.each(["with European content approved by the Program Coordinator", "with permission of the Program Coordinator", "approved by the Program Coordinator"])(
    "requires a manual check only for the extra ASMAJ1626 option %s", (condition) => {
      const text = `1.0 credit from POL219H1 , POL324H1 , POL354H1 , POL358H1 , or any POL course ${condition}.`;
      expect(progress(text, "POL101H1 POL106H1").earnedCredits).toBe(0);
      expect(progress(text, "POL219H1 POL101H1").earnedCredits).toBe(0.5);
      expect(progress(text, "POL219H1 POL324H1").status).toBe("met");
    },
  );

  it("stops the ASSPE2364 list before prerequisite advice", () => {
    const text = "1.0 credit at the 400-level from: CSB; EEB; ENV432H1 NOTE: Students who wish to focus on animal biology should take courses in these subject areas. BIO271H1 / PSL301H1 is highly recommended and is a prerequisite for 300+ level CSB courses in physiology.";
    expect(progress(text, "CSB340H1 CSB350H1 BIO271H1 PSL301H1").earnedCredits).toBe(0);
    expect(progress(text, "CSB450H1 CSB451H1").status).toBe("met");
  });

  it("uses the printed groups in ASMIN1555 (2018-19) without admitting courses from the footnotes", () => {
    const text = "<ol><li>0.5 FCE from courses in Group A or B** Notes * ENV238H1 is for students who have previously taken PHY131H1 ** Students should verify the prerequisites. BIO220H1 is required for all upper-year EEB 300+-series courses (Group A and B) and there are no exceptions." +
      "</li></ol><p>Group A: Environmental Science CHM310H1/ CHM410H1/ CHM415H1/ EEB319H1</p><p>Group B: Field Courses ANT330Y1/ ARH306Y1/ EEB403H1/ EEB405H1</p>";
    expect(progress(text, "EEB340H1 PHY131H1 BIO220H1").earnedCredits).toBe(0);
    expect(progress(text, "EEB319H1").status).toBe("met");
    expect(progress(text, "EEB403H1").status).toBe("met");
  });

  it("keeps the SCMIN1126 enrolment note outside the named subset", () => {
    const text = "1.0 credit at the C-level in VPS courses, including 0.5 credit from the following: VPSC90H3 Theory and Practice: Art in a Globalizing World VPSC91H3 Theory and Practice: Art and the Body Note: Students enrolled in Minor program in Studio Art cannot enroll in more than 1.5 VPSC-level courses";
    expect(progress(text, "VPSC56H3 VPSC70H3").status).not.toBe("met");
    expect(progress(text, "VPSC90H3 VPSC56H3").status).toBe("met");
  });

  it("uses the next paragraph for the SCSPE11262 subset within four credits", () => {
    const text = "<ol><li>4.0 credits in VPSC-level, of which 2.0 credits must be from the following:</li></ol>" +
      "<p>VPSC85H3 Essential Skills for Emerging Artists VPSC90H3 Theory and Practice: Art in a Globalizing World VPSC91H3 Theory and Practice: Art and the Body VPSC92H3 Theory and Practice: Art and Materials VPSC93H3 Theory and Practice: Art and the Everyday</p>";
    const valid = "VPSC56H3 VPSC70H3 VPSC73H3 VPSC80H3 VPSC85H3 VPSC90H3 VPSC91H3 VPSC92H3";
    expect(progress(text, valid)).toMatchObject({ status: "met", requiredCredits: 4 });
    expect(progress(text, valid.replace("VPSC92H3", "VPSC81H3")).status).not.toBe("met");
  });

  it("accepts department-confirmed options in SCMAJ1030B and SCMAJ1030M", () => {
    const text = "0.5 Credit of Additional D-Level Biology Courses Choose from: Any BIO D-level courses offered by the department. Note: that this includes the Biology Supervised Studies and Directed Research courses ( BIOD95H3 , BIOD98Y3 and BIOD99Y3 ).";
    for (const code of ["BIOD95H3", "BIOD98Y3", "BIOD99Y3"]) {
      expect(progress(text, code)).toMatchObject({ status: "met", earnedCredits: 0.5 });
    }
    expect(progress(text, "BIOD06H3").status).toBe("partial");
    expect(progress(text, "BIOC90H3").earnedCredits).toBe(0);
  });

  it("applies the ASMAJ1647B exclusions program-wide and leaves grading mode manual", () => {
    const text = "ENG100H1 , ENG102H1 , and courses with a CR/NCR final mark are not accepted toward any English program.</li><li>3.0 credits from ENG courses";
    expect(progress(text, "ENG100H1 ENG102H1", "0.1").earnedCredits).toBe(0);
    expect(progress(text, "ENG196H1", "0.1").earnedCredits).toBe(0.5);
    expect(progress(text, "ENG196H1").status).toBe("unknown");
  });
});

describe("limits inside a choice", () => {
  it("counts one selection from each bracket in SCMIN2295", () => {
    const text = "1.0 credit from the following: [one of the following: any ACT, CSC, MAT, STA course] [one of the following: MGEA02H3 , MGEA06H3 , MGEB02H3 ] GGRB02H3 Geographic Thought: Critical Perspectives on Key Concepts in Human Geography HLTB15H3 Health Research Methodology [one of the following: MGFB10H3 , MGFC30H3 ] POLC11H3 Applied Statistics for Politics and Public Policy";
    for (const codes of ["CSCC01H3 CSCC09H3", "CSCC01H3 STAC58H3", "MGEA02H3 MGEB02H3", "MGFB10H3 MGFC30H3"]) {
      expect(progress(text, codes)).toMatchObject({ status: "partial", earnedCredits: 0.5 });
    }
    expect(progress(text, "CSCC01H3 GGRB02H3").status).toBe("met");
    expect(progress(text, "MGEA02H3 MGFC30H3").status).toBe("met");
    expect(progress(text, "MATC01Y3").status).toBe("met");
  });

  it("requires eligible STA courses within the C/D choice in SCSPE2289Z", () => {
    const text = "Additional Upper Level courses (3.0 credits) CSCC11H3 Introduction to Machine Learning and Data Mining STAC58H3 Statistical Inference [ STAD68H3 Advanced Machine Learning and Data Mining or STAD78H3 Machine Learning Theory] and 1.5 credits from the following (*): Any C or D-level CSC, MAT or STA courses, excluding: STAC32H3 , STAC53H3 and STAD29H3 , 1.0 credit must be STA courses. (*) Some of the courses on this list have prerequisites that are not included in this program.";
    const core = "CSCC11H3 STAC58H3 STAD68H3 ";
    expect(progress(text, "STAC32H3 STAC53H3 STAD29H3 STAB22H3 STAB23H3").earnedCredits).toBe(0);
    expect(progress(text, core + "CSCC01H3 CSCC09H3 MATC01H3").status).not.toBe("met");
    expect(progress(text, core + "STAC50H3 STAC51H3 MATC01H3")).toMatchObject({ status: "met", requiredCredits: 3 });
  });

  it("shares the supervised study and thesis cap in SCMAJ1160", () => {
    const text = "Additional credits in Psychology at the B-level or higher (2.5 credits) Of the 2.5 credits, at least 1.0 credit must be at the C-level. Supervised study [ PSYB90H3 or PSYC90H3 or PSYC93H3 ] or thesis [ PSYD98Y3 ] courses may be used to fulfill a maximum of 0.5 credit.";
    expect(progress(text, "PSYC90H3 PSYD98Y3").earnedCredits).toBe(0.5);
    expect(progress(text, "PSYC90H3 PSYC10H3 PSYC11H3 PSYB10H3 PSYB11H3").status).toBe("met");
  });

  it("excludes the ESS exceptions across both options and stops before advice in ASMIN0509", () => {
    const text = "2.0 credits of 100- or 200-level ESS courses or 200-level JEG courses (excluding ESS103H1 , ESS104H1 , ESS105H1 , and ESS205H1 ). It is however recommended to include at least ESS262H1 / EEB240H1 / JEG100H1 and ESS224H1 .";
    expect(progress(text, "ESS103H1 ESS104H1 ESS105H1 ESS205H1").earnedCredits).toBe(0);
    expect(progress(text, "ESS211H1 ESS212H1 EEB240H1 JEG100H1").earnedCredits).toBe(1);
    expect(progress(text, "ESS223H1 ESS224H1 ESS241H1 ESS245H1").status).toBe("met");
  });
});

describe("manual checks and program-wide minimums", () => {
  it("keeps the ASMAJ1689 (2019-20) continuation manual without charging again", () => {
    const text = "3.0 FCEs from the following: Any 200-/300-/400-level CSC course; BCB410H1, ECE385H1</li><li>with at least 0.5 FCE from a 400-level CSC/BCB course, at least 1.0 additional FCE from 300-/400-level CSC/BCB/ECE courses, and at least 0.5 additional FCE from a 300-/400-level course. No more than 1.0 FCE from CSC490H1, CSC491H1, CSC494H1, CSC495H1, BCB330Y1/ BCB430Y1 may be used to fulfill program requirements.";
    for (const code of ["ECE385H1", "CSC401H1"]) {
      expect(progress(text, code, "0.1")).toMatchObject({ status: "unknown", requiredCredits: null });
    }
  });

  it("does not credit the barred course in ERMIN1645", () => {
    const text = "At least 4.0 ENG credits, including at least 1.0 credit at the 300 or 400 level. Only 1.0 ENG course at the 100 level may be counted towards program requirements. ENG100H5 may not be counted towards program requirements.</li><li>0.5 credit of ENG courses";
    expect(progress(text, "ENG100H5").earnedCredits).toBe(0);
    expect(progress(text, "ENG100H5", "0.1").earnedCredits).toBe(0);
    expect(progress(text, "ENG101H5", "0.1").status).toBe("met");
  });

  it("checks ERSPE0714 campus coverage without charging for the notes", () => {
    const text = "2.0 credits of FAH at the 200 level</li><li>Students must take at least 2.0 credits, but no more than 2.5 credits, of FAH at the 200 level. Of these 2.0-2.5 credits, at least 1.5 credits must be completed at UTM (see Note 3 below for the required area distribution and Note 4 below for the St. George exceptions allowed). VCC 200 level courses do not satisfy FAH 200 level requirements.";
    const valid = "FAH205H5 FAH215H5 FAH279H5 FAH287H5";
    expect(progress(text, valid, "0.1")).toMatchObject({ status: "unknown", requiredCredits: null });
    expect(progress(text, valid, "1.0")).toMatchObject({ status: "met", earnedCredits: 0 });
    expect(progress(text, "FAH205H1 FAH207H1 FAH208H1 FAH215H1 VCC205H5 VCC236H5 VCC292H5", "1.0").status).not.toBe("met");
  });

  it("leaves the discipline without an explicit prefix manual in SCMIN1775", () => {
    const text = "2.0 additional credits in Anthropology, of which 1.0 credit must be at the C- or D-level.";
    expect(progress(text, "ANTC03H3 ANTC04H3 ANTC07H3 ANTC09H3").status).toBe("unknown");
    expect(progress(text, "CSCC01H3 CSCC09H3").earnedCredits).toBe(0);
  });

  it("checks ERMAJ0797 CIN coverage while retaining all three area checks", () => {
    const text = "5.0 credits from CIN courses</li><li>At least 5.0 credits must be CIN courses. Students must take a minimum of 1.0 credits in courses dedicated to “Auteurs,” a minimum of 1.0 credits in courses dedicated to “Cinemas in Context,” and a minimum of 1.0 credits in courses dedicated to “Genres.” A list of courses that count in each area is available on the Department website. Non-CIN courses may also count for credit in these areas with permission of the Undergraduate Counsellor.";
    const codes = "CIN101H5 CIN102H5 CIN201H5 CIN203H5 CIN205H5 CIN207H5 CIN210H5 CIN290H5 CIN301H5 CIN302H5";
    expect(progress(text, codes, "0.1")).toMatchObject({ status: "unknown", requiredCredits: null });
    expect(progress(text, codes, "1.0")).toMatchObject({ status: "met", earnedCredits: 0 });
    expect(progress(text, "CIN101H5", "1.0").status).not.toBe("met");
  });
});

describe("offering and approval checks", () => {
  it("keeps department verification for the general SCSPE1030A Biology pool", () => {
    const text = "1.0 Credit of D-Level Biology Courses Choose from: Any BIO D-level course offered by the Biological Sciences department.";
    expect(progress(text, "BIOD06H3 BIOD07H3").status).toBe("partial");
    expect(progress(text, "BIO403H5 BIO405H5").earnedCredits).toBe(0);
  });

  it("keeps Management approval and the named exception separate in SCCER1070", () => {
    const text = "1.5 additional credits, at the C- or D-level, in Finance (MGF) courses offered by the Department of Management.* *Note: MGFC10H3 cannot be used to towards the completion of this Certificate.";
    expect(progress(text, "MGFC10H3").earnedCredits).toBe(0);
    expect(progress(text, "MGFC20H3 MGFC21H3 MGFC22H3")).toMatchObject({ status: "partial", earnedCredits: 1.5 });
  });
});
