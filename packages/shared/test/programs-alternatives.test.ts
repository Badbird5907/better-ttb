import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram, type ProgramCatalog } from "../src/programs";

const file = new URL("../../../apps/web/public/programs.json", import.meta.url);
const catalog = JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog;

// Reparse the official wording, including the numbered rules and notes
// that the alternatives refer to. Keep the saved row keys in the assertions.
function program(id: string): DegreeProgram {
  const source = catalog.programs.find((p) => p.id === id)!;
  return { ...source, completion: parseCompletionRequirements(source.completion!.rawHtml) };
}

function run(subject: DegreeProgram, courses: string, checks: string[] = []) {
  const completed = Object.fromEntries(courses.split(" ").filter(Boolean).map((code) => [code, null]));
  return evaluateProgram(subject, completed, new Set(checks));
}

describe("named groups alongside individual courses", () => {
  it("keeps the 1.5 credits from Group B in ASMAJ1707", () => {
    const subject = program("ASMAJ1707");
    const core = "AFR150Y1 AFR260H1 AFR450Y1 AFR351Y1 AFR353H1 AFR354H1 ";
    expect(run(subject, core + "ENG270H1 GGR112H1 HIS230H1")).toMatchObject({ earnedCredits: 6, percent: 100 });
    expect(run(subject, core + "ENG270H1 GGR112H1").clauses["1.3"]!.status).toBe("partial");
  });

  it("mixes Group B and named options in ASMAJ1510 but leaves the topic-dependent course manual", () => {
    const subject = program("ASMAJ1510");
    const row = (courses: string) => run(subject, courses).clauses["0.4"]!;
    expect(row("BIO120H1 ANT100Y1 ANT203Y1 ANT331H1 ANT337H1 ANT338H1 ANT339H1 ANT430H1"))
      .toMatchObject({ status: "met", earnedCredits: 1.5 });
    expect(row("ANT337H1 ANT338H1 ANT406H1").status).toBe("met");
    expect(row("ANT337H1 ANT338H1 ANT390H1").status).toBe("partial");
  });
});

describe("a course explicitly permitted to satisfy two requirements", () => {
  it("carries the extra half of AST425Y1 to point 3 in ASMAJ1423", () => {
    const subject = program("ASMAJ1423");
    const core = "MAT148H1 MAT149H1 PHY151H1 PHY152H1 CSC108H1 AST221H1 AST222H1 MAT237Y1 PHY252H1 PHY224H1 AST320H1 AST325H1 HPS200H1 ";
    const result = run(subject, core + "AST425Y1");
    expect(result).toMatchObject({ earnedCredits: 8, percent: 100 });
    for (const key of ["4.0", "4.2"]) expect(result.clauses[key]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    expect(run(subject, core + "AST424H1").clauses["4.2"]!.status).not.toBe("met");
    expect(run(subject, core + "AST424H1 AST430H1").percent).toBe(100);
    const unlinked = parseCompletionRequirements(
      "<p>1. 0.5 credit from AST424H1 / AST425Y1</p><p>3. 0.5 credit from AST430H1 / AST425Y1</p>",
    );
    expect(run({ ...subject, completion: unlinked }, "AST425Y1")).toMatchObject({ metClauses: 1, earnedCredits: 0.5 });
  });

  it.each([
    ["ASMAJ0525", "0.3", "0.4", "0.6", "0.7"],
    ["ASMAJ1295", "0.6", "0.7", "0.9", "0.10"],
  ] as const)("uses a single senior essay for requirements 4 and 5 in %s", (id, fourth, fifth, note, placement) => {
    const subject = program(id);
    const result = run(subject, "FRE490Y1");
    expect(result).toMatchObject({ earnedCredits: 1, metClauses: 2 });
    for (const key of [fourth, fifth]) expect(result.clauses[key]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    expect(result.clauses[note]).toBeUndefined();
    expect(result.clauses[placement]!.status).toBe("unknown");
    const ordinary = run(subject, "FRE471H1");
    expect(ordinary.metClauses).toBe(1);
    if (id === "ASMAJ1295") expect(ordinary.clauses[fifth]!.status).toBe("unknown");
  });

  it("reduces the total only when CSC240H1 replaces both courses in ASMAJ1689", () => {
    const subject = program("ASMAJ1689");
    const core = "MAT148H1 MAT149H1 CSC207H1 CSC258H1 CSC263H1 STA237H1 CSC301H1 CSC302H1 CSC309H1 CSC343H1 CSC369H1 CSC413H1 ";
    const route = (intro: string) => run(subject, core + intro, ["3.0"]);
    const accelerated = route("CSC108H1 CSC148H1 CSC240H1");
    expect(accelerated).toMatchObject({ earnedCredits: 7.5, totalCredits: 7.5, percent: 100 });
    expect(Object.values(accelerated.clauses).flatMap((c) => c.matchedCourses).filter((c) => c === "CSC240H1")).toHaveLength(1);
    expect(route("CSC108H1 CSC148H1 CSC165H1 CSC240H1")).toMatchObject({ totalCredits: 8, percent: 100 });
    expect(route("CSC110Y1 CSC111H1 CSC240H1")).toMatchObject({ totalCredits: 8, percent: 100 });
    expect(route("CSC148H1 CSC240H1").clauses["0.0"]!.status).not.toBe("met");
    expect(route("CSC108H1 CSC148H1 CSC165H1").clauses["1.0"]!.status).not.toBe("met");
  });
});

describe("course substitutions", () => {
  it("shares one 2.0 credit GRK/LAT cap and preserves the upper minimum in ASMAJ0382", () => {
    const subject = program("ASMAJ0382");
    const core = "CLA160H1 CLA260H1 CLA402H1 CLA305H1 CLA308H1 CLA310H1 CLA314H1 CLA201H1 CLA203H1 ";
    const latin = "LAT101H1 LAT102H1 LAT201H1 LAT202H1";
    expect(run(subject, core + "CLA204H1 " + latin).percent).toBe(100);
    expect(run(subject, core + "GRK101H1 " + latin).clauses["0.5"]!.earnedCredits).toBe(5);
    expect(run(subject, core.replace("CLA314H1", "CLA205H1") + "CLA204H1 " + latin).percent).toBeLessThan(100);
    expect(run(subject, core + "PHL301H1 " + latin).percent).toBeLessThan(100);
  });

  it("accepts either programming route once in ASMAJ0608", () => {
    const subject = program("ASMAJ0608");
    for (const codes of ["CSC108H1", "CSC110Y1", "CSC148H1 CSC110Y1"]) {
      const row = run(subject, codes).clauses["0.5"]!;
      expect(row).toMatchObject({ status: "met", earnedCredits: 0.5 });
      expect(row.matchedCourses).toHaveLength(1);
    }
    expect(run(subject, "CSC111H1").clauses["0.5"]!.status).not.toBe("met");
  });

  it("requires a distinct replacement outside requirement 9 in ASMAJ0608", () => {
    const subject = program("ASMAJ0608");
    const both = run(subject, "ACT349H1 STA302H1");
    expect(both.clauses["0.2"]!.matchedCourses).toEqual(["ACT349H1"]);
    expect(both.clauses["1.4"]!.matchedCourses).toEqual(["STA302H1"]);
    expect(run(subject, "STA302H1").metClauses).toBe(1);
    expect(run(subject, "ACT100H1").clauses["0.2"]!.status).not.toBe("met");
  });

  it.each(["ASMAJ1305A", "ASMAJ1305B", "ASMAJ1305C"])("keeps the listed geography route independent of substitution requests in %s", (id) => {
    const subject = program(id);
    expect(run(subject, "GGR107H1").clauses["0.1"]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    expect(run(subject, "GGR221H1").clauses["0.1"]!.status).not.toBe("met");
  });
});

describe("ASMAJ2289 first year", () => {
  const subject = program("ASMAJ2289");
  const core = "MAT135H1 MAT136H1 MAT223H1 MAT235H1 MAT236H1 STA237H1 STA238H1 STA302H1 STA314H1 STA414H1 STA303H1 STA304H1 ";

  it("uses a spare 300 or 400-level STA half for STA130H1", () => {
    expect(run(subject, core + "CSC108H1 STA305H1")).toMatchObject({ earnedCredits: 7, percent: 100 });
    // The year course can free up an elective half, but cannot itself replace STA130H1.
    const year = run(subject, core + "CSC108H1 STA490Y1");
    expect(year.percent).toBe(100);
    expect(year.clauses["1.0"]!.matchedCourses).not.toContain("STA490Y1");
    expect(run(subject, "CSC108H1 MAT137Y1 STA490Y1").clauses["1.0"]!.status).toBe("partial");
    for (const extra of ["", "STA220H1", "ACT349H1"]) {
      expect(run(subject, core + "CSC108H1 " + extra).clauses["1.0"]!.status).toBe("partial");
    }
  });

  it.each([["CSC108H1", 7], ["CSC110Y1", 7.5]] as const)("prices the %s route at its stated total", (code, total) => {
    const result = run(subject, core + "STA130H1 " + code);
    expect(result).toMatchObject({ earnedCredits: total, totalCredits: total, percent: 100 });
    expect(result.clauses["1.0"]!.earnedCredits).toBe(total - 5);
  });
});

it("counts the ASMAJ1445C stream subtotal only once, retaining both compulsory halves", () => {
  const subject = program("ASMAJ1445C");
  const stream = "COG341H1 PHL342H1 PSY290H1 PHL245H1 PSY260H1 COG260H1 COG344H1 COG345H1 PSY210H1";
  expect(run(subject, stream).clauses["3.0"]).toMatchObject({ status: "met", earnedCredits: 4.5, requiredCredits: 4.5 });
  expect(run(subject, stream.replace("PHL245H1", "COG415H1")).clauses["3.0"]!.status).toBe("partial");
});

it("keeps the ASMAJ0231 total separate from the manual additional philosophy row", () => {
  const subject = program("ASMAJ0231");
  const codes = "PHL200Y1 PHL217H1 PHL232H1 PHL265H1 PHL245H1 PHL301H1 PHL302H1 PHL303H1 PHL304H1 PHL305H1 PHL306H1 PHL307H1 PHL400H1";
  const checked = run(subject, codes, ["0.6"]);
  expect(checked.earnedCredits).toBe(3);
  expect(run(subject, codes, ["0.6", checked.creditConfirmation!.overrideKey])).toMatchObject({ earnedCredits: 7, percent: 100 });
});
