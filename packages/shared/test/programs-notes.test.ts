import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements, requirementAccepts } from "../src";
import type { DegreeProgram } from "../src";

function parse(...lines: string[]) {
  return parseCompletionRequirements("<p>(9.0 credits)</p><ol>" +
    lines.map((text) => `<li>${text}</li>`).join("") + "</ol>");
}

function clause(text: string) {
  return parse(text).sections[0]!.clauses[0]!;
}

function progress(text: string, codes: string) {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  const program = { id: "ASMAJ0000", completion: parse(text) } as DegreeProgram;
  return evaluateProgram(program, completed, new Set()).clauses["0.0"]!;
}

describe("deleted calendar wording", () => {
  it.each(["strike", "s", "del", 'span style="text-decoration: line-through"'])(
    "ignores %s for credit and suggestions while keeping the printed row (ASMIN2743)",
    (tag) => {
      const line = `1.0 credit from: STS248H1, <${tag}><a href="/course/VIC274H1">VIC274H1</a></${tag.split(" ")[0]}>, STS301H1`;
      expect(clause(line).text).toContain("VIC274H1");
      expect(clause(line).courses).toEqual(["STS248H1", "STS301H1"]);
      expect(progress(line, "STS248H1 VIC274H1").status).toBe("partial");
      expect(progress(line, "STS248H1 STS301H1").status).toBe("met");
    },
  );

  it("keeps the slot of a deleted rule", () => {
    const rows = parse("<del>VIC274H1</del>", "STS301H1").sections[0]!.clauses;
    expect(rows[0]).toMatchObject({ text: "VIC274H1", advisory: true, courses: [] });
    expect(rows[1]?.text).toBe("STS301H1");
  });
});

describe("exceptions to the courses on offer", () => {
  it("applies the exception to the earlier subject too (ASMIN0509)", () => {
    const text = "2.0 credits of 100- or 200-level ESS courses or 200-level JEG courses (excluding ESS103H1, ESS104H1, ESS105H1, and ESS205H1).";
    expect(progress(text, "ESS103H1 ESS104H1 ESS105H1 ESS205H1").earnedCredits).toBe(0);
    expect(requirementAccepts(clause(text).req!, "ESS103H1")).toBe(false);
    expect(progress(text, "ESS211H1 ESS224H1 ESS262H1 JEG205H1").status).toBe("met");
  });

  it("respects an exception after the description (SCMAJ1160)", () => {
    const text = 'Seminar in Psychology at the D-level (0.5 credit) All PSY D-level courses are considered "seminars", with the exception of PSYD98Y3.';
    expect(progress(text, "PSYD98Y3").status).toBe("unmet");
    expect(progress(text, "PSYD31H3").status).toBe("met");
  });

  it("removes the courses marked excluded after the total (ASMAJ1376)", () => {
    const text = "Additional 200/300/400-level CHM courses to a total of 7.0 credits (CHM299H1, CHM299Y1 excluded). Students may count either CHM395Y1 or CHM499Y1 towards Chemistry Major requirements.";
    expect(requirementAccepts(clause(text).req!, "CHM299Y1")).toBe(false);
    expect(requirementAccepts(clause(text).req!, "CHM310H1")).toBe(true);
  });

  it("does not count the list after 'will not count' (ASSPE2340)", () => {
    const text = "0.5 credit from PCL469H1 / LMP301H1. Additional courses that may strengthen your background in this program can be taken, but will not count towards your program: ANA300Y1 / ANA301H1";
    expect(progress(text, "ANA300Y1").status).toBe("unmet");
    expect(progress(text, "PCL469H1").status).toBe("met");
  });

  it("applies a separate program prohibition to the pool (ASMIN1645)", () => {
    const rows = parse("4.0 ENG credits", "ENG386H1, ENG387H1 and ENG498H1 may not be counted toward fulfilling the requirements for the Minor program in English.").sections[0]!.clauses;
    expect(rows[1]?.advisory).toBe(true);
    expect(requirementAccepts(rows[0]!.req!, "ENG386H1")).toBe(false);
    expect(requirementAccepts(rows[0]!.req!, "ENG270H1")).toBe(true);
  });

  it("keeps exclusions offered as alternatives (ASFOC2015A)", () => {
    const text = "POL222H1 (or one of its exclusions: ECO220Y1 / PSY201H1 / SOC202H1 / STA220H1; only 0.5 credit of ECO220Y1 can count toward this Focus)";
    expect(progress(text, "PSY201H1").status).toBe("met");
    expect(progress(text, "PSY202H1").status).toBe("unmet");
  });

  it("does not demand a forbidden course or either recommendation (ASMAJ2289)", () => {
    expect(clause("(STA237H1 and STA238H1 are strongly recommended. MAT221H1 may not be used for this requirement.)").advisory).toBe(true);
  });

  it("leaves a list defined in a different program for review (SCMIN2540A)", () => {
    const text = "Specialized Courses (2.0 credits) 2.0 credits from the courses listed in Requirement 5 of the Specialist BA in International Development Studies, of which at least 1.0 credit must be at the C- or D-level. POLB91H3 may be counted toward this requirement.";
    expect(clause(text)).toMatchObject({ credits: 2, req: { kind: "text", text } });
    expect(progress(text, "POLB91H3").status).toBe("unknown");
  });
});

describe("course descriptions and advice", () => {
  it.each([
    ["ASMAJ0571", "WGS160Y1 (normally taken in first year)", "WGS160Y1"],
    ["ASMAJ0385", "CJS200H1 / CJS201H1 (See Note)", "CJS201H1"],
    ["ASFOC1687A", "CSC308H1: Technology Leadership", "CSC308H1"],
    ["ASSPE1687", "JSC370H1 (Data Science II)", "JSC370H1"],
    ["ASMAJ1510", "ANT203Y1 Upper Years:", "ANT203Y1"],
    ["ERMAJ0151", "RLG101H5. It is recommended that this course be completed in the first year.", "RLG101H5"],
    ["ASMAJ0608", "(STA257H1, STA261H1)/ (STA237H1, STA238H1); while either pair of courses is accepted, we strongly recommend (STA257H1, STA261H1)", "STA237H1 STA238H1"],
    ["ERSPE2364", "(MAT132H5 or MAT135H5) and (MAT134H5 or MAT136H5) Note: (MAT132H5 and MAT134H5) - Calculus for Life Sciences is highly recommended.", "MAT135H5 MAT136H5"],
  ])("does not demand the annotation in %s", (_, text, codes) => {
    expect(progress(text, codes).status).toBe("met");
    expect(progress(text, "ZZZ100Y1").status).not.toBe("met");
  });

  it("does not turn recommended courses into additional requirements (ASSPE1102)", () => {
    const text = "BIO120H1; plus 2.5 first year Science credits (GGR101H1; CHM135H1, CHM136H1 recommended)";
    expect(requirementAccepts(clause(text).req!, "CHM135H1")).toBe(false);
    expect(progress(text, "BIO120H1").status).not.toBe("met");
  });

  it("does not offer out-of-pool recommendations for credit (ASMIN0509)", () => {
    const text = "2.0 credits of 100- or 200-level ESS courses or 200-level JEG courses. It is however recommended to include at least ESS262H1 / EEB240H1 / JEG100H1 and ESS224H1 .";
    expect(requirementAccepts(clause(text).req!, "EEB240H1")).toBe(false);
  });

  it("keeps the grade with the alternative it qualifies (ASMIN2289)", () => {
    const text = "MAT133Y1 (70%)/ MAT137Y1";
    expect(progress(text, "MAT133Y1").status).not.toBe("met");
    expect(progress(text, "MAT137Y1").status).toBe("met");
  });

  it.each([
    ["ASMAJ1076", "not taken in second year"],
    ["ASMAJ0365", "Only transfer credits that carry exclusions to CHM136H1 will be accepted"],
    ["ERMAJ1425", "with permission of the Program Advisor"],
  ])("retains a real condition in %s", (_, condition) => {
    const text = `CHM151Y1 (${condition})`;
    expect(progress(text, "CHM151Y1 CHM136H1").status).not.toBe("met");
    expect(JSON.stringify(clause(text).req)).toContain('"kind":"text"');
  });
});

describe("credit ceilings", () => {
  it.each([
    ["ASMIN2750", "Up to 1.0 credit from Cognate Courses: SMC219Y1, SMC229H1"],
    ["ASSPE1389", "Up to 1.0 credit may be taken from list 2: MGY360H1, MGY420H1"],
    ["ERMAJ2070", "ROP/Project courses: Maximum 2.0 credits:"],
    ["ERSPE2364", "Up to 1.0 credit may be taken from the following biology-related courses: GGR227H5 or GGR305H5."],
    ["ASMAJ1944", "At most a 0.5 credit from PHY407H1 and PHY408H1 can be used to satisfy Physics Major program requirements."],
  ])("does not score the maximum as a target in %s", (_, text) => {
    expect(clause(text)).toMatchObject({ advisory: true, req: null, credits: null });
  });

  it("keeps the full target and leaves undefined cognates for review (ASMAJ0338)", () => {
    const text = "6.5 additional PRT credits, of which up to 1.0 credit may be taken from: SPA courses at any level, LAS courses at any level, or cognate course offerings in EUR, GGR, HIS, POL.";
    expect(clause(text)).toMatchObject({ credits: 6.5, req: { kind: "text" } });
    expect(progress(text, "SPA100Y1").status).toBe("unknown");
  });

  it.each([
    ["ASMAJ2015", "1.0 credit from: POL101H1, POL106H1. A maximum of 0.5 credit may be substituted from the following first-year courses: POL191H1, POL192H1.", "POL101H1", "POL191H1", "POL192H1"],
    ["ASSPE1253", "2nd year elective courses: 1.0 credit from ESS224H1, ESS261H1; up to 0.5 credit of this requirement can be satisfied by taking one of the following ethics courses: IMC200H1 / INS201Y1", "ESS224H1", "IMC200H1", "INS201Y1"],
  ])("limits the substitutes within the required amount in %s", (_, text, ordinary, first, second) => {
    expect(clause(text).credits).toBe(1);
    expect(progress(text, first + " " + second).earnedCredits).toBe(0.5);
    expect(progress(text, ordinary + " " + first).status).toBe("met");
  });

  it("links a maximum from the notes to the choice above (ERMIN0797)", () => {
    const rows = parse("3.0 credits from any remaining CIN courses at the 200 level or above, VCC205H5, VCC334H5.",
      "Notes:", "A maximum of 1.0 credit may be taken from: DRE350H5, DRE352H5, FRE393H5.").sections[0]!.clauses;
    expect(rows[0]?.req).toMatchObject({ limit: { credits: 1, courses: ["DRE350H5", "DRE352H5", "FRE393H5"] } });
    expect(rows[2]?.advisory).toBe(true);
  });

  it("can earn the entire amount from list 1 (ASSPE1389)", () => {
    const completion = parse("2.5 credits from Microbiology Lists 1 and 2, distributed as follows:",
      "At least 1.5 credits must be taken from list 1: MGY428H1, MGY440H1, MGY441H1, MIJ485H1, BCH449H1",
      "Up to 1.0 credit may be taken from list 2: MGY360H1, MGY420H1, MGY425H1");
    const program = { id: "ASSPE1389", completion } as DegreeProgram;
    const check = (...codes: string[]) => evaluateProgram(program, Object.fromEntries(codes.map((code) => [code, null])), new Set());
    expect(check("MGY428H1", "MGY440H1", "MGY441H1", "MIJ485H1", "BCH449H1")).toMatchObject({ metClauses: 1, totalClauses: 1, earnedCredits: 2.5 });
    expect(check("MGY428H1", "MGY440H1", "MGY360H1", "MGY420H1", "MGY425H1").earnedCredits).toBe(2);
  });

  it("keeps a total spread over two capped lists, even on separate rows (ASFOC1689T)", () => {
    const rules = "Up to 0.5 credits from CSC301H1, CSC302H1 (if not taken in list 3) Up to 1.0 credits from CSC404H1, CSC413H1";
    const rows = parse("1.0 credits including:", rules).sections[0]!.clauses;
    expect(rows[0]?.req).toMatchObject({ kind: "chooseCredits", credits: 1, limit: { credits: 0.5 } });
    expect(rows[1]?.advisory).toBe(true);
    expect(progress("1.0 credits including: " + rules, "CSC404H1 CSC413H1").status).toBe("met");
    expect(progress("1.0 credits including: " + rules, "CSC301H1 CSC302H1").status).toBe("partial");
  });
});

it("limits only the second numbered list (ASSPE0608)", () => {
  const text = "2.0 credits to be selected from lists 1 and 2 (students can only use at a maximum 1.0 credit from list (2), the practice oriented courses, to fulfill program completion requirements): (1) ACT350H1, ACT371H1, ACT460H1, STA314H1, and (2) ACT372H1, ACT470H1, ACT473H1, ACT475H1.";
  expect(progress(text, "ACT350H1 ACT371H1 ACT372H1 ACT470H1").status).toBe("met");
  expect(progress(text, "ACT372H1 ACT470H1 ACT473H1 ACT475H1").earnedCredits).toBe(1);
});

it("keeps a conditional credit requirement that starts with a maximum (ASMIN1778)", () => {
  const text = "Up to 1.5 credits from the following courses, up to a total of 4.0 credits to complete the minor program. Students who complete ANT203Y1 need to take 1.0 credit, and students who take ANT204H1 or ANT207H1 need to take 1.5 credits, from the following: ANT331H1, ANT334H1, ANT336H1.";
  expect(clause(text)).toMatchObject({ advisory: false, req: { kind: "text" }, credits: null });
});

it("excludes courses taught in English named in the certificate notes (ASCER0623)", () => {
  const rows = parse("2.0 SPA credits at the 200+ level taught in Spanish, including at least 0.5 credit at the 300+ level.",
    "Notes: Courses with lectures taught in English – SPA254H1 or SPA275H1 , for instance – are not included for consideration in the Certificate.").sections[0]!.clauses;
  expect(requirementAccepts(rows[0]!.req!, "SPA254H1")).toBe(false);
  expect(requirementAccepts(rows[0]!.req!, "SPA322H1")).toBe(true);
});

it("recognizes the subject labels in a sequence of requirements (ASMAJ0110)", () => {
  const text = "2.0 credits: BIO220H1 (ecology and evolutionary biology); EEB225H1 / STA220H1 (statistics); EEB255H1 (conservation biology); EEB240H1 (environmental biology).";
  expect(progress(text, "BIO220H1 STA220H1 EEB255H1 EEB240H1").status).toBe("met");
  expect(progress(text, "BIO220H1 STA220H1 EEB255H1").status).not.toBe("met");
});

it("preserves both course codes around titles with punctuation (SCSPE1203)", () => {
  const text = "1.0 Credit of Introductory Biology Courses BIOA01H3 Life on Earth: Unifying Principles BIOA02H3 Life on Earth: Form, Function and Interactions";
  expect(progress(text, "BIOA01H3 BIOA02H3").status).toBe("met");
  expect(progress(text, "BIOA01H3").status).toBe("partial");
});

it("preserves the options separated by course titles in a counted list (SCCEVAN)", () => {
  const text = "Advanced courses (1.5 credits): Choose 3 from: ANTC16H3 Human Innovations ANTC17H3 ** Human Origins: New Discoveries ANTC99H3 Primate Evolution ANTD17H3 Medical Osteology: Public Health Perspectives on Human Skeletal Health ANTD35H3 Bioarchaeology ANTD99H3 Advanced Topics in Primate Evolution";
  expect(progress(text, "ANTC16H3 ANTC17H3 ANTD99H3").status).toBe("met");
  expect(progress(text, "ANTC16H3 ANTC17H3").status).not.toBe("met");
});

it("requires confirmation for the time-limited substitute only (ERSPE1338)", () => {
  const text = "Statistics Requirement (recommended completion prior to 4th year): ANT407H5 / FSC341H5 * STA215H5 will no longer be accepted as an option to satisfy the Statistics requirement past September 2027 .";
  expect(progress(text, "ANT407H5").status).toBe("met");
  expect(progress(text, "STA215H5").status).not.toBe("met");
});

it("requires the research course and any one option, subject to the grade note (SCCER1020)", () => {
  const text = "BIOD98Y3 * and any one of the following : BIOB97H3 * BIOB98H3 BIOB99H3 BIOC99H3 * BIOD99Y3 *";
  expect(progress(text, "BIOD98Y3 BIOB99H3").status).toBe("met");
  expect(progress(text, "BIOD98Y3").status).not.toBe("met");
  expect(progress(text, "BIOB99H3").status).not.toBe("met");
  expect(progress(text + " *Note: students must earn a grade of A- or higher in these courses in order to be eligible for the Certificate.", "BIOD98Y3 BIOB99H3").status).not.toBe("met");
});

it("counts two distinct fields of the three (ERSPE0751)", () => {
  const text = "1.0 credit each (total 2.0 credits) from two of the following three fields: a. Comparative Politics - POL203Y5 or POL218Y5 b. International Relations - POL208Y5 or POL209H5 c. Public Policy and Public Administration - POL316Y5 or POL317Y5";
  expect(progress(text, "POL203Y5 POL208Y5").status).toBe("met");
  expect(progress(text, "POL203Y5 POL218Y5").status).not.toBe("met");
});

it("keeps transfer and CR/NCR restrictions outside the list of options (ASCER1200)", () => {
  const text = "2.0 credits from: SLA117H1 ; SLA118H1 ; SLA257H1 ; SLA277H1 ; SLA337H1 Courses taken in Summer Abroad programs or at UTM or UTSC will need to be pre-approved. No more than 1.0 transfer credit will be eligible for consideration in the Certificate. Courses that have been taken as Credit/No Credit cannot be used to fulfill Certificate requirements.";
  expect(clause(text)).toMatchObject({ credits: 2, req: { kind: "allOf", items: [{ kind: "chooseCredits" }, { kind: "text" }] } });
  expect(progress(text, "SLA117H1 SLA118H1 SLA257H1 SLA277H1").status).not.toBe("met");
});

it("does not offer background courses from a recommendation (SCMAJ0215)", () => {
  const text = "0.5 Credit in Mathematics or Statistics Choose From: PSYA06H3 Introduction to Data Analysis for Scientific Literacy STAB22H3 Statistics I * *Note : We recommend students take STAB22H3 and only consider PSYA06H3 if taking PSYA01H3 or PSYA02H3 in their first year. Second Year";
  expect(progress(text, "STAB22H3").status).toBe("met");
  expect(requirementAccepts(clause(text).req!, "PSYA01H3")).toBe(false);
});

it("keeps the grade but drops timing advice (ASMIN2289, 2021-22)", () => {
  const text = "MAT221H1 (70%)/ MAT223H1/ MAT240H1 recommended in 1st year";
  expect(progress(text, "MAT223H1").status).toBe("met");
  expect(progress(text, "MAT221H1").status).not.toBe("met");
});
