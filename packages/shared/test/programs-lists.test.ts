import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements } from "../src";
import type { ClauseProgress, DegreeProgram, ProgramClause } from "../src";

// Wording is shortened from the official calendars; each test names a program that uses it.

const rule = (text: string) => parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);

/** The clause the calendar sentence becomes when it is one rule of a program. */
function clauseOf(text: string): ProgramClause {
  const clauses = rule(text).sections.flatMap((section) => section.clauses);
  expect(clauses).toHaveLength(1);
  return clauses[0]!;
}

function progressIn(completion: DegreeProgram["completion"], codes: string): Record<string, ClauseProgress> {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses;
}

/** What a student with these courses (separated by spaces) sees for the rule. */
const statusOf = (text: string, codes: string) => progressIn(rule(text), codes)["0.0"]!.status;

describe("two half courses beside the year course that covers both", () => {
  const calculus = "( MAT130H1 / MAT135H1 , MAT136H1 )/ ( MAT148H1 , MAT149H1 / MAT137Y1 )/ ( MAT158H1 , MAT159H1 / MAT157Y1 )";

  it("are replaced by the year course alone (ASMAJ2543, ASMAJ1376, ASSPE1002)", () => {
    for (const codes of ["MAT137Y1", "MAT157Y1", "MAT148H1 MAT149H1", "MAT158H1 MAT159H1", "MAT135H1 MAT136H1"]) {
      expect(statusOf(calculus, codes)).toBe("met");
    }
    expect(clauseOf(calculus).credits).toBe(1);
  });

  it("are both needed without it", () => {
    for (const codes of ["MAT148H1", "MAT159H1", "MAT149H1 MAT159H1"]) {
      expect(statusOf(calculus, codes)).not.toBe("met");
    }
  });

  it.each([
    ["ASSPE1758", "Computer Programming: CSC108H1 , CSC148H1 / CSC110Y1", "CSC110Y1", "CSC108H1"],
    ["ASMAJ2660", "1.0 credit from ECO101H1 , ECO102H1 / ECO105Y1", "ECO105Y1", "ECO102H1"],
    ["ASMAJ1536 in 2019-20", "ECO101H1 and ECO102H1 or ECO105Y1", "ECO105Y1", "ECO102H1"],
    ["ASSPE0463 in 2020-21", "SMC103Y1/ SMC188Y1/ SMC188H1 and SMC189H1", "SMC103Y1", "SMC188H1"],
  ])("are read the same without brackets in %s", (_program, text, year, half) => {
    expect(statusOf(text, year)).toBe("met");
    expect(statusOf(text, half)).not.toBe("met");
  });

  it("does not free a course listed beside another one's half and year versions", () => {
    // ASMAJ1023: only the second course has a year version.
    expect(statusOf("LCT403H1 , LCT494H1 / LCT494Y1", "LCT494Y1")).toBe("partial");
  });
});
