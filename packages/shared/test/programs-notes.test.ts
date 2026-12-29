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
