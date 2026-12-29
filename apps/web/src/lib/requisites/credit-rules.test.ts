import { parseCompletionRequirements, type Course, type DegreeProgram } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { checkCourse } from "@/components/course/rule-view";
import { computeUnlockedCourses, summarizeRows } from "@/components/degree/path-utils";
import { buildBreadthIndex } from "@/lib/degree/breadth";
import { planningTerms, suggestCourses } from "@/lib/degree/suggestions";

import { groupLabel, isGroupNode, type ReqNode, type RequisiteContext } from "./ast";
import { buildRequisiteGraph } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

/** Compact form of a tree, e.g. `all([9.0 credits], 1.0 credit from(A, B))`. */
function outline(node: ReqNode | null): string {
  if (!node) return "none";
  if (node.type === "course") return node.code;
  if (node.type === "credits") return `[${node.raw}]`;
  if (node.type === "text") return `"${node.text}"`;
  return `${groupLabel(node).toLowerCase()}(${node.children.map(outline).join(", ")})`;
}

const tree = (raw: string) => outline(parseRequisite(raw).root);

const completed = (codes: string) =>
  Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null]));

/** Checks a rule against courses written as "HIS101Y1 ENG110Y1". */
const status = (raw: string, codes: string, weights?: ReadonlyMap<string, number>, context?: RequisiteContext) =>
  evaluateReq(parseRequisite(raw, context).root, completed(codes), weights);

/** Full-year courses in a subject that no rule here names. */
const credits = (count: number) => Array.from({ length: count }, (_, index) => `ZZZ${101 + index}Y1`).join(" ");

/** Each rule with courses that meet it and courses that fall short. */
function check(raw: string, enough: string, short: string) {
  expect(status(raw, enough)).toBe("met");
  expect(status(raw, short)).toBe("unmet");
}

describe("subjects and levels", () => {
  it.each([
    ["HIS347H1", "1.0 HIS credit", "HIS101Y1", "ENG110Y1 HIS101H1"],
    ["HIS310H1", "1.0 HIS/ JHA/ JHM/ JHN/ JIH/ JSH credit", "HIS101H1 JHN101H1", "HIS101H1 ENG110Y1"],
    ["FAH415H1", "1.0 FAH credit at the 300 level", "FAH301H1 FAH302H1", "FAH301H1 FAH202H1 FAH402H1"],
    ["POL307H1", "1.0 POL 200-level credit", "POL201H1 POL202H1", "POL201H1 POL302H1"],
    ["CAS400H1", "1.0 200-level CAS credit", "CAS201H1 CAS202H1", "CAS201H1 CAS302H1"],
    ["WGS410H5", "2.0 WGS 300+ level credits", "WGS301Y5 WGS401Y5", "WGS301Y5 WGS200Y5"],
    ["NMC269H1", "2.0 100-level credits", "ABC101Y1 DEF101Y1", "ABC101Y1 DEF201Y1"],
    ["HIS482H1", "3.0 HIS credits at the 200-level or above", "HIS201Y1 HIS301Y1 HIS401Y1", "HIS101Y1 HIS301Y1 HIS401Y1"],
    ["MAT482H1", "2.0 APM/MAT credits at the 100, 200 and 300-level", "MAT137Y1 APM346H1 MAT246H1", "MAT137Y1 MAT475Y1"],
    ["CSC454H1", "2.5 credits at the 300-level or higher", "CSC301Y1 CSC401Y1 CSC302H1", "CSC301Y1 CSC401Y1 CSC202H1"],
  ])("reads the subject before the unit in %s's %s", (_course, raw, enough, short) => {
    check(raw, enough, short);
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it.each([
    ["CRI300H1", "1.0 credit at the 300+ level from HIS/PHL/POL/SOC", "HIS301H1 SOC401H1", "HIS301H1 SOC201H1"],
    ["VIC180H1", "1.0 credit in any 100-level course in ECO, HIS or POL", "HIS101H1 POL101H1", "HIS101H1 POL201H1"],
    ["ERS304H5", "1.5 credits of ENV or ERS or GGR at the 200-level or higher", "ENV201H5 ERS301H5 GGR401H5", "ENV201H5 ERS301H5 GGR101H5"],
    ["MGT461H5", "1.0 credits in MGM or MGT at the 200/300/400 level", "MGM201H5 MGT401H5", "MGM101H5 MGT401H5"],
    ["LIN409H1", "1.0 credit at the 300/400- level in LIN/JAL/JFL", "LIN301H1 JAL401H1", "LIN301H1 JAL201H1"],
    ["MUN371H1", "Completion of 1.0 credit from MUN, PPG, PCJ, CAS, EUR and/or AMS courses at the 200+ levels.", "PPG301H1 PPG302H1", "PPG301H1 PPG101H1"],
    ["ANT354H1", "0.5 credit of any 200-level course in ANT, GGR, HIS, POL, or SOC", "SOC201H1", "SOC101H1"],
    ["NMC414H1", "0.5 credit 200- or 300- level course offered under an NMC, CLA, or ARH course code", "CLA201H1", "CLA101H1 HIS201H1"],
    ["POLC78H3", "2.0 credits in POL, PPG, or IDS courses", "POLA01H3 PPGA01H3 IDSA01H3 POLB01H3", "POLA01H3 PPGA01H3 HISA01H3 HISB01H3"],
  ])("reads the level and subjects in either order in %s's %s", (_course, raw, enough, short) => {
    check(raw, enough, short);
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it.each([
    ["WSTD08H3", "2.0 credits in WST courses.", "WSTA01H3 WSTB05H3 WSTB09H3 WSTC02H3", "WSTA01H3 WSTB05H3 WSTB09H3 WGS160Y1"],
    ["ENGD30H3", "1.0 credit at C-level in ENG or FLM courses", "ENGC03H3 ENGC04H3", "ENGB03H3 ENGC04H3"],
    ["EESC03H3", "0.5 credit at the B-level in EES courses", "EESB04H3", "EESA06H3 EESC04H3"],
    ["GASC48H3", "0.5 credit at the A- or B-level in HIS or GAS courses", "GASB20H3", "GASC20H3"],
    ["FSTC24H3", "0.5 credit at the A or B-level in FST courses", "FSTA01H3", "FSTC05H3"],
    ["CSCD54H3", "1.0 credits at the B-level or higher in CSC courses", "CSCB07H3 CSCD01H3", "CSCA08H3 CSCD01H3"],
    ["VPSC95H3", "1.0 credits at VPSB-level", "VPSB56H3 VPSB58H3", "VPSB56H3 VPSC51H3"],
    ["MDSD01H3", "1.0 credits at MDS C-level", "MDSC01H3 MDSC02H3", "MDSC01H3 MDSB02H3"],
    ["MDSC31H3", "3.0 credits at the MDS B-level/JOU B-level", "MDSB01Y3 MDSB02Y3 JOUB01Y3", "MDSB01Y3 MDSB02Y3 JOUA01Y3"],
    ["MUZC43H3", "1.0 credits at the B-level in MUZ/(VPM) courses", "MUZB80H3 VPMB88H3", "MUZB80H3 VPAB10H3"],
    // An A&S or UTM course counts at the same level as a UTSC one.
    ["PSYD20H3", "0.5 credit at the C-level in PSY courses", "PSY320H1", "PSY220H1"],
  ])("reads UTSC subjects and letter levels in %s's %s", (_course, raw, enough, short) => {
    check(raw, enough, short);
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("leaves excluded courses out of LIN310H5's 200-level credit", () => {
    const raw = "0.5 credit from any 200-level LIN/JAL/JLP course (excluding LIN204H5 / LIN208H5)";
    check(raw, "LIN232H5", "LIN204H5 LIN208H5");
    // HIS332H1
    check("1.0 HIS credit excluding HIS262H1", "HIS101H1 HIS102H1", "HIS101H1 HIS262H1");
  });

  it("keeps the enrolment that goes with MDSC28H3's B-level credits", () => {
    const raw =
      "[3.0 credits at MDS B-level/JOU B-level and enrolment in Major program in Media and Communication Studies] " +
      "or [2.0 credits at the MDS B-level and enrolment in the Minor program in Media Studies]";
    expect(status(raw, "MDSB01Y3 MDSB02Y3 MDSB03Y3")).toBe("unknown");
    expect(status(raw, "MDSB01Y3 JOUA01Y3 JOUA02Y3")).toBe("unmet");
  });

  it("does not check what a subject code cannot show", () => {
    // SOC212H5, where SSC is every social science
    expect(status("1.0 SSC credit", "SOC100H5 SOC109H5")).toBe("unknown");
    expect(status("1.0 SSC credit", "SOC100H5")).toBe("unmet");
    // SP819 VPHC74H3 and HPS321H1
    expect(status("0.5 credit at the B-level in Art History", "VPHB39H3")).toBe("met");
    expect(status("0.5 credit at the B-level in Art History", "VPHA46H3")).toBe("unmet");
    expect(tree("0.5 credit in BR=1/ BR=2")).toBe("[0.5 credit in BR=1/ BR=2]");
    expect(status("0.5 credit in BR=1/ BR=2", "PHL100Y1")).toBe("unknown");
    // STA496H1 also asks for 80%.
    expect(status("0.5 STA credit at the 300+ level with a minimum grade of 80% in each course", "STA302H1")).toBe(
      "unknown",
    );
  });
});

describe("wording around a total", () => {
  it.each([
    ["ANTB44H3", "Any 4.0 credits", 4],
    ["CCT302H5", "A minimum of 8.0 credits.", 8],
    ["CCT341H5", "Minimum of 8.0 credits.", 8],
    ["AFR370H1", "Completion of 4.0 credits", 4],
    ["BIOD98Y3", "Satisfactory completion of 13.5 credits", 13.5],
    ["CDN370H1", "8.0 credits completed.", 8],
    ["ENT200H1", "4.0 credits in any subject", 4],
    ["NMC447H1", "9.0 credits in any field", 9],
    ["CDN390H1", "4.0 credits. Students who do not meet the prerequisite are encouraged to contact the Program Director.", 4],
    ["PSY299Y5", "Completion of 4.0 FCE", 4],
    ["ENG202H5", "Open to students who have successfully completed at least 4.0 full credits.", 4],
    ["PHL301H1", "7.5 courses (in any field)", 7.5],
  ])("reads %s's %s", (_course, raw, amount) => {
    check(raw, credits(Math.ceil(amount)), credits(Math.ceil(amount) - 1));
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("leaves SOC390Y1's sentence to the student once its credits are there", () => {
    const raw =
      "Students must have completed 10.0 credits towards their degree, which includes a 0.5 credit SOC course at the 200+ level to be eligible for 300-level Independent Research.";
    expect(status(raw, `SOC201H1 ${credits(10)}`)).toBe("unknown");
    expect(status(raw, credits(9))).toBe("unmet");
  });

  it("keeps the other options and conditions beside a total", () => {
    // PHL200H5
    expect(status("PHL103H5 or PHL113H5 or 4.0 credits.", credits(4))).toBe("met");
    expect(status("PHL103H5 or PHL113H5 or 4.0 credits.", "PHL103H5")).toBe("met");
    expect(status("PHL103H5 or PHL113H5 or 4.0 credits.", credits(3))).toBe("unmet");
    // POL324H1
    const raw = "1.0 credit in POL/ JPA/ JPF courses or EUR200Y1";
    expect(status(raw, "EUR200Y1")).toBe("met");
    expect(status(raw, "POL101H1 JPA301H1")).toBe("met");
    expect(status(raw, "POL101H1")).toBe("unmet");
    // GGR383H5 and MUN370H1
    expect(status("14.0 credits or permission of instructor", credits(14))).toBe("met");
    expect(status("14.0 credits or permission of instructor", credits(13))).toBe("unknown");
    expect(status("14.0 credits and permission of instructor", credits(14))).toBe("unknown");
    // ENG201H1
    expect(status("1.0 ENG credit or any 4.0 credits", "ENG110Y1")).toBe("met");
    expect(status("1.0 ENG credit or any 4.0 credits", credits(4))).toBe("met");
    expect(status("1.0 ENG credit or any 4.0 credits", `ENG110H1 ${credits(3)}`)).toBe("unmet");
  });

  it.each([
    ["ANT390H1", "9.0 credits. Further prerequisites vary from year to year, consult the department.", credits(9), credits(8)],
    [
      "MAT482H1",
      "6.0 APM/MAT credits at the 100, 200 and 300-level. Possible additional topic-specific prerequisites.",
      "MAT137Y1 MAT223H1 MAT224H1 MAT237Y1 MAT246Y1 APM346Y1 MAT334Y1",
      credits(6),
    ],
    [
      "CTLA01H3",
      "No more than 10.0 credits completed. Students are required to take a diagnostic test of academic English skills in advance of the first day of class.",
      credits(10),
      credits(11),
    ],
  ])("asks for a check of what %s needs besides its credits", (_course, raw, enough, short) => {
    expect(status(raw, enough)).toBe("unknown");
    expect(status(raw, short)).toBe("unmet");
  });

  it("reads maximums and ranges", () => {
    // MGY280H1
    check("Students cannot have completed more than 8.5 credits", credits(2), credits(9));
    // HIS299Y5 and CHM299Y5
    const range = "Completion of at least 4.0 and not more than 9.0 credits.";
    check(range, credits(5), credits(3));
    expect(status(range, credits(10))).toBe("unmet");
    expect(status("At least 4.0 credits and no more than 10.0 credits", credits(11))).toBe("unmet");
    // CTLA01H3
    check("No more than 10.0 credits completed.", credits(10), credits(11));
    // PSYB90H3
    check("a minimum of 4.0 and maximum of 9.5 overall credits completed", credits(4), credits(10));
    // JEG400Y5
    check("15.0-18.0 credits", credits(15), credits(14));
  });

  it("does not take the credits behind a GPA in PSYD98Y3 for a total", () => {
    const raw = "PSYC02H3 and [GPA of 3.3 or higher over the last 5.0 credit equivalents completed]";
    expect(tree(raw)).toBe('all of(PSYC02H3, "GPA of 3.3 or higher over the last 5.0 credit equivalents completed")');
    expect(status(raw, "PSYC02H3")).toBe("unknown");
  });
});

describe("totals that include other rules", () => {
  it.each([
    ["HIS357H1", "2.0 credits including 1.0 HIS credit", "HIS101Y1 ENG110Y1", "HIS101H1 ENG110Y1 ENG150Y1"],
    ["ESS425H1", "2.0 credits, of which 1.0 credits must be 300+ level ESS/ JEG courses", "ESS301H1 JEG401H1 ENG110Y1", "ESS301H1 JEG201H1 ENG110Y1"],
    ["PHL329H1", "2.0 credits with at least 1.5 PHL credits", "PHL100Y1 PHL201H1 ENG101H1", "PHL100Y1 ENG110Y1"],
    ["HPS300H1", "1.0 credit in HPS courses, including 0.5 at the 200-level", "HPS100H1 HPS200H1", "HPS100H1 HPS300H1"],
    ["SDS460Y1", "1.0 credits in SDS, 0.5 of which needs to be a 300+ level SDS course", "SDS255H1 SDS354H1", "SDS255H1 SDS256H1"],
    ["MATC90H3", "3.0 credits, including 1.0 credits in MAT courses [excluding MATA02H3], of which 0.5 credit must be at the B-level", `MATA31H3 MATB24H3 ${credits(2)}`, `MATA02H3 MATB24H3 ${credits(2)}`],
    ["EEB455H1", "at least 2.0 credits (including 1.0 EEB credit at the 300+ level)", "EEB313H1 EEB428H1 ENG110Y1", "EEB113H1 EEB428H1 ENG110Y1"],
  ])("checks both parts of %s's %s", (_course, raw, enough, short) => {
    check(raw, enough, short);
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("keeps HMB453H1's total when slashes follow the included credit", () => {
    const raw =
      "Completion of 14.0 credits including 0.5 HMB/ CJH credit at the 300-level/ JSU237H1/ PHS300H1";
    expect(tree(raw)).toBe("all of([14.0 credits], one of([0.5 HMB/ CJH credit at the 300-level], JSU237H1, PHS300H1))");
    expect(status(raw, "JSU237H1")).toBe("unmet");
    expect(status(raw, `JSU237H1 ${credits(14)}`)).toBe("met");
    expect(status(raw, credits(15))).toBe("unmet");
  });

  it("keeps DRE346H5's total beside a choice written with a slash", () => {
    const raw = "4.0 full credits, including DRE/ENG121H5 and DRE/ENG122H5";
    expect(tree(raw)).toBe(
      "all of([4.0 full credits], one of(DRE121H5, ENG121H5), one of(DRE122H5, ENG122H5))",
    );
    expect(status(raw, "ENG121H5 DRE122H5")).toBe("unmet");
    expect(status(raw, `ENG121H5 DRE122H5 ${credits(3)}`)).toBe("met");
  });

  it.each([
    ["JOUA06H3", "9.0 credits, including: JOUA01H3 and JOUA02H3", "all of([9.0 credits], JOUA01H3, JOUA02H3)"],
    ["SOCD10H3", "8.0 credits [including WSTB05H3]", "all of([8.0 credits], WSTB05H3)"],
    ["PSY299Y5", "Completion of 4.0 FCE including PSY100Y5", "all of([4.0 FCE], PSY100Y5)"],
    ["ENG480H1", "4.0 ENG credits (including ENG202H1, ENG203H1) and any 9.0 credits", "all of([4.0 ENG credits], ENG202H1, ENG203H1, [any 9.0 credits])"],
    ["GASD06H3", "Any 8.0 credits, including: [0.5 credit at the A- or B-level in GAS courses] and [0.5 credit at the C-level in GAS courses]", "all of([Any 8.0 credits], [0.5 credit at the A- or B-level in GAS courses], [0.5 credit at the C-level in GAS courses])"],
    ["PHLD09H3", "3.5 credits in PHL courses, including [PHLC10H3 and 0.5 credit at the C-level]", "all of([3.5 credits in PHL courses], PHLC10H3, [0.5 credit at the C-level in PHL])"],
    ["WSTD10H3", "2.5 credits in WST courses, including: [WSTB05H3 and 0.5 credit at the C-level]", "all of([2.5 credits in WST courses], WSTB05H3, [0.5 credit at the C-level in WST])"],
  ])("lists what %s's %s names", (_course, raw, expected) => {
    expect(tree(raw)).toBe(expected);
    expect(status(raw, "")).toBe("unmet");
  });

  it("asks WSTD10H3's C-level credit from its own subject", () => {
    const raw = "2.5 credits in WST courses, including: [WSTB05H3 and 0.5 credit at the C-level]";
    const four = "WSTB05H3 WSTA01H3 WSTA03H3 WSTB09H3";
    check(raw, `${four} WSTC02H3`, `${four} WSTB10H3 CSCC24H3`);
  });

  it.each([
    [
      "VCC407H5",
      "13.0 credits including a minimum of 1.0 VCCcredit and (VCC101H5 or VCC201H5)",
      `VCC101H5 VCC205H5 VCC206H5 ${credits(12)}`,
      `VCC101H5 VCC205H5 ${credits(12)}`,
      `VCC101H5 VCC205H5 VCC206H5 ${credits(11)}`,
    ],
    [
      "CSC495H1",
      "CSC494H1, 14.0 credits including 1.5 credits in 300+ level CSC courses.",
      `CSC494H1 CSC301H1 CSC302H1 CSC401H1 ${credits(12)}`,
      `CSC494H1 CSC301H1 CSC302H1 ${credits(13)}`,
      `CSC494H1 CSC301H1 CSC302H1 CSC401H1 ${credits(11)}`,
    ],
  ])("asks for a check when a course beside %s's total also fills the part inside it", (_course, raw, enough, shared, short) => {
    check(raw, enough, short);
    expect(status(raw, shared)).toBe("unknown");
  });

  it("checks the smaller amount after ECTC60H3's \"with\"", () => {
    const raw = "Completion of 4.0 credits, with 2.0 credits at the B-level";
    const four = "ECTB58H3 ECTB60H3 ECTB61H3 ECTB66H3";
    check(raw, `${four} HISA01Y3 HISC02Y3`, credits(4).replaceAll("Y1", "H1"));
    expect(status(raw, "HISA01Y3 HISA02Y3 HISC02Y3 HISC03Y3")).toBe("unmet");
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("holds ENV341H1 back below its total even though the rest cannot be read", () => {
    // The calendar never closes this bracket.
    const raw =
      "Completion of 8.0 credits, including ENV221H1/ ENV222H1 or (BIO230H1/ BIO255H1, and enrolment in the HMB Specialist in Global Health.";
    expect(status(raw, "")).toBe("unmet");
    expect(status(raw, `ENV221H1 ${credits(7)}`)).toBe("unmet");
    expect(status(raw, `ENV221H1 ${credits(8)}`)).toBe("unknown");
    // COG498H1
    expect(status("14.0 credits and a minimum cGPA of 3.0", credits(13))).toBe("unmet");
    expect(status("14.0 credits and a minimum cGPA of 3.0", credits(14))).toBe("unknown");
  });
});

describe("credits from a list of courses", () => {
  const list = "1.0 credit from(STA256H5, STA258H5, STA260H5)";

  // How each course words its list, always around ECO311H5's three courses.
  it.each([
    ["ECO311H5", "1.0 credit from (STA256H5 or STA258H5 or STA260H5)"],
    ["LIN376H5", "1.0 credit from the following: STA256H5 or STA258H5 or STA260H5"],
    ["IDSD90H3", "1.0 credit from: STA256H5, STA258H5 or STA260H5"],
    ["POLD42H3", "1.0 credits from the following [STA256H5, STA258H5, STA260H5]"],
    ["HPS372H1", "at least 1.0 credits in STA256H5, STA258H5, or STA260H5"],
    ["FRE441H1", "1.0 credit from 300-level French literature courses: STA256H5, STA258H5, STA260H5"],
    ["URB235H1", "1.0 credit from any of the following courses: STA256H5, STA258H5, STA260H5"],
    ["VPSC70H3", "1.0 credit taken from: STA256H5; STA258H5; or STA260H5"],
    ["GGR314H1", "1.0 credit from STA256H5; STA258H5, STA260H5"],
    ["BIO339H5", "1.0 credit from STA256H5 and STA258H5 and STA260H5"],
  ])("lets any of the courses count in the wording of %s: %s", (_course, raw) => {
    expect(tree(raw)).toBe(list);
    check(raw, "STA256H5 STA260H5", `STA256H5 ${credits(1)}`);
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("reads HPS372H1's list inside its total", () => {
    const raw =
      "4.0 credits, of which at least 0.5 credits in HPS100H1, HPS200H1, HPS120H1, HPS250H1, VIC173H1, PHL250H1, or PHL255H1";
    check(raw, `VIC173H1 ${credits(4)}`, credits(5));
    expect(status(raw, `VIC173H1 ${credits(3)}`)).toBe("unmet");
  });

  it("counts the two sides of a slash in WRR405Y1's list as one course", () => {
    const raw =
      "1.0 credit from WRR103H1/WRR104H1, WRR201H1, WRR203H1, WRR303H1, WRR305H1, WRR413H1, WRR414H1";
    expect(tree(raw)).toBe(
      "1.0 credit from(one of(WRR103H1, WRR104H1), WRR201H1, WRR203H1, WRR303H1, WRR305H1, WRR413H1, WRR414H1)",
    );
    // The calendar does not say whether both can count.
    expect(status(raw, "WRR103H1 WRR104H1")).toBe("unknown");
    check(raw, "WRR104H1 WRR201H1", "WRR104H1");
  });

  it("lets every course count where slashes are the only separator", () => {
    // HIS444H1
    const raw = "HIS208Y1 or 1.0 credit from HIS241H1/ HIS242H1/ HIS244H1/ HIS268H1/ HIS354H1/ HIS391H1/ JJH370H1";
    check(raw, "HIS241H1 HIS242H1", "HIS241H1");
  });

  it("still asks for MUN368H1's application after its list", () => {
    const raw =
      "10.0 credits, including 1.0 credit from MUN200H1/ MUN210H1/ MUN201H1/ MUN220H1/ MUN221H1 completed before MUN368H1 is taken, and an application/interview.";
    expect(tree(raw)).toBe(
      'all of([10.0 credits], 1.0 credit from(MUN200H1, MUN210H1, MUN201H1, MUN220H1, MUN221H1), "an application/interview.")',
    );
    expect(status(raw, `MUN200H1 MUN221H1 ${credits(9)}`)).toBe("unknown");
    expect(status(raw, credits(10))).toBe("unmet");
  });

  it("adds up credits where URB235H1's list mixes half and full courses", () => {
    const raw = "1.0 credit from any of the following courses: ECO101H1, ECO105Y1, GGR107H1";
    expect(status(raw, "ECO105Y1")).toBe("met");
    expect(status(raw, "ECO101H1 GGR107H1")).toBe("met");
    expect(status(raw, "ECO101H1")).toBe("unmet");
  });

  it.each([
    ["CRI422H1", "1.0 credit from: CRI205H1, CRI210H1, CRI225H1 and a 0.5 CRI credit at the 300-level", "all of(1.0 credit from(CRI205H1, CRI210H1, CRI225H1), [a 0.5 CRI credit at the 300-level])"],
    ["ESS362H1", "1.0 credit from: PHY131H1/PHY132H1/CHM135H1 and ESS261H1/ESS262H1", "all of(1.0 credit from(PHY131H1, PHY132H1, CHM135H1), one of(ESS261H1, ESS262H1))"],
    ["MST400Y1", "10.0 credits including 1.0 LAT credit at the 300-level or 1.0 credit from MST222H1, MST323H1", "all of([10.0 credits], one of([1.0 LAT credit at the 300-level], 1.0 credit from(MST222H1, MST323H1)))"],
    ["HMB406H1", "0.5 additional credit from HMB306H1, PHL281H1, or another ethics course", 'one of(0.5 additional credit from(HMB306H1, PHL281H1), "another ethics course")'],
  ])("ends %s's list where the next rule starts", (_course, raw, expected) => {
    expect(tree(raw)).toBe(expected);
  });
});

describe("one of and two of", () => {
  it.each([
    ["PHL455H1", "One of PHL355H1, PHL357H1 or HPS250H1, 4.0 PHL credits", "PHL355H1", "PHL355H1 PHL100Y1 PHL200Y1 PHL205Y1 PHL265Y1"],
    ["HMB443H1", "Completion of 14.0 credits including one of BIO230H1/ BIO255H1, and 0.5 HMB credit at the 300-level", `BIO230H1 ${credits(14)}`, `BIO230H1 HMB302H1 ${credits(14)}`],
    ["HIS452H1", "9.0 credits including one of HIS241H1, HIS242H1, and a minimum 1.0 HIS credit", `HIS241H1 ${credits(9)}`, `HIS241H1 HIS301Y1 ${credits(9)}`],
    ["PCL345H1", "One of PSL300H1/ PSL301H1, and completion of 9.0 credits.", "PSL300H1", `PSL300H1 ${credits(9)}`],
  ])("still needs the credits after %s's list", (_course, raw, short, enough) => {
    check(raw, enough, short);
  });

  it("reads the courses after NMC465H1's one of the following", () => {
    const raw = "9.0 credits, including one of the following: ARH312Y1, NMC260H1, NMC262H1.";
    check(raw, `NMC260H1 ${credits(9)}`, credits(9));
  });

  it("reads COG344H1's one of either", () => {
    const raw = "COG250Y1 and one of either LIN232H1/LIN241H1 or JLP315H1/JLP374H1.";
    check(raw, "COG250Y1 JLP374H1", "COG250Y1");
    expect(parseRequisite(raw).confidence).toBe("full");
  });

  it("counts two of the courses in CSB427H1's slash list", () => {
    const raw = "BIO260H1/HMB265H1, two of CSB328H1/CSB331H1/CSB349H1/MGY350H1";
    check(raw, "BIO260H1 CSB328H1 CSB331H1", "BIO260H1 CSB328H1");
    // A list with enough parts keeps its slash alternatives together.
    check("two of CSB328H1/CSB331H1, CSB349H1/MGY350H1", "CSB328H1 MGY350H1", "CSB328H1 CSB331H1");
  });
});

describe("courses that could count twice", () => {
  it("asks for a check when LIN305H1's named courses also fill its credit", () => {
    const raw = "LIN101H1, LIN102H1, and 1.0 credit in LIN/JAL";
    expect(status(raw, "LIN101H1 LIN102H1")).toBe("unknown");
    expect(status(raw, "LIN101H1 LIN102H1 LIN228H1 JAL253H1")).toBe("met");
    expect(status(raw, "LIN101H1 JAL253H1")).toBe("unmet");
    // PHL354H5
    expect(status("PHL103H5 and PHL245H5 and 0.5 credit in PHL or CSC or MAT", "PHL103H5 PHL245H5")).toBe("unknown");
  });

  it("counts named courses inside the totals that include them", () => {
    // GGR323H1 and AFR354H1
    expect(status("1.0 credit in GGR, including GGR223H1", "GGR223H1 GGR101H1")).toBe("met");
    expect(status("HIS101Y1 and 2.0 credits", "HIS101Y1 ENG110Y1")).toBe("met");
  });

  it.each([
    ["CIN349H1", "CIN105Y1, CIN201Y1, and 1.0 additional CIN credits", "CIN105Y1 CIN201Y1", "CIN105Y1 CIN201Y1 CIN301Y1"],
    ["EUR300H1", "EUR200Y1 and 2.0 additional credits", "EUR200Y1 HIS101Y1", "EUR200Y1 HIS101Y1 HIS102Y1"],
    ["PHLC45H3", "PHLB33H3 and [an additional 0.5 credit in PHL courses]", "PHLB33H3", "PHLB33H3 PHLB35H3"],
    ["PSY304Y1", "PSY100H1 and 0.5 credits of additional courses in PSY", "PSY100H1", "PSY100H1 PSY201H1"],
    ["EAS470H1", "EAS209H1, EAS320Y1 (or its equivalent), an additional 1.0 credit in EAS courses at the 300+ level", "EAS209H1 EAS320Y1", "EAS209H1 EAS320Y1 EAS301Y1"],
  ])("needs the additional credits in %s's %s on top", (_course, raw, short, enough) => {
    check(raw, enough, short);
  });

  it("needs HMB406H1's additional list on top of the 300-level credit in its total", () => {
    const raw =
      "Completion of 14.0 credits including 0.5 HMB/CJH/EHJ/JNH credit at the 300-level, and 0.5 additional credit from HMB306H1, PHL281H1, or another ethics course with prior approval from the unit";
    // One course for both halves leaves only "another ethics course".
    expect(status(raw, `HMB306H1 ${credits(27)}`)).toBe("unknown");
    expect(status(raw, `HMB306H1 HMB301H1 ${credits(14)}`)).toBe("met");
    expect(status(raw, `PHL281H1 HMB301H1 ${credits(14)}`)).toBe("met");
    expect(status(raw, `PHL281H1 ${credits(20)}`)).toBe("unmet");
  });

  it("does not know what NROD60H3's additional course comes on top of", () => {
    const raw =
      "An additional 0.5 credit from the following: [BIOC44H3/(NROC34H3) or NROC36H3 or NROC61H3 or NROC64H3 or NROC69H3]";
    expect(status(raw, "BIOC44H3")).toBe("unknown");
    expect(status(raw, "BIOC32H3")).toBe("unmet");
  });

  it("adds ENG311H5's additional credits to its first amount", () => {
    const raw = "1.0 credit in ENG and 3.0 additional credits.";
    check(raw, `ENG101H5 ENG102H5 ${credits(3)}`, `ENG101H5 ENG102H5 ${credits(2)}`);
    expect(status(raw, credits(5))).toBe("unmet");
    // More ENG courses can make up the 3.0.
    expect(status(raw, "ENG101Y5 ENG102Y5 ENG103Y5 ENG104Y5")).toBe("met");
  });

  it("asks for a check where the additional credits may already be in the total", () => {
    // INS403H1
    const raw = "4.0 credits, INS201Y1, plus 1.0 additional INS credits";
    expect(status(raw, `INS201Y1 INS301Y1 ${credits(2)}`)).toBe("unknown");
    expect(status(raw, `INS201Y1 INS301Y1 ${credits(3)}`)).toBe("met");
    expect(status(raw, `INS201Y1 ${credits(4)}`)).toBe("unmet");
    // PHL358H5 does not say what its credits come on top of.
    expect(status("1.5 additional credits in PHL", "PHL101Y5 PHL102Y5")).toBe("unknown");
  });
});

function course(code: string, maxCredit: number, prerequisitesText = ""): Course {
  return {
    code,
    sectionCode: "S",
    name: code,
    maxCredit,
    primaryFull: false,
    breadths: [],
    primaryTeachMethod: "LEC",
    sections: [{ teachMethod: "LEC", currentEnrolment: 10, maxEnrolment: 100, enrolmentInd: "" }],
    cmCourseInfo: { prerequisitesText, corequisitesText: "", exclusionsText: "", breadthRequirements: [] },
  } as unknown as Course;
}

describe("published credit values", () => {
  // Half courses by their code, but not in the timetable.
  const weights = new Map([
    ["COPB50H3", 0],
    ["INT300H1", 0],
    ["INT301H1", 0],
    ["APS100H1", 0.25],
    ["CHE191H1", 0.15],
  ]);

  it.each([
    ["CAS413H1", "14.0 credits", `${credits(13)} INT300H1 INT301H1`],
    ["HLTB60H3", "Completion of 2.0 credits", "BIOA01H3 BIOA02H3 PSYA01H3 COPB50H3"],
    ["AMS300H1", "6.0 credits", `${credits(5)} APS100H1 CHE191H1`],
  ])("does not reach %s's %s with work terms and small Engineering courses", (_course, raw, codes) => {
    expect(status(raw, codes, weights)).toBe("unmet");
    // Retired codes are not in the timetable, so their H or Y still counts.
    expect(status(raw, `${codes} HIS109Y1`, weights)).toBe("met");
  });

  it("uses them in a list of courses", () => {
    const raw = "0.5 credit from APS100H1, CHE191H1, MAT186H1";
    expect(status(raw, "APS100H1 CHE191H1", weights)).toBe("unmet");
    expect(status(raw, "APS100H1 MAT186H1", weights)).toBe("met");
  });

  const courses = [
    course("INT300H1", 0),
    course("HIS101Y1", 1),
    course("HIS102Y1", 1),
    course("HIS238H1", 0.5, "HIS101Y1; 1.5 credits"),
    course("HIS298H1", 0.5, "HIS101Y1; 3.0 credits including an approved project"),
  ];
  const graph = buildRequisiteGraph(courses);

  it("reach the path view's requirements and unlocked courses", () => {
    const context = (codes: string) => ({
      completed: completed(codes), historyComplete: true, permissions: new Set<string>(), planned: [],
    });
    const unlocked = (codes: string) =>
      computeUnlockedCourses(graph, "HIS101Y1", context(codes)).find(({ code }) => code === "HIS238H1")?.status;
    expect(unlocked("HIS101Y1 INT300H1")).toBe("missing");
    expect(unlocked("HIS101Y1 HIS102Y1")).toBe("met");

    const root = graph.nodes.get("HIS238H1")!.requisites.prereq!.root!;
    const rows = (isGroupNode(root) ? root.children : []).map((node, index) => ({ id: String(index), node }));
    const check = checkCourse(courses[3]!, graph, context("HIS101Y1 INT300H1"));
    expect(summarizeRows(rows, { ...check, kind: "prereq" }).satisfied).toBe(1);
  });

  it("hold back a suggestion until the credits are there", () => {
    const program = {
      id: "P",
      name: "History Major",
      completion: parseCompletionRequirements("<p>(6.0 credits)</p><p>1. HIS101Y1, HIS238H1, HIS298H1</p>"),
    } as DegreeProgram;
    const suggest = (codes: string) =>
      suggestCourses({
        target: planningTerms("winter")[0],
        graph,
        programs: [{ program, overrides: new Set() }],
        completed: completed(codes),
        pinned: [],
        breadthIndex: buildBreadthIndex(courses),
        breadthAssignments: {},
        count: 5,
      }).map((pick) => pick.code);
    expect(suggest("HIS101Y1 INT300H1")).toEqual([]);
    expect(suggest("HIS101Y1 HIS102Y1")).toContain("HIS238H1");
    // Its 3.0 credits are missing, whatever the rest of the rule means.
    expect(suggest("HIS101Y1 HIS102Y1")).not.toContain("HIS298H1");
  });
});
