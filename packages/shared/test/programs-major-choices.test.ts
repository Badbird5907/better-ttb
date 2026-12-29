import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type ProgramCatalog } from "../src/programs";

const file = new URL("../../../apps/web/public/programs.json", import.meta.url);
const { programs } = JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog;

// Parse the published wording, including its lists and notes, on each test run.
function program(id: string) {
  const source = programs.find((entry) => entry.id === id)!;
  const completion = parseCompletionRequirements(source.completion!.rawHtml);
  return (list: string, checks: string[] = []) => {
    const completed = Object.fromEntries(list.split(" ").map((code) => [code, null]));
    return evaluateProgram({ ...source, completion }, completed, new Set(checks));
  };
}

describe("separate course selections", () => {
  it("requires LIN credit within the electives after a separate LIN choice (ASMAJ1445B)", () => {
    const run = program("ASMAJ1445B");
    const core = "COG341H1 COG344H1 PHL342H1 PSY290H1 JLP315H1 LIN232H1 COG260H1 PHL245H1";
    expect(run(core + " PSY210H1").clauses["3.0"]).toMatchObject({ status: "partial", earnedCredits: 4 });
    expect(run(core + " LIN331H1").clauses["3.0"]).toMatchObject({ status: "met", earnedCredits: 4.5 });
    expect(run(core + " LIN241H1").clauses["3.0"]!.status).toBe("met");
  });

  it("takes only one member of a pair inside the biochemistry list (ASMAJ1762)", () => {
    const run = program("ASMAJ1762");
    expect(run("BIO260H1 HMB265H1").clauses["2.3"]).toMatchObject({ status: "partial", earnedCredits: 0.5 });
    expect(run("BIO220H1 HMB265H1").clauses["2.3"]).toMatchObject({ status: "met", earnedCredits: 1 });
  });

  it("counts either chemistry research course once while preserving fourth-year coverage (ASMAJ1376)", () => {
    const run = program("ASMAJ1376");
    expect(run("CHM395Y1 CHM499Y1").clauses["3.0"]).toMatchObject({ earnedCredits: 1, matchedCourses: ["CHM499Y1"] });
    expect(run("CHM395Y1").clauses["3.0"]!.earnedCredits).toBe(1);
    expect(run("CHM499Y1").clauses["4.0"]!.status).toBe("met");
  });

  it("reserves cinema breadth separately from the three group credits (ASMAJ0797)", () => {
    const run = program("ASMAJ0797");
    const short = "CIN105Y1 CIN201Y1 CIN301Y1 CIN411H1 CIN230H1 CIN210H1 CIN312Y1 CIN320H1 CIN321H1";
    expect(run(short).clauses["4.0"]).toMatchObject({ status: "partial", earnedCredits: 3, requiredCredits: 3.5 });
    expect(run(short + " CIN213H1")).toMatchObject({ earnedCredits: 7, percent: 100 });
    expect(run(short.replace("CIN230H1", "CIN213H1")).clauses["4.0"]!.status).not.toBe("met");
  });

  it("requires both the French selection and the language route (ASMAJ0525)", () => {
    const run = program("ASMAJ0525");
    const selection = "FRE272H1 FRE210H1 FRE245H1";
    for (const short of [selection, "FRE272H1 FSL320H1 FSL322H1"]) {
      expect(run(short).clauses["0.1"]).toMatchObject({ status: "partial", requiredCredits: 2.5 });
    }
    expect(run(selection + " FSL321Y1").clauses["0.1"]!.status).toBe("met");
    const full = selection + " FSL220H1 FSL222H1 FSL224H1 FSL320H1 FSL322H1 FRE376H1 FRE378H1 CSC108H1 FRE386H1 FRE471H1 FRE273H1";
    expect(run(full, ["0.6", "0.7"])).toMatchObject({ earnedCredits: 7, percent: 100 });
  });
});

describe("course notes and conditional amounts", () => {
  it("keeps previous study and prerequisites out of Environmental Science choices (ASMAJ1076)", () => {
    const run = program("ASMAJ1076");
    expect(run("ENV237H1 PHY131H1").clauses["1.3"]).toMatchObject({ status: "met", matchedCourses: ["ENV237H1"] });
    expect(run("EEB319H1").clauses["4.0"]!.earnedCredits).toBe(0);
    const short = "BIO120H1 CHM135H1 MAT135H1 ENV221H1 EEB240H1 CHM210H1 ENV237H1 STA220H1 ESS262H1 ENV337H1 ENV316H1 CHM310H1 CHM410H1 CHM415H1 ESS261H1 EEB319H1";
    expect(run(short, ["1.3", "2.0"]).earnedCredits).toBe(7.5);
    expect(run(short + " ENV440H1", ["2.0"]).percent).toBe(100);
  });

  it.each([["ASMAJ1006", "1.5"], ["ASMAJ1390", "0.6"]])("does not offer the concurrent course as a project (%s)", (id, key) => {
    const run = program(id);
    expect(run("EEB488H1").clauses[key]!.earnedCredits).toBe(0);
    expect(run("EEB491H1").clauses[key]!.status).toBe("met");
  });

  it("distinguishes the diversity courses from their prerequisites (ASMAJ1390)", () => {
    const run = program("ASMAJ1390");
    expect(run("BIO230H1").clauses["0.2"]!.earnedCredits).toBe(0);
    expect(run("HMB265H1").clauses["0.2"]!.status).toBe("met");
  });

  it("reduces Group A only for a full year taken in the preceding requirement (ASMAJ1107)", () => {
    const run = program("ASMAJ1107");
    const core = "ENV221H1 ENV222H1 PHL273H1 JGE321H1 PHL373H1 ENV333H1 ENV330H1 ENV335H1 PHL275H1 PHL295H1";
    const both = run("ENV440H1 ENV491Y1");
    expect(both.clauses["0.2"]).toMatchObject({ matchedCourses: ["ENV491Y1"], earnedCredits: 1 });
    expect(both.clauses["0.3"]).toMatchObject({ earnedCredits: 0, requiredCredits: 2 });
    expect(run(core + " ENV421Y1")).toMatchObject({ earnedCredits: 6, percent: 100 });
    expect(run(core + " ENV421H1").clauses["0.3"]).toMatchObject({ status: "partial", requiredCredits: 2.5 });
    expect(run(core + " ENV440H1 FOR302H1")).toMatchObject({ earnedCredits: 6, percent: 100 });
  });

  it.each(["ASMAJ1445A", "ASMAJ1445B", "ASMAJ1445C"])("applies both half-credit contribution notes (%s)", (id) => {
    const run = program(id);
    const result = run("CSC110Y1 COG497Y1");
    expect(result.earnedCredits).toBe(1);
    expect(result.clauses["1.0"]!.earnedCredits).toBe(0.5);
    expect(result.clauses["4.0"]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    expect(run("CSC108H1 COG401H1").earnedCredits).toBe(1);
  });

  it.each([
    ["ASMAJ0155", "0.2", "CLA160H1", "GGR101H1"],
    ["ASMAJ1510", "0.1", "BIO220H1", "ANT204H1"],
  ])("keeps the additional half on the short route (%s)", (id, key, half, extra) => {
    const run = program(id);
    for (const list of ["ANT100Y1", "ANT100Y1 " + extra]) {
      expect(run(list).clauses[key]).toMatchObject({ status: "met", matchedCourses: ["ANT100Y1"], earnedCredits: 1 });
    }
    expect(run(half).clauses[key]!.status).not.toBe("met");
    expect(run(half + " " + extra).clauses[key]).toMatchObject({ status: "met", earnedCredits: 1 });
  });
});

describe("program totals and manual checks", () => {
  it("keeps the recommended sequence for reference, including when previously checked (ASMAJ0135)", () => {
    const run = program("ASMAJ0135");
    const core = "AMS200H1 AMS201H1 AMS300H1 ENG250H1 ENG270H1";
    expect(run(core, ["2.0"])).toMatchObject({ earnedCredits: 2.5, totalClauses: 7 });
    const full = core + " POL315H1 POL326H1 GGR336H1 GGR359H1 HIS318H1 HIS359H1 MAT135H1 AMS410H1 AMS494H1";
    const checks = ["0.3", "0.4", "0.5", "0.6", "0.7"];
    const result = run(full, checks);
    expect(result.metClauses).toBe(7);
    expect(run(full, [...checks, result.creditConfirmation!.overrideKey]).percent).toBe(100);
  });

  it("lets History confirm its total separately from overlapping requirements (ASMAJ0652)", () => {
    const run = program("ASMAJ0652");
    const full = "HIS295Y1 HIS280Y1 HIS265Y1 HIS220Y1 HIS102Y1 HIS310H1 HIS335H1 HIS450H1 HIS484H1";
    const checks = ["0.2", "0.3", "0.4", "0.5", "0.7"];
    expect(run(full, checks).creditConfirmation).toBeUndefined();
    checks.push("1.0");
    const result = run(full, checks);
    expect(result.creditConfirmation?.confirmed).toBe(false);
    expect(run(full, [...checks, result.creditConfirmation!.overrideKey])).toMatchObject({ earnedCredits: 7, percent: 100 });
  });

  it.each([
    ["ASMAJ2665", "0.4", "NMC101H1 NMC201H1 NMC238H1 NMC248H1 NMC250H1 NMC202H1 NMC240H1 NML305Y1 NML421Y1"],
    ["ASMAJ2667", "0.4", "NMC101H1 NMC202H1 NMC240H1 NMC256H1 NMC271H1 NMC238H1 NMC248H1 NML310Y1 NML410Y1"],
    ["ASMAJ2669", "0.3", "NMC101H1 NMC241H1 NMC244H1 NMC277H1 NMC278H1 NMC238H1 NMC248H1 NML310Y1 NML410Y1"],
  ])("does not add the subject minimum to the stream credits (%s)", (id, language, list) => {
    const run = program(id);
    const checks = ["0.0", language];
    const result = run(list, checks);
    expect(result.clauses["0.0"]).toMatchObject({ earnedCredits: 0, requiredCredits: null, matchedCourses: [] });
    expect(result.percent).toBeLessThan(100);
    expect(result.creditConfirmation?.confirmed).toBe(false);
    expect(run(list, [language]).creditConfirmation).toBeUndefined();
    const full = list + " NMC239H1";
    const confirmation = run(full, checks).creditConfirmation!;
    expect(run(full, [...checks, confirmation.overrideKey]).percent).toBe(100);
  });
});
