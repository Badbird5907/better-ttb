import { parseCompletionRequirements, type Course, type DegreeProgram } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildBreadthIndex } from "@/lib/degree/breadth";
import { planningTerms, suggestCourses } from "@/lib/degree/suggestions";

import type { RequisiteContext } from "./ast";
import { buildRequisiteGraph, creditWeights } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function transcript(codes: string) {
  return Object.fromEntries(codes.split(" ").filter(Boolean).map((item) => {
    const [code, mark] = item.split(":");
    return [code, mark ? Number(mark) : null];
  }));
}

function check(courseCode: string, text: string, extra: RequisiteContext = {}) {
  const { root } = parseRequisite(text, { courseCode, ...extra });
  return (codes = "") => evaluateReq(root, transcript(codes));
}

describe("the campus of a credit requirement", () => {
  it.each([
    ["CSC300H1", "0.5 credit in CSC", "CSC108H5", "CSC108H1"],
    ["FAH415H1", "1.0 FAH credit at the 300 level", "FAH310H5 FAH343H5", "FAH303H1 FAH305H1"],
    ["POL307H1", "1.0 POL 200-level credit", "POL200Y5", "POL200Y1"],
    ["LIN310H5", "0.5 credit from any 200-level LIN/JAL/JLP course", "LIN200H1", "LIN232H5"],
    ["LINB98H3", "0.5 credit at the B-level in LIN or PLI courses", "LIN200H1", "LINB18H3"],
    ["BIOC70H3", "any B-level BIO course", "BIO220H1", "BIOB50H3"],
    ["PHYD26H3", "1.0 credit at the C-level in PHY or AST courses", "PHY350H1 PHY354H1", "PHYC11H3 PHYC54H3"],
  ])("%s checks a possible transfer only when needed", (host, raw, away, local) => {
    const status = check(host, raw);
    expect(status(away)).toBe("unknown");
    expect(status(away + " " + local)).toBe("met");
    expect(status("ENG140Y1")).toBe("unmet");
  });

  it("uses the printed campus or letter level without a host and counts named courses and totals everywhere", () => {
    const raw = "POL200Y5 and 2.0 credits including 1.0 credit in CSC";
    const done = transcript("POL200Y5 CSC108H1 CSC148H1");
    expect(evaluateReq(parseRequisite(raw).root, done)).toBe("unknown");
    expect(evaluateReq(parseRequisite(raw, { courseCode: "POL307H1" }).root, done)).toBe("met");
    expect(evaluateReq(parseRequisite("0.5 credit at the A-level").root, done)).toBe("unknown");
    expect(evaluateReq(parseRequisite("0.5 credit in CSC").root, done)).toBe("met");
  });
});

const full = (n: number) => Array.from({ length: n }, (_, i) => `ZZZ${101 + i}Y1`).join(" ");

describe("course alternatives", () => {
  it.each([
    ["CSC491H1", "CSC454H1/ CSC2527H", "CSC2527H", "CSC2527H1"],
    ["MIE542H1", "MIE240H1/MIE1401H1 or permission from the instructor.", "MIE1401H1", "MIE1401H"],
    ["MGOC10H3", "MGEB12H3 or MAF2001H or CDPD00", "MAF2001H", "MAF2001H3"],
  ])("%s accepts the exact graduate identifier", (host, raw, exact, other) => {
    expect(check(host, raw)(exact)).toBe("met");
    expect(check(host, raw)(other)).not.toBe("met");
  });

  it.each([
    ["APS360H1", "APS163/MAT187H1/ESC195H1", "APS163H1"],
    ["FAH392H5", "FAH287 or FAH288H5 or FAH289H5", "FAH287H5"],
    ["MGOC10H3", "MGEB12H3 or MAF2001H or CDPD00", "CDPD00H3"],
    ["SOCC32H3", "IDSA01 and an additional 8.0 credits", "IDSA01H3"],
  ])("%s only resolves unique catalogue abbreviations", (host, raw, code) => {
    const done = code + " " + full(8);
    expect(check(host, raw, { catalogue: new Set([code]) })(done)).toBe("met");
    expect(check(host, raw, { catalogue: new Set([code, code.replace(/H(\d)$/, "Y$1")]) })(done)).toBe("unknown");
    expect(check(host, raw, { catalogue: new Set() })(done)).toBe("unknown");
  });

  it("PSY440H5 takes two different courses from nested selections", () => {
    const status = check("PSY440H5", "one of (PSY340H5 or PSY341H5) and one of (PSY320H5 or PSY340H5 or PSY341H5)");
    expect(status("PSY340H5")).toBe("unmet");
    expect(status("PSY340H5 PSY341H5")).toBe("met");
    expect(status("PSY320H5 PSY341H5")).toBe("met");
    expect(check("PSY440H5", "PSY340H5 and (PSY340H5 or PSY341H5)")("PSY340H5")).toBe("met");
  });

  it("HMB406H1 allows an additional half within the 14-credit total", () => {
    const status = check("HMB406H1",
      "14.0 credits including 0.5 HMB/CJH credit at the 300-level, and 0.5 additional credit from HMB306H1, PHL281H1");
    expect(status(full(13) + " HMB300H1 PHL281H1")).toBe("met");
    expect(status(full(13) + " HMB306H1 PHL100H1")).not.toBe("met");
  });

  it.each([
    ["STA442H1", "STA303H1; CSC108H1/CSC110Y1", "At least an additional 1.0 credit in STA courses at the 300 or 400 level",
      "STA303H1 CSC108H1 STA302H1", "STA304H1"],
    ["FLMD93H3", "1.0 credit at C-level in ENG or FLM courses", "Additional 0.5 credit at the B- or C-level in FLM courses",
      "FLMC55H3 FLMC56H3", "FLMB71H3"],
    ["NROD60H3", "BIOC44H3 or NROC61H3", "An additional 0.5 credit from the following: [BIOC44H3 or NROC61H3]",
      "BIOC44H3", "NROC61H3"],
  ])("%s compares additional credits with the published prerequisite", (host, prior, raw, short, extra) => {
    const kind = host === "NROD60H3" ? "coreq" : "recprep";
    const status = check(host, raw, { kind, prerequisitesText: prior });
    expect(status(short + " " + extra)).toBe("met");
    expect(status(short)).not.toBe("met");
    expect(check(host, raw, { kind })(short + " " + extra)).toBe("unknown");
  });
});

describe("marks on a credit amount", () => {
  it.each([
    ["HIS498H1", "Minimum 80% over 3.0 HIS credits at the 200-level or above", "HIS208Y1:70 HIS220Y1:90 HIS250Y1", 80],
    ["CRI205H1", "2.0 credits from ECO/HIS/PHL/POL/PSY/SOC with a combined average of at least 70%", "PHL100Y1:60 HIS103Y1", 80],
    ["IRE395H1", "at least 68% in 0.5 credit in IRE at the 300+ level", "IRE339H1", 68],
    ["WRI390H5", "8.0 credits including 1.5 WRI credits with a mark of 77% or higher in each",
      full(7) + " WRI173H5:90 WRI227H5:85 WRI225H5", 77],
    ["CLT451Y1", "2.0 CLT credits with a B+ average", "CLT141Y1:74 CLT242Y1", 80],
  ] as const)("%s checks the right threshold", (host, raw, codes, mark) => {
    const status = check(host, raw);
    expect(status(codes + ":" + mark)).toBe("met");
    expect(status(codes + ":" + (mark - 1))).toBe("unmet");
    expect(status(codes)).toBe("unknown");
  });

  it("MST435H1 checks the included courses and leaves a mixed B+ grade for review", () => {
    const status = check("MST435H1", "10.0 credits including at least 2.0 MST credits with at least a B+ grade");
    const done = full(8) + " MST201H1:90 MST202H1:90 MST210H1:90 MST212H1:70";
    expect(status(done)).toBe("unknown");
    expect(status(done.replace("70", "90"))).toBe("met");
    expect(status(done.replaceAll("90", "55"))).toBe("unmet");
    expect(status(done.replace("70", "90").replace("212H1", "212H5"))).toBe("unknown");
  });
});

describe("fields, course counts and levels", () => {
  it.each([
    ["AST310H1", "Any AST 100-level or AST 200-level course", "AST201H1", "AST301H1"],
    ["VIC170Y1", "1.0 credit selected from first-year course offerings in the sciences (0.5 credit must be a BIO course)",
      "BIO120H1 BIO130H1", "CHM135H1 CHM136H1"],
    ["ANT426H1", "0.5 credit at the 300-level from Anthropology Group C: Society, Culture, and Language, or Jewish Studies or History",
      "CJS392H1", "HIS103Y1"],
    ["CDN406H1", "4.0 credits or 1.0 credit in Canadian Studies", "CDN265H1 CDN267H1", "CDN265H1"],
    ["HIS477H1", "9.0 credits including 1.0 credit in History", full(8) + " HIS103Y1", full(8)],
    ["ESS245H1", "1.0 credit from first-year math, or physics courses except MAT193H1, PHY198H1, PHY199H1",
      "MAT135H1 MAT136H1", "PHY198H1 PHY199H1"],
    ["TEP440H1", "4.0 full courses", full(4), full(3)],
    ["POL352H1", "0.5 POL 200-level course", "POL208H1", "POL308H1"],
    ["SDS455H1", "Coursework in SDS at the 300 level or higher", "SDS345H1", "SDS245H1"],
    ["CAR329H1", "0.5 credit in Caribbean Studies", "CAR120Y1", ""],
    ["EDS368H1", "One 200-level course in Education and Society", "EDS260H1", "EDS160H1"],
    ["ENV307H1", "An environmental studies half course", "ENV100H1", ""],
    ["HPS245H1", "0.5 credit in any of the following: HPS, history, sociology, or another field that intersects with the social sciences",
      "HPS100H1", ""],
    ["HPS208H1", "0.5 credit in HPS/ PHL/ VIC (Science, Technology, and Society courses)", "HPS200H1", ""],
    ["CLA497H5", "2.5 credits in Classics, including at least 1.5 credits at the 300 level",
      "CLA204H5 CLA231H5 CLA303H5 CLA310H5 CLA317H5", "CLA204H5 CLA231H5 CLA303H5 CLA310H5"],
    ["RLG497Y5", "2.0 RLG credtis", "RLG101H5 RLG203H5 RLG205H5 RLG210H5", "RLG101H5 RLG203H5 RLG205H5"],
    ["BIOD43H3", "Completion of an A-level Physics course.", "PHYA11H3", "PHYB11H3"],
    ["POLB30H3", "0.5 credit in Political Science", "POLA01H3", ""],
    ["POLC40H3", "One B-level full credit in Political Science", "POLB56H3 POLB57H3", "POLB56H3"],
    ["CITC01H3", "8.0 credits, including at least 1.5 credits at the B-level from City Studies, Geography, Political Science or Sociology.",
      full(7) + " CITB01H3 CITB04H3 POLB56H3", full(7) + " CITB01H3 CITB04H3 POLA01H3"],
    ["VPHC74H3", "2.0 credits at the B-level in Art History, Asian History, and/or Global Asia Studies courses, " +
      "including at least 0.5 credit from the following: VPHB39H3, VPHB73H3, HISB58H3, GASB33H3.",
      "VPHB39H3 VPHB73H3 HISB58H3 GASB33H3", "VPHB39H3 VPHB73H3 HISB58H3"],
    ["WSTC25H3", "[1.0 credit at the A-level] and [1.0 credit at the B-level in WST courses, or other Humanities and Social Sciences courses]",
      "WSTA01H3 WSTA03H3 WSTB05H3 WSTB11H3", "WSTA01H3 WSTA03H3"],
  ])("%s checks both the field and amount", (host, raw, enough, short) => {
    expect(check(host, raw)(enough)).toBe("met");
    expect(check(host, raw)(short)).toBe("unmet");
  });

  it.each([
    ["FRE490Y1", "Any 300+ FRE Linguistics/Literature/Second Language Learning course", "FRE245H1", "FRE304H1"],
    ["MAT382H1", "2.5 AMP/MAT credits at the 100/200-level. Possible additional topic-specific prerequisites.", "MAT137Y1", full(3)],
    ["CSC492H5", "At least three 300-level CSC half-courses and permission of the department.",
      "CSC301H5 CSC309H5", "CSC301H5 CSC309H5 CSC311H5"],
    ["FAH484H5", "Six FAH courses including a 300+ level half course and permission of instructor",
      "FAH101H5 FAH105H5 FAH202H5 FAH287H5 FAH288H5 FAH289H5", "FAH101H5 FAH105H5 FAH202H5 FAH287H5 FAH288H5 FAH301H5"],
    ["JFL454H5", "1.0 credit of FRE Linguistics at the 300-level", "FRE181H5 FRE227H5", "FRE301H5 FRE302H5"],
    ["PSY400Y5", "0.5 credits in advanced laboratory or research courses in Psychology at the 300 or 400 level",
      "PSY202H5", "PSY309H5"],
    ["ANTB42H3", "any 4.0 credits in ANT, HLT, IDS, CIT, GGR, POL, SOC, GAS, HCS or Africa and Asia Area HIS courses",
      "ANTB19H3", full(4)],
    ["ANTD32H3", "2.0 full credits in Anthropology, one of which must be at the C-level", "ANTA01H3 ANTA02H3 ANTB19H3 ANTB20H3",
      "ANTA01H3 ANTA02H3 ANTC11H3 HISC12H3"],
    ["MUZD81H3", "A minimum overall average of B+ in MUZ/VPM courses, and at least 1.0 full credit in music at the C-level.",
      "MUZA80H3 MUZB80H3", "MUZC80H3 MUZC81H3"],
    ["WSTC10H3", "4.0 credits at the A or B-level in Humanities and Social Sciences, including 1.0 credit in WST courses or 1.0 credit in IDS courses",
      full(4) + " WSTC02H3 WSTC13H3", full(4) + " WSTB05H3 WSTB11H3"],
  ])("%s still checks a minimum beside a manual condition", (host, raw, short, possible) => {
    expect(check(host, raw)(short)).toBe("unmet");
    expect(check(host, raw)(possible)).toBe("unknown");
  });

  it("AFSD20H3 reads a total without the word credits", () => {
    const status = check("AFSD20H3", "[12.0 including (IDSA01H3 or AFSA01H3 or POLC09H3)] or by instructor’s permission");
    expect(status(full(12) + " IDSA01H3")).toBe("met");
    expect(status(full(11) + " IDSA01H3")).toBe("unknown");
  });

  it("keeps other fields and content-based qualifications open", () => {
    expect(check("POLB30H3", "0.5 credit in Political Science")("HISA01H3")).toBe("unknown");
    expect(check("HPS208H1", "0.5 credit in HPS/ PHL/ VIC (Science, Technology, and Society courses)")("VIC200H1")).toBe("unknown");
    const creative = check("ENGD95H3", "1.0 credit at the C-level in Creative Writing courses");
    expect(creative("ENGC86H3 ENGC87H3")).toBe("unknown");
    expect(creative("ENGB86H3 ENGB87H3")).toBe("unmet");
  });
});

describe("breadth and distribution", () => {
  const graph = buildRequisiteGraph([
    ["CLA204H5", "Humanities"], ["MAT223H5", "Science"], ["PHL100Y1", "(2)"], ["GGR221H1", "(3)"], ["GGR270H1", "(5)"],
  ].map(([code, category]) => ({
    code, sectionCode: "F", cmCourseInfo: { distributionRequirements: [category], breadthRequirements: ["Category " + category] },
  }) as unknown as Course));
  it.each([
    ["ANT359H5", "6.0 credits of which 0.5 credits must be a social science or humanities credit at the 200-level or higher",
      full(5) + " MAT135H5 CLA204H5", full(5) + " MAT135H5 MAT223H5"],
    ["NMC316H1", "1.0 credit in BR 1/BR 2", "PHL100Y1", "GGR270H1 GGR221H1"],
    ["NMC256H1", "1.0 credit in Humanities/BR=1 or 2", "PHL100Y1", "GGR270H1 GGR221H1"],
    ["GGR343H1", "0.5 credit in Geography (SOC SCI/BR=3)", "GGR221H1", "GGR270H1"],
  ])("%s uses the timetable category", (host, text, enough, wrong) => {
    const { root } = parseRequisite(text, { courseCode: host });
    const status = (codes: string) => evaluateReq(root, transcript(codes), creditWeights(graph));
    expect(status(enough)).toBe("met");
    expect(status(wrong)).toBe("unmet");
    expect(evaluateReq(root, transcript(enough))).toBe("unknown");
  });

  it.each(["GASB17H3", "WSTB09H3"])("%s leaves UTSC distribution for review", (courseCode) => {
    const { root } = parseRequisite("1.0 credit at the A-level in any Humanities or Social Science courses", { courseCode });
    expect(evaluateReq(root, transcript("ENGA01H3 ENGA02H3"), { get: () => 0.5, matchesCategory: () => true })).toBe("unknown");
    expect(evaluateReq(root, transcript("ENGB01H3 ENGB02H3"))).toBe("unmet");
  });
});

describe("the scope of a rule", () => {
  it("BCH311H1 keeps the campus label out of the UTSC pair", () => {
    const status = check("BCH311H1", "BCH210H1/(BIOC12H3 and BIOC13H3 [UTSC])");
    expect(status("BIOC12H3 BIOC13H3")).toBe("met");
    expect(status("BIOC13H3")).toBe("unmet");
  });

  it("BCH210H1 checks both chemistry courses before the student's campus", () => {
    const status = check("BCH210H1", "(CHM135H1, CHM136H1)/CHM151Y1 NOTE: UTM students who have completed " +
      "CHM110H5 (exclusion to CHM135H1) & CHM242H5 (exclusion to CHM136H1) will be permitted to enrol in BCH210H1.");
    expect(status("CHM110H5")).toBe("unmet");
    expect(status("CHM110H5 CHM242H5")).toBe("unknown");
    expect(status("CHM151Y1")).toBe("met");
  });

  it("BCH479H1 keeps the enrolment email beside the major and specialist routes", () => {
    const raw = "<p>For BCH Majors: BCH340H1; BCH370H1</p><p>For BCH Specialists: BCH340H1; BCH377H1</p>" +
      "<p>Students in the BCH Majors and Specialists need to email the Department as well in order to enrol in this course.</p>";
    expect(parseRequisite(raw).notes.join(" ")).toContain("email the Department");
    expect(check("BCH479H1", raw)("BCH340H1 BCH377H1")).toBe("met");
    expect(check("BCH479H1", raw)("BCH377H1")).toBe("unmet");
  });

  it("EAS214H1 accepts either full course or the pair and leaves the interview open", () => {
    const status = check("EAS214H1", "EAS110Y1/ EAS211Y1/ LGGA10H3 and LGGA12H3/ a placement interview");
    expect(status()).toBe("unknown");
    expect(status("LGGA12H3")).toBe("unknown");
    expect(status("LGGA10H3 LGGA12H3")).toBe("met");
    expect(status("EAS211Y1")).toBe("met");
  });

  it("MGSC03H3 allows the retired full course in place of both halves", () => {
    const status = check("MGSC03H3", "MGHB02H3 or [POLB56H3 and POLB57H3/(POLB50Y3)]");
    expect(status("POLB50Y3")).toBe("met");
    expect(status("POLB56H3 POLB57H3")).toBe("met");
    expect(status("POLB57H3")).toBe("unmet");
  });

  it("PRT120H1 does not require the non-native option of everyone", () => {
    const status = check("PRT120H1", "Native or advanced knowledge of Spanish, SPA320Y1/ SPA302H1 for non-native speakers of Spanish; no previous knowledge of Portuguese.");
    expect(status()).toBe("unknown");
    expect(status("SPA302H1")).toBe("unknown");
  });

  it("PSY403H5 treats an equivalent as a substitute", () => {
    const status = check("PSY403H5", "PSY201H5 equivalent and 1.0 credit of PSY at 300-level");
    expect(status("PSY320H5 PSY321H5")).toBe("unknown");
    expect(status("PSY201H5 PSY320H5 PSY321H5")).toBe("met");
    expect(status("PSY201H5")).toBe("unmet");
  });

  it("ENV341H1 keeps enrolment on the second route despite a missing bracket", () => {
    const status = check("ENV341H1", "8.0 credits, including ENV221H1/ ENV222H1 or (BIO230H1/ BIO255H1, and enrolment in the HMB Specialist in Global Health.");
    expect(status(full(8))).toBe("unmet");
    expect(status(full(8) + " ENV221H1")).toBe("met");
    expect(status(full(8) + " BIO230H1")).toBe("unknown");
  });

  it("ANTD06H3 still requires the C-level credit after a stray bracket", () => {
    const status = check("ANTD06H3", "ANTB19H3 and ANTB20H3 and [at least 1.0 credit at the C-level in Socio-Cultural Anthropology.");
    expect(status("ANTB19H3 ANTB20H3")).toBe("unmet");
    expect(status("ANTB19H3 ANTB20H3 ANTC11H3 ANTC12H3")).toBe("unknown");
  });

  it("NROD98Y3 checks the decade and level of a series", () => {
    const status = check("NROD98Y3", "[0.5 credits from the NRO C-level courses or PSY 50-series C-level courses or BIOC44H3]");
    expect(status("PSYC50H3")).toBe("met");
    expect(status("PSYC49H3 PSYB50H3")).toBe("unmet");
  });

  it("SOC390Y1 checks the included course without the purpose of the credit becoming a rule", () => {
    const status = check("SOC390Y1", "Students must have completed 10.0 credits towards their degree, which includes a 0.5 credit SOC course at the 200+ level to be eligible for 300-level Independent Research.");
    expect(status(full(10) + " SOC201H1")).toBe("met");
    expect(status(full(10) + " SOC100H1")).toBe("unmet");
  });

  it("POL395H1 reads the minimum inside third-year standing", () => {
    const raw = "Available to students in their third year of study (who have completed at least 9.0 credits)";
    const status = check("POL395H1", raw);
    expect(parseRequisite(raw).root).toMatchObject({ children: [{ type: "credits" }, { type: "text" }] });
    expect(status(full(8))).toBe("unmet");
    expect(status(full(9))).toBe("unknown");
  });

  it("NML110Y1 only states priority", () => {
    const parsed = parseRequisite("Priority enrollment will be given to declared NMC majors/specialists.");
    expect(parsed.root).toBeNull();
    expect(parsed.notes[0]).toContain("Priority enrollment");
  });

  it.each([
    ["ACMD91H3", "3.0 credits at the B-level in the Department of Arts, Culture and Media."],
    ["SOCB44H3", "enrolment in the Minor in Culture, Creativity, and Cities, or the Major/Major Co-op in City Studies"],
    ["CSCB20H3", "Some experience with programming in an imperative language such as Python, Java or C."],
    ["RSM371H1", "Python for Business, e.g., http://apps.rotman.utoronto.ca/RotmanEvents/"],
  ])("%s keeps commas inside one condition", (courseCode, raw) => {
    expect(parseRequisite(raw, { courseCode }).root).not.toHaveProperty("children");
  });
});

describe("examples and recommendations", () => {
  it("APS510H1 cannot infer the content of undergraduate courses", () => {
    const status = check("APS510H1", "Undergraduate economics course");
    expect(status()).toBe("unmet");
    expect(status("ECO105Y1")).toBe("unknown");
  });

  it("JFL388H1 allows a printed example without making the list exhaustive", () => {
    const status = check("JFL388H1", "4.0 credits, and any 100-level or higher language course OR introductory linguistics course (e.g., LIN200H1, FRE272H1, ITA360H1)");
    expect(status(full(4) + " LIN200H1")).toBe("met");
    expect(status(full(4))).toBe("unknown");
    expect(status("LIN200H1")).toBe("unmet");
  });

  it("HPS318H1 keeps the examples on the health care route", () => {
    const status = check("HPS318H1", "0.5 HPS/ HIS credit, or course with health care content including ANT205H1, ANT345H1, SOC243H1.");
    expect(status("HPS100H1")).toBe("met");
    expect(status("ANT205H1")).toBe("met");
    expect(status("BIO120H1")).toBe("unknown");
  });

  it.each([
    ["APS521H1", "JRE300H1 - Foundations of Accounting and Finance", "JRE300H1"],
    ["CLAB09H3", "CLAA04H3/HISA07H3 The Ancient Mediterranean", "HISA07H3"],
    ["CLA400H1", "Preferably 1.0 CLA credit at the 300-level", "CLA305H1 CLA308H1"],
    ["GRK428H1", "Usually 1.0 credit from 300-level GRK courses", "GRK343H1 GRK350H1"],
    ["MAT332H1", "Students are encouraged to take MAT301H1 or MAT347Y1 concurrently or prior to undertaking this course.", "MAT301H1"],
    ["CSC466H1", "If using MAT235H1 to meet prerequisites, completing MAT236H1 as well is recommended.", "MAT236H1"],
    ["HPS370H1", "0.5 credit in HPS/PHL courses, HPS250H1 or another philosophy of science course would be particularly useful", "HPS100H1"],
    ["HPS422H1", "1.5 credits in the history and/or philosophy of science, of which a 0.5 credit is at the 300-level; HPS390H1/ HPS391H1 would be ideal.", "HPS100H1 HPS250H1 HPS300H1"],
  ])("%s reads the recommendation without requiring its explanation", (host, raw, courses) => {
    const status = check(host, raw, { kind: "recprep" });
    expect(status(courses)).toBe("met");
    expect(status()).not.toBe("met");
  });
});

it("CSC300H1 stays in suggestions with a check for a possible transfer", () => {
  const courses = [{
    code: "CSC300H1", name: "Computers", maxCredit: 0.5, sectionCode: "F", primaryTeachMethod: "LEC", breadths: [],
    sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
    cmCourseInfo: { prerequisitesText: "0.5 credit in CSC" },
  } as unknown as Course];
  const program = { id: "P", name: "Major", completion: parseCompletionRequirements("<p>1. CSC300H1</p>") } as DegreeProgram;
  const pick = (codes: string) => suggestCourses({
    graph: buildRequisiteGraph(courses), programs: [{ program, overrides: new Set() }],
    target: planningTerms("fall")[0], completed: transcript(codes), pinned: [], historyComplete: true, permissions: new Set(),
    breadthIndex: buildBreadthIndex(courses), breadthAssignments: {}, count: 1,
  })[0];
  expect(pick("CSC108H5")?.check).toContain("0.5 credit in CSC");
  expect(pick("CSC108H1")?.check).toBeNull();
  expect(pick("ENG140Y1")).toBeUndefined();
});

it("MUZD81H3 averages all matching courses, including lower levels", () => {
  const status = check("MUZD81H3", "A minimum overall average of B+ in MUZ/VPM courses, and at least 1.0 full credit in music at the C-level.");
  expect(status("MUZC01H3:80 MUZC21H3:80 MUZA80H3:60")).toBe("unmet");
  expect(status("MUZC01H3:80 MUZC21H3:74")).toBe("met");
  expect(status("MUZC01H3:80 MUZC21H3")).toBe("unknown");
});

it("FRED14H3 requires a C-level half even when both literature fields need review", () => {
  const status = check("FRED14H3", "FREB50H3 and [0.5 credit in Quebec literature and 0.5 credit in French literature, one of which must be at the C-level]");
  expect(status("FREB50H3 FREB60H3")).toBe("unmet");
  expect(status("FREB50H3 FREB60H3 FREC20H3")).toBe("unknown");
});

it("LINB98H3 reserves local courses for a second qualifying minimum", () => {
  const status = check("LINB98H3", "0.5 credit at the B-level in LIN and 0.5 additional credit at the B-level in LIN");
  expect(status("LINB18H3 LIN200H1")).toBe("unknown");
  expect(status("LINB18H3 LINB20H3")).toBe("met");
  expect(status("LINB18H3")).toBe("unmet");
});
