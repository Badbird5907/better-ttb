import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateProgram,
  parseCompletionRequirements,
  type DegreeProgram,
  type ProgramCatalog,
} from "../src/programs";

function catalog(path: string): DegreeProgram[] {
  const file = new URL(`../../../apps/web/public/${path}.json`, import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog).programs;
}

const arts = catalog("programs");
const engineering = catalog("programs/engineering");

function program(id: string): DegreeProgram {
  const source = [...arts, ...engineering].find((entry) => entry.id === id)!;
  return id.startsWith("AE") ? source : {
    ...source,
    completion: parseCompletionRequirements(source.completion!.rawHtml),
  };
}

function run(subject: DegreeProgram, list: string, checks: string[] = []) {
  const completed = Object.fromEntries(list.split(" ").filter(Boolean).map((code) => [code, null]));
  return evaluateProgram(subject, completed, new Set(checks), { includeAssignments: true });
}

describe("confirming alternatives", () => {
  it.each(["GGR372H1", "GGR493Y1"])("keeps the Applications courses reserved in ASMIN0305 with %s", (extra) => {
    const subject = program("ASMIN0305");
    const courses = `GGR270H1 GGR272H1 GGR273H1 GGR373H1 GGR315H1 ${extra}`;
    const checked = run(subject, courses, ["0.2"]);
    expect(checked).toMatchObject({ metClauses: 3, earnedCredits: 3 });
    expect(checked.clauses["0.2"]!.matchedCourses).toContain("GGR315H1");
    expect(run(subject, courses + " GGR101H1 GGR107H1", ["0.2"]).percent).toBe(100);
  });

  it("keeps a checked CS/HSS or Technical Elective in its slot in AEESCBASEZ", () => {
    const subject = program("AEESCBASEZ");
    const before = run(subject, "APS360H1");
    const slot = Object.values(before.clauses).find((row) => row.matchedCourses.includes("APS360H1"))!;
    expect(run(subject, "APS360H1", [slot.overrideKey])).toMatchObject({ metClauses: 1, earnedCredits: 0.5 });
  });
});

describe("Portuguese major credit", () => {
  it("retains verified LAS credit when the PRT pair is completed (ASMAJ0338)", () => {
    const subject = {
      id: "ASMAJ0338",
      completion: parseCompletionRequirements(
        "<ol><li>6.5 credits from PRT courses, LAS200H1, LAS302H1.</li>" +
        "<li>(PRT101H1 and PRT102H1) or PRT100Y1</li></ol>",
      ),
    } as DegreeProgram;
    const courses = "LAS200H1 LAS302H1 PRT101H1";
    expect(run(subject, courses).earnedCredits).toBe(1.5);
    const after = run(subject, courses + " PRT102H1");
    expect(after.earnedCredits).toBe(2);
    expect(after.clauses["0.0"]!.matchedCourses).toEqual(expect.arrayContaining(["LAS200H1", "LAS302H1"]));
  });

  it("leaves unverified cognates open on the real ASMAJ0338 row", () => {
    const subject = program("ASMAJ0338");
    const row = run(subject, "LAS200H1 LAS302H1 PRT101H1 PRT102H1").clauses["0.2"]!;
    expect(row.status).not.toBe("met");
    if (subject.completion!.sections[0]!.clauses[2]!.req?.kind === "text") {
      expect(row).toMatchObject({ status: "unknown", earnedCredits: 0 });
    }
  });
});
