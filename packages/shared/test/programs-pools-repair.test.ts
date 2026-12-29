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
