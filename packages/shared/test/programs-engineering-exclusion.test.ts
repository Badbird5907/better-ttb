import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProgram, type ProgramCatalog } from "../src/programs";

const file = new URL("../../../apps/web/public/programs/engineering.json", import.meta.url);
const catalog = JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog;
const mechanical = catalog.programs.find((program) => program.id === "AEMECBASC")!;

function evaluate(courses: string, checks: string[] = []) {
  const completed = Object.fromEntries(courses.split(" ").map((code) => [code, null]));
  return evaluateProgram(mechanical, completed, new Set(checks));
}

describe("AEMECBASC: Students may take only one of MIE422H1 or AER525H1", () => {
  const three = "MIE410H1 MIE402H1 MIE438H1";
  const old = "MIE491Y1 MIE404H1 MIE422H1 " + three;

  it("cannot fill the missing technical elective with Robotics while counting Manufacturing", () => {
    const before = evaluate(old);
    expect(before).toMatchObject({ earnedCredits: 3.5, metClauses: 2 });
    const both = evaluate(old + " AER525H1");
    expect(both).toEqual(before);
    expect(both.clauses["8.8"]).toMatchObject({ status: "partial", earnedCredits: 1 });
    expect(both.clauses["8.9"]!.matchedCourses).toContain("MIE422H1");
    const rule = both.clauses["8.4"]!;
    expect(rule.status).toBe("unknown");
    const checked = evaluate(old + " AER525H1", [rule.overrideKey]);
    expect(checked.clauses["8.4"]!.status).toBe("met");
    expect(checked.earnedCredits).toBe(3.5);
  });

  it("uses another elective when Manufacturing is needed for the old streams", () => {
    const valid = evaluate(old + " MIE369H1");
    expect(valid).toMatchObject({ earnedCredits: 4, metClauses: 3 });
    expect(valid.clauses["8.8"]!.matchedCourses).toEqual(["MIE369H1", "MIE402H1", "MIE438H1"]);
    expect(evaluate("AER525H1 " + old + " MIE369H1")).toEqual(valid);
  });

  it("uses another stream when Robotics is needed for the fourth elective", () => {
    const result = evaluate(old + " AER525H1 MIE442H1");
    expect(result).toMatchObject({ earnedCredits: 4, metClauses: 3 });
    expect(result.clauses["8.8"]!.matchedCourses).toContain("AER525H1");
    expect(result.clauses["8.9"]!.matchedCourses).toEqual(["MIE491Y1", "MIE404H1", "MIE442H1"]);
    expect(result.clauses["8.10"]!.status).toBe("unknown");
  });

  it("keeps Robotics eligible among the new curriculum's five electives", () => {
    const five = evaluate(three + " MIE369H1 AER525H1");
    expect(five).toMatchObject({ earnedCredits: 2.5, metClauses: 3 });
    expect(evaluate(three + " MIE369H1 AER525H1 MIE422H1")).toEqual(five);
  });

  it.each(["MIE422H1", "AER525H1"])("counts %s on its own and leaves the confirmation open", (code) => {
    const result = evaluate(code);
    expect(result.earnedCredits).toBe(0.5);
    expect(result.clauses["8.9"]!.matchedCourses).toEqual([code]);
    expect(result.clauses["8.4"]!.status).toBe("unknown");
  });
});
