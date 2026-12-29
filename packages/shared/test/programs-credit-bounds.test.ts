import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src/programs";

function page(...lines: string[]) {
  const completion = parseCompletionRequirements(lines.map((line) => `<p>${line}</p>`).join(""));
  const program = { id: "ASMIN0000", completion } as DegreeProgram;
  const evaluate = (codes: string, checks: string[] = []) => evaluateProgram(
    program, Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])), new Set(checks),
  );
  return { ...completion, evaluate };
}

describe("program ceilings", () => {
  it("counts only selected courses against the separate project cap (ASSPE1689 in 2019-20)", () => {
    const { evaluate } = page("(2.0 credits)", "2.0 FCEs from the following: Any 300-/400-level CSC course; BCB330Y1/ BCB430Y1",
      "No more than 1.0 FCE from CSC490H1, CSC491H1, CSC494H1, CSC495H1, BCB330Y1/ BCB430Y1 may be used to fulfill program requirements.");
    const core = "CSC301H1 CSC490H1 CSC491H1";
    expect(evaluate(core + " CSC494H1").percent).toBeLessThan(100);
    expect(evaluate(core + " CSC413H1").percent).toBe(100);
    expect(evaluate(core + " CSC494H1 CSC413H1").percent).toBe(100);
    expect(evaluate("BCB330Y1 CSC301H1 CSC490H1").percent).toBeLessThan(100);
    expect(evaluate("BCB330Y1 CSC301H1 CSC413H1").percent).toBe(100);
    expect(evaluate("CSC301H1 CSC413H1 CSC420H1 CSC428H1").percent).toBe(100);
  });

  it("keeps the named cap independent of a distribution confirmation (ASMAJ1689 in 2022-23)", () => {
    const { evaluate } = page("(3.0 credits)", "3.0 credits from the following: Any 200-/300-/400-level CSC course",
      "These 3.0 credits must include: at least one 0.5 credit from a 400-level CSC/BCB course " +
      "at least 1.0 additional credit from 300-/400-level CSC/BCB courses.",
      "No more than 1.0 credit from CSC490H1, CSC491H1, CSC494H1, CSC495H1, CSC494Y1, BCB330Y1/ BCB430Y1 " +
      "may be used to fulfill program requirements.");
    const core = "CSC301H1 CSC309H1 CSC343H1 CSC490H1 CSC491H1";
    expect(evaluate(core + " CSC494H1", ["1.0"]).clauses["0.2"]?.status).toBe("unmet");
    expect(evaluate(core + " CSC413H1", ["1.0"]).percent).toBe(100);
    expect(evaluate(core + " CSC413H1").percent).toBeLessThan(100);
  });

  it("retains the distribution wording when the cap shares its row (ASMAJ1689 in 2019-20)", () => {
    const text = "with at least 0.5 FCE from a 400-level CSC/BCB course, at least 1.0 additional FCE from 300-/400-level CSC/BCB/ECE courses, " +
      "and at least 0.5 additional FCE from a 300-/400-level course. No more than 1.0 FCE from CSC490H1, CSC491H1, CSC494H1, " +
      "CSC495H1, BCB330Y1/ BCB430Y1 may be used to fulfill program requirements.";
    const { sections, evaluate } = page("(3.0 credits)", "3.0 FCEs from the following: Any 200-/300-/400-level CSC course; BCB410H1, BCB420H1", text);
    expect(sections[0]?.clauses[1]).toMatchObject({ text, credits: null, req: { kind: "text" } });
    const core = "CSC301H1 CSC309H1 CSC343H1 CSC490H1 CSC491H1";
    expect(evaluate(core + " CSC494H1", ["0.1"]).percent).toBeLessThan(100);
    expect(evaluate(core + " CSC413H1", ["0.1"]).percent).toBe(100);
  });

  it("reads 'only' in the introductory total (ASMIN0652)", () => {
    const { evaluate } = page("(4.0 credits, of which only 1.0 credit at the 100-level may be used to fulfill program requirements)",
      "Completion Requirements: HIS courses to a total of 4.0 credits, including at least 1.0 credit at the 300- or 400-level.");
    const core = "HIS102Y1 HIS208Y1 HIS301H1 HIS304H1";
    expect(evaluate(core + " HIS103Y1").percent).toBeLessThan(100);
    expect(evaluate(core + " HIS220Y1").percent).toBe(100);
    expect(evaluate(core + " HIS103Y1 HIS220Y1").percent).toBe(100);
  });

  it("checks the limit in a note across all listed subjects (ASMIN2015)", () => {
    const { evaluate } = page("4.0 POL/ JPA/ JPF/ JPI/ JPR/ JPS/ JRA credits. Of these, at least 1.0 credit must be at the 300+ level.",
      "Note: No more than 1.0 credit of 100-level courses may be used to fulfill the program requirements. " +
      "No more than 1.0 credit of courses from outside of the Department of Political Science may be used to fulfill the program requirements.");
    const core = "POL101H1 POL106H1 POL200Y1 POL301H1 POL302H1";
    expect(evaluate(core + " POL107H1 POL109H1").percent).toBeLessThan(100);
    expect(evaluate(core + " POL214H1 POL222H1").percent).toBe(100);
    expect(evaluate(core + " JPI201H1 POL214H1").percent).toBe(100);
  });

  it("reads the cap attached to the total without awarding it twice (ASSPE0652 in 2023-24)", () => {
    const { evaluate } = page("The Specialist program gives students in-depth training in historical research.",
      "A total of 10.0 credits, meeting the following requirements: Only 1.0 credit at the 100-level can be used to fulfill program requirements.",
      "2.0 credits from HIS102Y1, HIS103Y1, HIS208Y1");
    expect(evaluate("", ["0.1"])).toMatchObject({ totalCredits: 10, earnedCredits: 0 });
    expect(evaluate("HIS102Y1 HIS103Y1").clauses["1.0"]?.status).toBe("unmet");
    expect(evaluate("HIS102Y1 HIS208Y1").clauses["1.0"]?.status).toBe("met");
  });
});

describe("electives and substitutions", () => {
  it("fits a full-year group elective beside a half-credit cognate (ASMIN2750)", () => {
    const { evaluate } = page("4.0 credits including at least 1.0 credit at the 300+ level, with a maximum of 1.0 credit at the 100-level. " +
      "Up to 1.0 credit may be chosen from approved courses offered by other departments (see list of Cognate Courses).",
      "1. CRE201H1", "2. At least 1.0 credit from Group A – Forms of Creativity: CRE350Y1, CRE370H1, CRE470H1, CRE479Y1.",
      "3. At least 1.0 credit from Group B – Social Contexts and Interpretation: VIC190Y1, CRE209H1, CRE235H1.",
      "4. Up to 1.0 credit from Cognate Courses: SMC219Y1, SMC229H1, or another creativity-themed course approved by the program coordinator.");
    const core = "CRE201H1 CRE350Y1 VIC190Y1";
    expect(evaluate(core + " CRE479Y1 SMC229H1").percent).toBe(100);
    expect(evaluate(core + " CRE370H1 CRE470H1 SMC229H1").percent).toBe(100);
    expect(evaluate(core + " CRE370H1 SMC219Y1").percent).toBe(100);
    expect(evaluate(core + " SMC219Y1 SMC229H1").earnedCredits).toBe(3.5);
    expect(evaluate(core + " CRE479Y1 SMC230H1").earnedCredits).toBe(3.5);
    expect(evaluate(core, ["0.4", "1.1"]).percent).toBeLessThan(100);
    expect(evaluate(core + " CRE370H1", ["0.4", "1.1"]).percent).toBe(100);
  });

  it("admits only the named English equivalent under the existing limits (ASMIN1645)", () => {
    const rules = ["4.0 ENG credits, including 1.0 credit from 300+level ENG courses.",
      "Only 1.0 credit from 100-level ENG courses may be counted. We do not accept ENG100H1, ENG102H1, or any CR/NCR courses toward our programs."];
    const { evaluate } = page(...rules, "Notes: For the purpose of program completion, JWE206H1 counts as an English course.");
    const core = "ENG140Y1 ENG202H1 ENG203H1 ENG250H1 ENG330H1 ENG331H1";
    expect(evaluate(core + " JWE206H1").percent).toBe(100);
    expect(evaluate(core + " ENG252H1").percent).toBe(100);
    expect(evaluate(core + " JWE207H1").earnedCredits).toBe(3.5);
    expect(evaluate(core.replace("ENG331H1", "ENG252H1") + " JWE206H1").earnedCredits).toBe(3.5);
    expect(evaluate(core.replace("ENG250H1", "ENG100H1") + " JWE206H1").earnedCredits).toBe(3.5);
    expect(evaluate(core.replace("ENG250H1", "ENG150Y1") + " JWE206H1").earnedCredits).toBe(3.5);
    expect(page(...rules).evaluate(core + " JWE206H1").earnedCredits).toBe(3.5);
    const conditional = "Notes: For the purpose of program completion, JWE206H1 counts as an English course with approval.";
    expect(page(...rules, conditional).evaluate(core + " JWE206H1").earnedCredits).toBe(3.5);
  });
});

describe("archived paragraphs", () => {
  it("keeps a contact's trailing total off the credit ledger (ASMAJ0623 in 2023-24)", () => {
    const contact = "spanport.undergraduate@utoronto.ca (7 credits)";
    const { evaluate, sections } = page("Consult the Associate Chair, Undergraduate Studies, Department of Spanish and Portuguese.",
      contact, "First Year: SPA100Y1/ SPA120Y1/ SPA220Y1");
    expect(sections[0]?.clauses[1]).toMatchObject({ text: contact, advisory: true, credits: null });
    expect(evaluate("", ["0.1"])).toMatchObject({ earnedCredits: 0, totalCredits: 7 });
    expect(evaluate("SPA100Y1").clauses["1.0"]?.earnedCredits).toBe(1);
  });

  it("links both numbered amounts to their following options (ASMIN0532 in 2025-26)", () => {
    const { evaluate, sections } = page("(4.0 credits, no more than 1.0 credit at the 100-level, and at least 1.0 credit at 300+ level)",
      "1. 2.5 credits from:", "VIC114H1, VIC141H1, VIC142H1, VIC196H1, REN241H1, REN242H1, REN244H1, REN349H1/ REN349Y1",
      "2. 1.5 credits in Literature, History, or Art from:", "Literature: ENG303H1, ENG330H1, ENG331H1, ITA198H1",
      "History: HIS243H1, HIS309H1, HIS368H1, HIS403H1, HIS438H1, HIS443H1 Art: FAH230H1, FAH330H1, FAH331H1, FAH335H1");
    const core = "VIC114H1 VIC141H1 REN242H1 REN244H1 REN241H1";
    expect(sections[0]?.clauses.map((row) => row.credits)).toEqual([2.5, null, 1.5, null, null]);
    expect(evaluate(core + " ENG303H1 ENG330H1 ENG331H1").percent).toBe(100);
    expect(evaluate(core + " ENG303H1 HIS309H1 FAH330H1").percent).toBe(100);
    expect(evaluate(core + " ENG303H1 ENG330H1 ITA198H1").percent).toBeLessThan(100);
    expect(evaluate(core + " ENG303H1 ENG330H1 ENG332H1").earnedCredits).toBe(3.5);
    expect(evaluate("", ["0.0", "0.2"]).earnedCredits).toBe(4);
  });

  it("weights a separate FCE list and keeps conditional options manual (ASMIN0532 in 2020-21)", () => {
    const list = page("1. 2.0 FCE from:", "VIC114H1, VIC141H1, VIC142H1, VIC240Y1, VIC241H1, VIC242H1, VIC341H1, VIC342H1");
    expect(list.evaluate("VIC114H1 VIC141H1 VIC240Y1").earnedCredits).toBe(2);
    expect(list.evaluate("VIC114H1 VIC241H1 VIC242H1").earnedCredits).toBe(1.5);
    const { evaluate } = page("1. 2.0 FCE from:", "VIC240Y1, VIC241Y1 with permission.");
    expect(evaluate("VIC240Y1 VIC241Y1").clauses["0.0"]?.status).toBe("unknown");
    expect(evaluate("", ["0.0"]).earnedCredits).toBe(2);
  });

  it.each([
    ["2020-21", "We recommend that students take MAT137Y1 or MAT157Y1.", "3.5 credits"],
    ["2018-19", "Consult the Undergraduate Office for advice about choosing among CSC108H1 and CSC148H1.", "3.5 FCEs"],
  ])("reads the compulsory suffix without taking the advice (ASSPE1689 in %s)", (_, advice, amount) => {
    const text = advice + " Second year (" + amount + "): CSC207H1, CSC209H1, CSC236H1/ CSC240H1, CSC258H1, " +
      "CSC263H1/ CSC265H1; MAT223H1/ MAT240H1/ MAT221H1; STA247H1/ STA255H1/ STA257H1";
    const { evaluate, sections } = page(text);
    const core = "CSC207H1 CSC209H1 CSC236H1 CSC258H1 CSC263H1 MAT223H1";
    expect(sections[0]?.clauses[0]).toMatchObject({ text, credits: 3.5 });
    expect(evaluate(core + " STA247H1")).toMatchObject({ earnedCredits: 3.5, metClauses: 1 });
    expect(evaluate(core + " MAT137Y1 CSC108H1")).toMatchObject({ earnedCredits: 3, metClauses: 0 });
    expect(evaluate("CSC207H1 CSC209H1 CSC240H1 CSC258H1 CSC265H1 MAT221H1 STA257H1").metClauses).toBe(1);
  });
});
