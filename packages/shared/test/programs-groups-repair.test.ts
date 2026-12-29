import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements } from "../src";
import type { DegreeProgram } from "../src";

function page(...rows: string[]) {
  return parseCompletionRequirements("<p>(9.0 credits)</p>" + rows.map((row) => `<p>${row}</p>`).join(""));
}

function progress(completion: ReturnType<typeof page>, codes: string, weight: number | null = null) {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, weight]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses;
}

function first(completion: ReturnType<typeof page>, codes: string) {
  return progress(completion, codes)["0.0"]!;
}

describe("conditions attached to individual options", () => {
  it("requires one language even when the appendix uses one subject for several languages (ASMAJ0235)", () => {
    const completion = page(
      "1. 1.0 additional credit from Group A or B, OR 1.0 credit at any level of an Asian language (see Accepted Language Courses below)",
      "Group A: Social Science AFR389H1 , CAS200H1 , CAS201H1 , CAS202H1",
      "Group B: Humanities BPM214H1 , CAS310H1 , CAS320H1 , CAS350H1",
      "Accepted Language Courses EAS100Y1 , EAS201H1 , EAS212H1 , HIN211H5 , HIN212H5",
    );
    expect(first(completion, "EAS201H1 EAS212H1").status).toBe("unknown");
    expect(first(completion, "EAS100Y1").status).toBe("met");
    expect(first(completion, "CAS200H1 BPM214H1").status).toBe("met");
  });

  it("counts the mandatory pair and a separate zero-credit placement (SCSPE2431J)", () => {
    const completion = page(
      "Students must complete: COPC71H3 – Management Co-op Work Term 1 COPC80H3 – International Co-op Work Term",
      "In addition, students must complete at least one of the following co-op work term courses: COPC72H3 – Management Co-op Work Term 2 COPC73H3 – Management Co-op Work Term 3 COPC80H3 – International Co-op Work Term (in addition to the required international co-op work term listed above)",
    );
    const pair = progress(completion, "COPC71H3 COPC80H3", 0);
    expect(pair["0.0"]!.status).toBe("met");
    expect(pair["0.1"]!.status).toBe("unmet");
    const all = progress(completion, "COPC71H3 COPC80H3 COPC72H3", 0);
    expect([all["0.0"]!.status, all["0.1"]!.status]).toEqual(["met", "met"]);
  });

  it.each([
    ["ASMAJ1469", "1.0 credit from: AFR353H1 / CAS310H1 / RLG309H1 or with permission of the Director: HIS304H1 / HIS389Y1",
      "HIS389Y1", "AFR353H1 CAS310H1"],
    ["ASSPE2290", "1.0 credit from MAT327H1 , CSC207H1 , or any remaining 300+ level STA courses not used toward other program requirements - STA304H1 , STA305H1 , STA497H1 ( STA399H1 and STA399Y1 may be considered on a case by case basis with the approval of the Associate Chair, Undergraduate Studies (Statistics)).",
      "STA399Y1", "STA304H1 STA305H1"],
    ["ASMAJ1305A", "0.5 credit from Fourth-year Geographic Data Science Elective: GGR415H1 , STA465H1 Note: 0.5 credit from GGR493Y1 can be used to meet this requirement, based on suitability of the placement for this program and approval by the department. 0.5 credit from GGR499H1 can be used to meet this requirement, based on suitability of the research topic for this program and approval by department.",
      "GGR499H1", "GGR415H1"],
    ["ASMAJ1626", "1.0 credit from POL219H1 , POL324H1 , POL387H1 , or any POL course with European content approved by the Program Coordinator.",
      "POL101H1 POL106H1", "POL219H1 POL324H1"],
  ])("keeps conditional options out of unrestricted courses in %s", (_id, rule, approval, free) => {
    const completion = page(rule);
    expect(first(completion, approval).status).not.toBe("met");
    expect(first(completion, free).status).toBe("met");
  });

  it("keeps the running total manual without charging it again (ASMIN1001)", () => {
    const completion = page("1. Additional philosophy courses to a total of 4.0 credits");
    expect(first(completion, "PHL281H1")).toMatchObject({ status: "unknown", requiredCredits: null });
  });
});

describe("course counts printed beside credits", () => {
  it("preserves the count after expanding a capped list with a level minimum (ASMIN1667)", () => {
    const completion = page(
      "Applications : Any 6 courses (3.0 credits) from Group E, including at least 1.0 credit at the 300/400-level. One course (0.5 credit) can be from Group F. Up to 1.0 credit can be used from GGR493Y1 , based on suitability of placement for this program, and approved by department.",
      "Group E: GGR217H1 , GGR221H1 , GGR225H1 , GGR251H1 , GGR252H1 , GGR320H1 , GGR323H1 , GGR491Y1",
      "Group F: GGR315H1 , GGR337H1",
    );
    const four = "GGR217H1 GGR221H1 GGR225H1 GGR251H1";
    expect(first(completion, four + " GGR491Y1").status).toBe("partial");
    expect(first(completion, four + " GGR491Y1 GGR252H1").status).toBe("met");
    expect(first(completion, four + " GGR320H1 GGR323H1").status).toBe("met");
    expect(first(completion, four + " GGR315H1 GGR337H1").status).not.toBe("met");
  });

  it("allows only one place per slash pair or year course before group conditions (ASSPE2030)", () => {
    const completion = page("Any 2 courses (1.0 credit) from GGR401H1 , GGR406H1 / JEG406H1 , GGR413H1 , GGR491Y1 , and 400-level courses in Group I. The total number of half courses from Group I (including 300-level courses) must not exceed 3 (1.5 credits). Up to one 0.5 credit can be used from GGR493Y1 , based on suitability of placement for this program, and approved by department.");
    for (const codes of ["GGR491Y1", "GGR406H1 JEG406H1", "GGR401H1 GGR493Y1"]) {
      expect(first(completion, codes).earnedCredits).toBe(0.5);
    }
    expect(first(completion, "GGR401H1 GGR413H1").status).toBe("met");
    expect(first(completion, "GGR491Y1 GGR406H1").status).toBe("met");
  });
});

describe("named lists and archived headings", () => {
  it("ends the rule at an embedded heading and makes the group available to earlier rules (ASMIN1707, 2025-26)", () => {
    const completion = page(
      "1. 1.0 credit from Group A",
      "2. 1.0 credit from Group B or AFR280Y1, or AFR380Y1 Group A: AFR250Y1, AFR270H1, AFR290H1",
      "Group B: ANT204H1, ANT345H1, ANT348H1",
    );
    const a = progress(completion, "AFR250Y1");
    expect(a["0.0"]!.status).toBe("met");
    expect(a["0.1"]!.earnedCredits).toBe(0);
    expect(progress(completion, "ANT204H1 ANT345H1")["0.1"]!.status).toBe("met");
    expect(progress(completion, "AFR380Y1")["0.1"]!.status).toBe("met");
  });

  it("keeps a slash before a group in the same choice (ASMAJ1001)", () => {
    const completion = page(
      "1. 1.5 credits from PHL271H1 / PHL275H1 / Group 2 (Value Theory)",
      "Group 2 - Value Theory: PHL265H1 , PHL295H1 , PHL365H1 , PHL366H1",
    );
    expect(first(completion, "PHL265H1 PHL295H1 PHL365H1").status).toBe("met");
    expect(first(completion, "PHL271H1 PHL275H1 PHL265H1").status).toBe("met");
    expect(first(completion, "PHL271H1 PHL275H1 PHL281H1").status).not.toBe("met");
  });

  it("intersects the subject and level with the named group (ASMAJ1536)", () => {
    const completion = page(
      "1. 0.5 credit in 300-level IRE course from Group A",
      "Group A: IRE339H1 / IRE342H1 / IRE346H1",
      "Group B: IRE345H1 / IRE349H1",
    );
    expect(first(completion, "IRE345H1").earnedCredits).toBe(0);
    expect(first(completion, "IRE339H1").status).toBe("met");
    expect(first(page("1. 0.5 credit in 300-level IRE course from Group A"), "IRE345H1").status).toBe("unknown");
  });

  it("uses the cluster heading even when the next heading ends its list (ASMAJ1160, 2022-23)", () => {
    const completion = page(
      "1. 0.5 credit in PSY at the 300/400-level from Group 1 in Cluster A",
      "Group 1 (Cluster A)", "PSY210H1, PSY311H1, PSY312H1, PSY313H1 Group 1 (Cluster B)",
      "PSY260H1, PSY359H1, PSY360H1, PSY390H1",
    );
    expect(first(completion, "PSY359H1").earnedCredits).toBe(0);
    expect(first(completion, "PSY210H1").earnedCredits).toBe(0);
    expect(first(completion, "PSY311H1").status).toBe("met");
    expect(completion.sections[0]!.clauses[3]!.advisory).toBe(true);
  });

  it("uses both levels within the Creative Writing list (ASMAJ1647B)", () => {
    const completion = page(
      "1. 3.0 credits from ENG courses, to include 2.0 credits from Creative Writing courses at the 300+ level, at least 0.5 credits of which must be from Creative Writing courses at the 400 level",
      "Creative Writing: ENG386H1 ; ENG387H1 ; ENG388H1 ; ENG389H1 ; ENG497H1 ; ENG498H1",
    );
    const base = "ENG386H1 ENG387H1 ENG388H1 ENG300H1 ENG301H1 ";
    expect(first(completion, base + "ENG497H1").status).toBe("met");
    expect(first(completion, base + "ENG389H1").status).not.toBe("met");
    expect(first(completion, base + "ENG400H1").status).not.toBe("met");
  });

  it("requires membership in the published group, even for recommendations (ASSPE2584)", () => {
    const rule = "1. PHL355H1 , PHL356H1 , plus 2.0 additional PHL credits, at least 0.5 credit of which must be from Course Group 2 - Value Theory (The courses PHL265H1 , PHL275H1 are recommended.)";
    const completion = page(rule, "Group 2 - Value Theory: PHL265H1 , PHL295H1 , PHL365H1 , PHL366H1");
    const base = "PHL355H1 PHL356H1 PHL200Y1 PHL271H1 ";
    expect(first(completion, base + "PHL265H1").status).toBe("met");
    expect(first(completion, base + "PHL275H1").status).not.toBe("met");
    expect(first(page(rule), base + "PHL265H1").status).not.toBe("met");
  });

  it("offers the named methodology group beside the fixed course (ASMAJ0235)", () => {
    const completion = page(
      "1. CAS450H1 OR 0.5 credit in a quantitative or qualitative methods course from Group C to fulfill the Research Competency required in the program.",
      "Group C: Methodology ANT380H1 , CAS450H1 , CRI350H1 , STA220H1",
    );
    expect(first(completion, "STA220H1").status).toBe("met");
    expect(first(completion, "STA221H1").status).not.toBe("met");
  });

  it("reads both headings in one paragraph (ASMIN1141, 2024-25)", () => {
    const completion = page(
      "1. An additional 1.0 credit from Groups A, B, C, D",
      "Group A: Gender ANT343H1, CAR317H1 Group B: Race, Anti-Racism and Ethnicity AFR150Y1, AFR250Y1",
      "Group C: Sexual Diversities ANT441H1, ANT456H1",
      "Group D: General Critical Equity ANT204H1, ANT324H1",
    );
    expect(first(completion, "AFR150Y1").status).toBe("met");
    expect(first(completion, "AFR180Y1").status).not.toBe("met");
  });

  it("makes writing categories alternatives and keeps outside choices manual (ASMIN2137, 2023-24)", () => {
    const completion = page(
      "2. 1.5 credits from the following courses not already used to fulfill requirement 1. Courses outside these lists, which include WRR topics and independent study courses, may be included as designated by the Program Director.",
      "Critical Analysis and Reasoning: WRR204H1/ LIN481H1/ PHL275H1/ PSY370H1",
      "Workplace Writing and Media: WRR104H1/ WRR300H1/ WRR301H1",
      "Language and Rhetoric: ANT253H1/ ANT329H1/ ENG100H1",
    );
    expect(first(completion, "LIN481H1 PHL275H1 PSY370H1").status).toBe("met");
    expect(first(completion, "LIN481H1 PHL275H1 WRR399H1").status).not.toBe("met");
    expect(completion.sections[0]!.clauses.slice(1).every((row) => row.advisory)).toBe(true);
  });

  it("keeps department lists under their headings and the numbered course active (ASMIN1407, 2019-20)", () => {
    const completion = page(
      "3. 2 full-course equivalents (FCEs) from Group A and B courses, with at least one FCE from each group.",
      "4. One DTS 400-level course",
      "Group A (Humanities) Courses", "Note: course = one full course or the equivalent in half courses.",
      "Centre for Jewish Studies CJS200H1 Introduction to Jewish Thought CJS201H1 Introduction to Jewish Culture CJS220H1 The Holocaust in Fiction CJS401H1 Community & Identity",
      "Group B (Social Sciences) courses",
      "Anthropology ANT204H1 Anthropology of the Contemporary World ANT318H1 The Preindustrial City and Urban Social Theory",
    );
    const pair = "CJS200H1 CJS201H1 ANT204H1 ANT318H1";
    expect(first(completion, pair).status).toBe("met");
    expect(first(completion, "CJS200H1 CJS201H1 CJS220H1 CJS401H1").status).not.toBe("met");
    expect(progress(completion, pair)["0.1"]!.status).toBe("unmet");
    expect(progress(completion, pair + " DTS400H1")["0.1"]!.status).toBe("met");
    expect(completion.sections[0]!.clauses.slice(2).every((row) => row.advisory)).toBe(true);
  });

  it("reads inline and following categories together, stopping at the next rule (ASMAJ1231, 2022-23)", () => {
    const completion = page(
      "3. 2.0 credits from the following elective courses, with at least 1.5 credits from courses with an SMC/CHC/CLT/MST designator. Students can choose courses from all four groups. History: MST201H1/ MST202H1/ MST211H1/ HIS320Y1",
      "Thought: MST210H1/ MST212H1/ MAT246H1/ PHL206H1",
      "And from the intensive research courses with changing topics in the fourth year: MST406H1, MST407Y1, MST435H1, SMC457H1.",
      "5. 0.5 credit from the following: MST406H1/ MST436H1/ SMC457H1.",
    );
    const result = progress(completion, "MST201H1 MST202H1 MST211H1 PHL206H1 MST436H1");
    expect(Object.keys(result)).toEqual(["0.0", "0.3"]);
    expect(result["0.0"]!.status).toBe("met");
    expect(result["0.3"]!.status).toBe("met");
    expect(first(completion, "HIS320Y1 PHL206H1 MST201H1").status).not.toBe("met");
  });
});

describe("distributions within one credit amount", () => {
  it("preserves both inline minimums and a flexible remainder (SCSPE0506)", () => {
    const completion = page(
      "1. 2.0 credits from the following, including at least 0.5 credit from Group A and at least 0.5 credit from Group B: Group A – Applied Linguistics LINB18H3 English Grammar LINB20H3 Sociolinguistics LINB60H3 Comparative Study of English and Chinese LINB62H3 Structure of American Sign Language Group B - Psycholinguistics and Computational Linguistics LINB19H3 Computers in Linguistics LINB29H3 Quantitative Methods in Linguistics",
    );
    expect(first(completion, "LINB18H3 LINB20H3 LINB60H3 LINB62H3").status).toBe("partial");
    expect(first(completion, "LINB18H3 LINB20H3 LINB60H3 LINB19H3").status).toBe("met");
  });

  it("requires the first group within the upper-level choices (ASSPE2364)", () => {
    const completion = page(
      "1. 2.0 credits at the 300+ level (at least 1.0 credit must be from Group 1) from: Group 1: CJH332H1 ; CSB; EEB; EHJ352H1 ; ENV432H1 Group 2: ANA; BCH; HMB; PCL201H1 , PCL302H1 ; PSL; PSY390H1",
    );
    expect(first(completion, "HMB300H1 HMB301H1 HMB302H1 HMB303H1").status).not.toBe("met");
    expect(first(completion, "CSB340H1 CSB350H1 BCH311H1 BCH340H1").status).toBe("met");
    expect(first(completion, "CSB340H1 CSB250H1 BCH311H1 BCH340H1").status).not.toBe("met");
  });

  it("uses only a unique earlier tradition with a matching printed list (ASMAJ0151)", () => {
    const completion = page(
      "3. 0.5 credit from one of the following traditions: RLG201H1 Indigenous Spiritualities and Religions/ RLG202H1 Judaism/ RLG208H1 Sikhism",
      "4. 2.0 credits from 300+ level Department for the Study of Religion courses, at least 0.5 credit of which must be in the same tradition as was chosen from #3 above. Indigenous Spiritualities and Religions: RLG331H1 Judaism: JRN301H1 , RLG313H1 , RLG320H1 , RLG321H1 , RLG325H1",
    );
    const status = (start: string) => progress(completion, start + " RLG313H1 RLG320H1 RLG321H1 RLG325H1")["0.1"]!.status;
    expect(status("RLG202H1")).toBe("met");
    expect(status("RLG201H1 RLG331H1")).toBe("met");
    expect(status("RLG201H1")).not.toBe("met");
    expect(status("RLG208H1")).toBe("unknown");
    expect(status("RLG201H1 RLG202H1")).toBe("unknown");
  });

  it("keeps the subject minimum in the same level and exclusion pool (SCSPE2289Z)", () => {
    const completion = page(
      "1. Additional Upper Level courses (3.0 credits) CSCC11H3 Introduction to Machine Learning and Data Mining STAC58H3 Statistical Inference [ STAD68H3 Advanced Machine Learning and Data Mining or STAD78H3 Machine Learning Theory] and 1.5 credits from the following (*): Any C or D-level CSC, MAT or STA courses, excluding: STAC32H3 , STAC53H3 and STAD29H3 , 1.0 credit must be STA courses.",
    );
    const base = "CSCC11H3 STAC58H3 STAD68H3 STAC50H3 CSCC24H3 ";
    expect(first(completion, base + "STAC51H3").status).toBe("met");
    for (const code of ["STAB22H3", "STAC32H3", "MATC44H3"]) {
      expect(first(completion, base + code).status).not.toBe("met");
    }
  });

  it("requires two clusters before using the flexible electives (SCSPE2540A)", () => {
    const completion = page(
      "5. Specialized Courses: Approaches to International Development (3.0 credits) A minimum of 1.0 credits must be chosen from two different clusters below for a total of 2.0 credits. The other 1.0 credits may be selected from any of the courses listed below, and IDSC07H3 , IDSC10H3 , IDSC15H3 , IDSC20H3 may also be counted towards the completion of this requirement.",
      "Culture and Society AFSB01H3 / HISB52H3 African Religious Traditions AFSB05H3 / ANTB05H3 Culture and Society in Africa",
      "Nature and Society EESB16H3 Feeding Humans EESB17H3 Hydro Politics ESTC34H3 Sustainability in Practice ESTC36H3 Knowledge and Policy",
      "Gender and/or Health and Development ANTC14H3 Feminism and Anthropology ANTC15H3 Genders and Sexualities ANTC24H3 Culture, Mental Illness, and Psychiatry ANTC61H3 Medical Anthropology",
    );
    const base = "EESB16H3 EESB17H3 IDSC07H3 IDSC10H3 ";
    expect(first(completion, base + "ESTC34H3 ESTC36H3").status).not.toBe("met");
    expect(first(completion, base + "ANTC14H3 ANTC15H3").status).toBe("met");
    expect(first(completion, base + "AFSB01H3 HISB52H3").status).not.toBe("met");
    expect(first(completion, base + "AFSB01H3 ANTB05H3").status).toBe("met");
    const aliases = "EESB16H3 EESB17H3 AFSB01H3 HISB52H3 AFSB05H3 ANTB05H3";
    expect(first(completion, aliases).status).not.toBe("met");
  });

  it("does not let one year's courses settle a combined block (SCSPE0351A)", () => {
    const completion = page("1. 1.0 credit CHMB55H3 Environmental Chemistry EESB02H3 Principles of Geomorphology Third Year: 1.0 credit EESC03H3 Geographic Information Systems EESC07H3 Groundwater Fourth Year: 0.5 credit EESC37H3 Structural Geology");
    expect(first(completion, "CHMB55H3 EESB02H3").status).toBe("unknown");
    expect(first(page("1. CHMB55H3 and EESB02H3"), "CHMB55H3 EESB02H3").status).toBe("met");
  });

  it("does not use optional complementary electives as language credits (SCSPE2431J)", () => {
    const completion = page("1. 2.0 credits in Foreign Languages: Students may, with the permission of the MIB Academic Director, take 1.0 credit in one language and 1.0 credit in another. Complementary Elective Courses (optional) GASB30H3 ANTA02H3 ANTB20H3 GGRA02H3");
    expect(first(completion, "GASB30H3 ANTA02H3 ANTB20H3 GGRA02H3")).toMatchObject({ status: "unknown", earnedCredits: 0 });
  });
});

describe("nearby choices that retain their restrictions", () => {
  it("keeps the subtotal with the named economics alternatives (ASMIN1478)", () => {
    const completion = page("Second Year (Core Courses, 1.0 credit) : ECO200Y1 / ECO204Y1 / ECO206Y1");
    expect(first(completion, "ECO200Y1").status).toBe("met");
    expect(first(completion, "ECO208Y1").status).not.toBe("met");
  });

  it("applies the minimum and cap to one elective list (ASMAJ1533)", () => {
    const completion = page("1. 2.0 credits of electives chosen from the following courses below, of which at least 1.0 credit must be at the 300- or 400-level and no more than 0.5 credit can be from IRE courses: GGR221H1 / GGR223H1 / GGR251H1 / PSY320H1 / PSY321H1 / IRE346H1 / IRE430H1");
    expect(first(completion, "GGR221H1 GGR223H1 PSY320H1 PSY321H1").status).toBe("met");
    expect(first(completion, "GGR221H1 GGR223H1 IRE346H1 IRE430H1").status).not.toBe("met");
    expect(first(completion, "GGR221H1 GGR223H1 GGR251H1 PSY321H1").status).not.toBe("met");
  });

  it("keeps the placement and pair limit out of the mandatory pools (ASMAJ2030, 2025-26)", () => {
    const completion = page("Applications: Any 4 courses (2.0 credits) from:",
      "Hydrology/GIS/Remote Sensing: GGR273H1, GGR274H1, GGR315H1/ GGR337H1, GGR373H1",
      "Up to 1.0 credit can be used from GGR493Y1, based on suitability of placement for this program, and approved by department. Any GGR course from the list for Core Courses and Fourth Year Courses not already used. Any course (0.5 credit) from Group I. No more than one from GGR273H1, GGR373H1.");
    expect(progress(completion, "GGR101H1 GGR107H1 GGR493Y1")["0.2"]).toBeUndefined();
    expect(first(completion, "GGR273H1 GGR373H1").status).not.toBe("met");
  });

  it("keeps a progressive single language across years manual (ASMAJ1626)", () => {
    const completion = page(
      "The distribution of the 7.0 credits is as follows: A two-year progressive sequence of courses in a single language totaling 2.0 credits. Specific language choices are listed below.",
      "1. 1.0 credit from one the following languages: German: GER100Y1 Italian: ITA100Y1",
      "2. 1.0 credit from one of the following languages: German: GER200Y1 Italian: ITA250Y1",
    );
    const mixed = progress(completion, "GER100Y1 ITA250Y1");
    expect(mixed["0.0"]!.status).not.toBe("met");
    expect(mixed["0.1"]!.status).toBe("met");
    expect(mixed["0.2"]!.status).toBe("met");
  });
});
