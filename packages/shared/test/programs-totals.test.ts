import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src/programs";

function page(...lines: string[]) {
  const completion = parseCompletionRequirements(lines.map((line) => `<p>${line}</p>`).join(""));
  const program = { id: "ASMAJ0000", completion } as DegreeProgram;
  const evaluate = (codes: string, checks: string[] = []) => evaluateProgram(
    program, Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])), new Set(checks),
  );
  return { ...completion, evaluate };
}

describe("amounts qualified by the surrounding words", () => {
  it("counts a further credit in any of the listed subjects (ASMAJ0506)", () => {
    const { evaluate } = page("A further 1.0 LIN/JAL/JFL/JLP/JLS credit at the 300+ level");
    expect(evaluate("LIN301H1 JLP315H1")).toMatchObject({ metClauses: 1, earnedCredits: 1 });
    expect(evaluate("LIN101H1 JLP315H1").metClauses).toBe(0);
  });

  it("keeps a long department name and its amount checkable (ASMIN0151)", () => {
    const { evaluate } = page("1.0 Department for the Study of Religion credit at the 300+ level",
      "1.5 additional Department for the Study of Religion credits");
    expect(evaluate("HIS301H1")).toMatchObject({ metClauses: 0, totalClauses: 2 });
    expect(evaluate("", ["0.0", "0.1"]).earnedCredits).toBe(2.5);
  });

  it("allows any combination of math and physics, but keeps the chemistry pair (ASSPE2082, ASSPE2340)", () => {
    const { evaluate } = page("BIO120H1, BIO130H1, (CHM135H1, CHM136H1)/ CHM151Y1, and 1.0 credit from any combination of " +
      "(MAT130H1/ MAT135H1, MAT136H1)/ (MAT148H1, MAT149H1/ MAT137Y1), PHY131H1/ PHY151H1, PHY132H1/ PHY152H1 (see NOTE 1)");
    const core = "BIO120H1 BIO130H1 CHM135H1 MAT135H1";
    expect(evaluate(core + " CHM136H1 PHY131H1")).toMatchObject({ metClauses: 1, earnedCredits: 3 });
    expect(evaluate(core.replace("MAT135H1", "MAT137Y1") + " CHM136H1").metClauses).toBe(1);
    expect(evaluate(core + " PHY131H1").metClauses).toBe(0);
    expect(evaluate(core + " CHM136H1").metClauses).toBe(0);
  });

  it("applies a closing level minimum to the stream choices (ASMAJ1446B)", () => {
    const { evaluate } = page("BIO220H1 and 1.5 credits from Cognition and the Brain stream courses: " +
      "COG341H1 / PSY210H1 / PSY260H1 / PSY312H1 1.0 credit must be at the 300-level");
    expect(evaluate("BIO220H1 COG341H1 PSY312H1 PSY210H1").metClauses).toBe(1);
    expect(evaluate("BIO220H1 COG341H1 PSY260H1 PSY210H1").metClauses).toBe(0);
  });

  it("shares the required choice with its note (ASSPE2573)", () => {
    const { evaluate } = page("PCL382H1 at least one 0.5 credit from PCL367H1 or PCL368H1 (see NOTE 2)",
      "Notes:", "<ol><li>At least 0.5 credit from PCL367H1 or PCL368H1 is required for the program, " +
      "however if desired the alternative course can be taken as a program elective.</li></ol>");
    expect(evaluate("PCL382H1 PCL367H1")).toMatchObject({ metClauses: 2, earnedCredits: 1 });
    expect(evaluate("PCL382H1").metClauses).toBe(0);
  });

  it("limits supervised study without demanding it (SCMAJ1160)", () => {
    const { evaluate } = page("Additional credits in Psychology at the B-level or higher (2.5 credits) " +
      "Of the 2.5 credits, at least 1.0 credit must be at the C-level. Supervised study " +
      "[PSYB90H3 or PSYC90H3 or PSYC93H3] or thesis [PSYD98Y3] courses may be used to fulfill a maximum of 0.5 credit.");
    const core = "PSYB10H3 PSYB20H3 PSYC10H3";
    expect(evaluate(core + " PSYC20H3 PSYB30H3")).toMatchObject({ metClauses: 1, earnedCredits: 2.5 });
    expect(evaluate(core + " PSYC90H3 PSYC93H3").metClauses).toBe(0);
    expect(evaluate(core + " PSYB30H3 PSYB40H3").metClauses).toBe(0);
  });
});

describe("level minimums over the courses already counted", () => {
  it.each([
    ["ASMAJ1689", "(8.0 credits, including at least one 0.5 credit at the 400-level)"],
    ["ASMAJ1689 in 2019-20", "(8.0 full course equivalents [FCEs], including at least 0.5 FCE at the 400-level)"],
    ["ASMAJ2524 in 2024-25", "(7 full courses or their equivalent, including at least one half-course equivalent at the 400 level)"],
  ])("appends the dropped or advisory total's minimum last (%s)", (_, total) => {
    const { sections, evaluate } = page(total, "First Year: CSC108H1", "Higher Years: 0.5 credit from CSC301H1, CSC413H1");
    const last = sections.length - 1;
    expect(sections[last - 1]?.label).toBe("Higher Years");
    expect(sections[last]?.clauses).toMatchObject([{ credits: null, req: { kind: "coverage", levels: [400], credits: 0.5 } }]);
    expect(evaluate("CSC108H1 CSC301H1 HIS401H1").clauses[`${last}.0`]?.status).toBe("unmet");
    expect(evaluate("CSC108H1 CSC413H1")).toMatchObject({ metClauses: 3, earnedCredits: 1 });
  });

  it("does not show completion with four lower-year credits (ASMIN0482)", () => {
    const { evaluate } = page("(4.0 credits, including 1.0 credit at the 300+ level)",
      "BIO120H1, BIO130H1, PSL201Y1", "2.0 credits from: BIO251H1, BIO270H1, BIO271H1, PSL280H1, CSB325H1, CSB343H1");
    const core = "BIO120H1 BIO130H1 PSL201Y1 BIO251H1 BIO270H1";
    const short = evaluate(core + " BIO271H1 PSL280H1");
    expect(short).toMatchObject({ metClauses: 2, totalClauses: 3, earnedCredits: 4 });
    expect(short.percent).toBeLessThan(100);
    expect(evaluate(core + " CSB325H1 CSB343H1")).toMatchObject({ metClauses: 3, percent: 100, earnedCredits: 4 });
  });

  it("reads full-course amounts before old series and FCE units (ASMIN0482 in 2019-20)", () => {
    const { evaluate } = page("(4 full courses or their equivalent; one 300+ level FCE must be included in the program)",
      "1 FCE from: BIO251H1, BIO270H1, CSB325H1, CSB343H1");
    expect(evaluate("BIO251H1 CSB325H1").metClauses).toBe(1);
    expect(evaluate("CSB325H1 CSB343H1").metClauses).toBe(2);
  });

  it("checks both parts of a subject-qualified minimum (ASMAJ0571)", () => {
    const { evaluate } = page("(7.0 credits, including 3.0 credits at the 300+ level including at least 0.5 WGS credits at the 400 level)",
      "WGS300Y1, WGS301Y1, WGS302H1, WGS401H1/HIS401H1");
    expect(evaluate("WGS300Y1 WGS301Y1 WGS302H1 HIS401H1").metClauses).toBe(1);
    expect(evaluate("WGS300Y1 WGS301Y1 WGS302H1 WGS401H1").metClauses).toBe(2);
  });

  it("ignores the cap when finding the minimum (ASMIN0532)", () => {
    const { sections } = page("(4.0 credits, no more than 1.0 credit at the 100-level, and at least 1.0 credit at 300+ level)",
      "1.0 credit from BIO301H1, BIO302H1");
    expect(sections.at(-1)?.clauses[0]?.req).toMatchObject({ kind: "coverage", minLevel: 300, credits: 1 });
  });

  it("does not repeat a counted minimum or change its key (ASMAJ0115)", () => {
    const { evaluate, sections } = page("(7.0 credits, including at least 2.0 credits at the 300+ level)",
      "INS300Y1, INS303H1, INS460H1/INS304H1",
      "Of the courses chosen, at least 2.0 credits must be at the 300+ level, of which a 0.5 credit must be at the 400-level.");
    expect(sections).toHaveLength(1);
    expect(evaluate("INS300Y1 INS303H1 INS304H1").clauses["0.1"]?.status).toBe("partial");
    expect(evaluate("INS300Y1 INS303H1 INS460H1")).toMatchObject({ metClauses: 2, earnedCredits: 2 });
  });

  it("checks a note without converting adjacent advice into a rule (ASFOC1667A)", () => {
    const { evaluate } = page("GGR205H1/GGR305H1, GGR306H1", "Note: At least 1.0 credit must be 300/400-level courses.",
      "Note: One 0.5 credit course at the 300- or 400-level not listed above may count.");
    expect(evaluate("GGR205H1 GGR306H1")).toMatchObject({ totalClauses: 2, metClauses: 1 });
    expect(evaluate("GGR305H1 GGR306H1")).toMatchObject({ totalClauses: 2, metClauses: 2 });
  });

  it("restricts a numbered cross-reference to just the named rules (ASSPE0115)", () => {
    const { evaluate } = page("1. INS460H1", "5. INS300Y1, INS310Y1", "6. INS402H1/INS205H1",
      "For numbers 5 and 6 above, 2.0 credits must be at the 300-level and a 0.5 credit must be at the 400-level.");
    expect(evaluate("INS460H1 INS300Y1 INS310Y1 INS205H1").metClauses).toBe(3);
    expect(evaluate("INS460H1 INS300Y1 INS310Y1 INS402H1").metClauses).toBe(4);
  });

  it("keeps a fourth-year minimum off the preceding list (ASSPE0482)", () => {
    const { evaluate } = page("1 credit from the following list: JPM300H1, PCL302H1, BME498Y1 Fourth Year: (at least 2.0 credits at 400-level)",
      "1. PSL498Y1/PSL497H1", "2. PSL404H1, PSL420H1");
    expect(evaluate("BME498Y1 PSL497H1 PSL404H1 PSL420H1")).toMatchObject({ totalClauses: 4, metClauses: 3 });
    expect(evaluate("JPM300H1 PCL302H1 PSL498Y1 PSL404H1 PSL420H1").metClauses).toBe(4);
  });

  it.each([
    ["ERSPE1384", "14.5 credits are required, of which at least 1.0 must be at the 400 level.", 14.5],
    ["ERMAJ1034", "8.0 credits are required including at least 4.0 at the 300/400 level.", 8],
    ["ASMAJ1231", "7.0 credits, of which at least 2.0 credits must be at the 300+ level", 7],
  ])("reads the total without taking courses from the list (%s)", (_, total, credits) => {
    const { evaluate } = page(total, "1.0 credit from ECO433H5, ECO435H5, ECO302H5");
    expect(evaluate("ECO433H5 ECO435H5")).toMatchObject({
      totalCredits: credits, earnedCredits: 1, clauses: { "0.1": { status: "met", earnedCredits: 1 } },
    });
    expect(evaluate("ECO433H5 ECO302H5").metClauses).toBe(1);
  });

  it.each([
    ["SCCER1050", "Students must complete a minimum of 2.0 credits as follows:", 2],
    ["SCCER1020", "Certificate Requirements Students must complete a minimum of 1.5 credits as follows:", 1.5],
  ])("treats the certificate total as a heading (%s)", (_, total, credits) => {
    const { evaluate } = page(total, "1. ESTB03H3/VPHB69H3");
    expect(evaluate("ESTB03H3", ["0.0"])).toMatchObject({ totalCredits: credits, totalClauses: 1, earnedCredits: 0.5 });
  });
});

describe("credit labels and subtotals", () => {
  it.each([
    ["ERSPE2431", "Core courses (2.5 credits): MGT260H5 and MGT262H5 and MGT270H5 and MGT300H5 and MGT492H5",
      "MGT260H5 MGT262H5 MGT270H5 MGT300H5 MGT492H5", 2.5],
    ["ASSPE2276", "HMU111H1, HMU126H1, TMU115H1, TMU140Y1 (2.5 credits)", "HMU111H1 HMU126H1 TMU115H1 TMU140Y1", 2.5],
    ["ASMIN1552", "ENV221H1, ENV222H1/GGR223H1 (1.0 credit)", "ENV221H1 GGR223H1", 1],
    ["ASSPE1478", "Third Year (Core Courses, 1.5 credits): ECO325H1, ECO326H1, ECO375H1", "ECO325H1 ECO326H1 ECO375H1", 1.5],
    ["SCMAJ1666H", "Applications (2.5 credits): 2.5 credits at the C- and/or D-level in GGR courses",
      "GGRC21H3 GGRC22H3 GGRC23H3 GGRC24H3 GGRC25H3", 2.5],
    ["SCMAJ1688", "CSC electives (1.0 credit) 1.0 credits in any C- or D-level CSC courses.", "CSCC11H3 CSCD12H3", 1],
    ["SCMIN2015", "Introduction to Political Science (0.5 credits from): POLA01H3 Critical Issues in Politics I " +
      "POLA02H3 Critical Issues in Politics II", "POLA01H3", 0.5],
    ["ERMAJ2431", "Electives (0.5 credits): Any 300/400-level MGT/MGM courses. Cannot include any courses already used above.",
      "MGT300H5", 0.5],
  ] as const)("counts a list and its label only once (%s)", (_, text, codes, amount) => {
    const { evaluate, sections } = page(text);
    expect(sections[0]?.clauses[0]?.credits).toBe(amount);
    expect(evaluate(codes)).toMatchObject({ metClauses: 1, earnedCredits: amount });
    expect(evaluate([...codes.split(" ").slice(1), "HIS400H1"].join(" ")).metClauses).toBe(0);
  });

  it.each([
    ["ERSPE2034", "Management (8.0 credits):"],
    ["SCSPE0455", "Core (8.5 credits)"],
    ["SCMAJ2086G", "First Year 2.0 credits"],
  ])("keeps a heading in place without giving it credit (%s)", (_, heading) => {
    const { evaluate, sections } = page(heading, "1. MGT201H5 and MGT220H5");
    expect(sections[0]?.clauses[0]).toMatchObject({ text: heading, advisory: true, credits: null });
    expect(evaluate("MGT201H5 MGT220H5", ["0.0"])).toMatchObject({
      totalClauses: 1, earnedCredits: 1, clauses: { "0.1": { status: "met" } },
    });
    expect(page(heading).evaluate("").totalClauses).toBe(1);
  });

  it("recognizes a repeated total even after a parenthesized total (ASMAJ0338)", () => {
    const { evaluate } = page("(7.0 credits)", "Students complete 7.0 credits, including:", "1. PRT258H1");
    expect(evaluate("PRT258H1", ["0.0"])).toMatchObject({ totalClauses: 1, earnedCredits: 0.5, totalCredits: 7 });
  });
});

describe("the subject of a distribution requirement", () => {
  it("uses the subject in the distribution heading (ASMAJ0908)", () => {
    const { evaluate } = page("At least 6.0 FAH credits fulfilling the following distribution requirements:",
      "3.0 credits at the 300+ level, including at least one 0.5 credit at the 400-level.");
    const lower = "FAH303H1 FAH330H1 FAH340H1 FAH363H1 FAH370H1";
    expect(evaluate(lower + " FAH401H1").metClauses).toBe(1);
    expect(evaluate(lower + " HIS401H1").metClauses).toBe(0);
    expect(evaluate(lower + " FAH309H1").metClauses).toBe(0);
  });

  it("uses the preceding subject for a spelled-out additional amount (ASMAJ1013)", () => {
    const { evaluate } = page("SOC100H1 and SOC150H1", "0.5 SOC credit at the 400-level",
      "An additional 2.0 credits in Sociology at the 200 or 300-level (0.5 of which must be taken at the 300-level, " +
      "i.e., 1.5 credits at the 200 or 300-level and 0.5 at the 300-level).");
    const core = "SOC100H1 SOC150H1 SOC410H1 SOC205H1 SOC207H1 SOC212H1";
    expect(evaluate(core + " SOC305H1").metClauses).toBe(3);
    expect(evaluate(core + " HIS305H1").metClauses).toBe(2);
    expect(evaluate(core + " SOC240H1").metClauses).toBe(2);
  });

  it("checks the two conditions against the subject total only (ASMAJ0667)", () => {
    const { evaluate } = page("(7.0 credits)",
      "First Year (recommended): 0.5 credit from any HPS 100-level courses; up to 1.0 credit at the 100 level will count towards the major.",
      "Higher Years (required): Additional HPS courses, to a total of 7.0 credits and meeting the following two conditions:",
      "1. At least 1.0 credit at the 200+ level.", "2. At least 2.0 credits at the 300+ level, 0.5 of which must be at the 400-level.",
      "JHE353H1, JHE355H1, or PHL357H1 may also be used in meeting the above two conditions.");
    const core = "HPS100H1 HPS110H1 HPS200H1 HPS201H1 HPS202H1 HPS203H1 HPS208H1 HPS212H1 HPS222H1 HPS300H1 HPS301H1 HPS318H1 HPS324H1";
    expect(evaluate(core + " HPS413H1")).toMatchObject({ metClauses: 3, totalClauses: 3, earnedCredits: 7 });
    expect(evaluate(core + " HIS413H1").metClauses).toBe(1);
    expect(evaluate(core.replace("HPS324H1", "PHL357H1") + " HPS413H1").metClauses).toBe(3);
    expect(evaluate(core.replace("HPS222H1", "HPS111H1") + " HPS413H1").percent).toBeLessThan(100);
  });
});

describe("the scope of printed minimums", () => {
  it("retains a subject inside an archived level phrase (ASMAJ1240 in 2020-21)", () => {
    const { evaluate } = page("(6 full courses or their equivalent including at least 2.5 FCEs at the SDS 300+ level, " +
      "1.0 of which must be at the 400-level)", "SDS354H1, SDS355H1, SDS381H1, SDS455H1, SDS458H1/HIS401H1");
    const core = "SDS354H1 SDS355H1 SDS381H1 SDS455H1";
    expect(evaluate(core + " SDS458H1").metClauses).toBe(2);
    expect(evaluate(core + " HIS401H1").metClauses).toBe(1);
  });

  it("uses the choice referred to by 'these credits' (ASMAJ1689)", () => {
    const { evaluate } = page("CSC401H1", "3.0 credits from CSC301H1, CSC302H1, CSC303H1, CSC304H1, CSC305H1, CSC413H1, STA401H1",
      "These 3.0 credits must include: at least 2.0 credits from Groups A and/or B at the 300- /400-level, " +
      "including at least 0.5 credit from a 400-level CSC course");
    const core = "CSC401H1 CSC301H1 CSC302H1 CSC303H1 CSC304H1 CSC305H1";
    expect(evaluate(core + " STA401H1").metClauses).toBe(2);
    expect(evaluate(core + " CSC413H1")).toMatchObject({ metClauses: 3, earnedCredits: 3.5 });
  });

  it("keeps a sole subject total as the rule (ERMIN0231)", () => {
    const { evaluate } = page("4.0 credits in PHL are required, including at least 1.0 credits at the 300/400 level.");
    const lower = "PHL100Y5 PHL200Y5 PHL210Y5";
    expect(evaluate(lower + " PHL300Y5")).toMatchObject({ totalCredits: 4, metClauses: 1, earnedCredits: 4 });
    expect(evaluate(lower + " PHL220Y5 HIS300Y5").metClauses).toBe(0);
  });

  it("checks the amount against the menu that follows (ASMIN1682)", () => {
    const { evaluate } = page("4.0 credits chosen from those listed below, including at least 1.0 credit at the 300+ level",
      "CLT110H1 / CLT141Y1 / CLT242Y1 / CLT243H1 / CLT244H1 / CLT331H1 / CLT332H1");
    const core = "CLT110H1 CLT141Y1 CLT242Y1 CLT243H1";
    expect(evaluate(core + " CLT331H1 CLT332H1")).toMatchObject({ totalClauses: 1, metClauses: 1, earnedCredits: 4 });
    expect(evaluate(core + " CLT244H1 CLT331H1").metClauses).toBe(0);
  });
});

describe("older credit units", () => {
  it.each([
    ["ASMIN1124 in 2022-23", "(4 full courses or their equivalent, including at least one at the 300+ level)"],
    ["ASMIN1011 in 2019-20", "(4 full courses or their equivalent, including at least one 300/400 full-course equivalent)"],
  ])("takes the unit from the full-course total (%s)", (_, text) => {
    const { evaluate } = page(text, "POL207Y1/POL324Y1");
    expect(evaluate("POL207Y1")).toMatchObject({ metClauses: 1, totalClauses: 2 });
    expect(evaluate("POL324Y1")).toMatchObject({ metClauses: 2, earnedCredits: 1 });
  });

  it("keeps the subject between the amount and FCE (ASMAJ0506 in 2020-21)", () => {
    const { evaluate } = page("4. A further 1.0 LIN/JAL/JFL/JLP/JLS FCE at the 300+ level");
    expect(evaluate("LIN301H1 JLP315H1")).toMatchObject({ metClauses: 1, earnedCredits: 1 });
    expect(evaluate("LIN301H1 HIS315H1").metClauses).toBe(0);
  });

  it("leaves open-ended categories checkable (ASMIN1058 in 2020-21)", () => {
    const { evaluate } = page("2. 3.0 Society-Culture FCEs, one of which must be 300/400-level; and");
    expect(evaluate("HIS301Y1 HIS302Y1 HIS303Y1").metClauses).toBe(0);
    expect(evaluate("", ["0.0"]).earnedCredits).toBe(3);
  });

  it("limits a group minimum to codes printed in the lists (ASMIN1707)", () => {
    const { evaluate } = page("AFR450Y1", "1.0 credit from Group A or B",
      "Group A (Core African Studies Courses & by Africanist Faculty): AFR150Y1, AFR350Y1",
      "Group B (Courses with African Studies Content): ANT204H1, ANT205H1",
      "Notes: At least 1.0 credit must be a 300/400-level course from Groups A and/or B");
    expect(evaluate("AFR450Y1 AFR150Y1")).toMatchObject({ metClauses: 2, totalClauses: 3 });
    expect(evaluate("AFR450Y1 AFR350Y1").metClauses).toBe(3);
  });
});

describe("totals that also carry requirements", () => {
  it("keeps the sole credit target when the remaining rows are menus (AS CHRM)", () => {
    const { evaluate } = page("Students must complete 5.0 FCEs, of which no more than 1.0 credit may be taken from Group B.",
      "Most students will complete the 5.0 credits from Group A.",
      "Group A IRE240H1 / IRE242H1 / IRE244H1 / IRE260H1", "Group B ECO101H1 / IRW230H1");
    expect(evaluate("", ["0.0"])).toMatchObject({ totalCredits: 5, earnedCredits: 5 });
    expect(evaluate("HIS200Y1 HIS201Y1 HIS202Y1 HIS203Y1 HIS204Y1").metClauses).toBe(0);
  });

  it("reserves the mandatory course within the amount reviewed by hand (ASMIN1405)", () => {
    const { evaluate } = page("Requirements:", "1. The Minor Program requires 4.0 credits, of which 3.0 credits must be GER courses.",
      "2. GER150H1 is required.", "3. A maximum of 1.0 credit in cognate courses is allowed.");
    expect(evaluate("", ["0.1"]).earnedCredits).toBe(3.5);
    expect(evaluate("GER150H1", ["0.1"])).toMatchObject({ totalCredits: 4, earnedCredits: 4 });
    expect(evaluate("GER150H1").metClauses).toBe(1);
  });
});
