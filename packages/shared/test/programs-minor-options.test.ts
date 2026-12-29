import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src/programs";

// Reparse the calendar HTML so the tests also exercise archived paragraph
// breaks and the positions of existing checks, independent of feed generation.
interface Source {
  code: string;
  completion?: { rawHtml: string };
  completionHtml?: string;
}
const catalogs = new Map<string, Source[]>();

function calendar(id: string, year = "") {
  if (!catalogs.has(year)) {
    const file = year ? "programs/" + year : "programs";
    const url = new URL("../../../apps/web/public/" + file + ".json", import.meta.url);
    catalogs.set(year, JSON.parse(readFileSync(url, "utf8")).programs);
  }
  const source = catalogs.get(year)!.find((p) => p.code === id)!;
  const completion = parseCompletionRequirements(source.completionHtml ?? source.completion!.rawHtml);
  return (codes: string, ...checks: string[]) => evaluateProgram(
    { id, completion } as DegreeProgram,
    Object.fromEntries(codes.split(" ").map((code) => [code, null])),
    new Set(checks),
  );
}

describe("language and experience requirements", () => {
  const german = "GER100Y1 GER200Y1 GER300Y1";
  it("ASMIN1400 leaves the language of instruction for confirmation", () => {
    const run = calendar("ASMIN1400");
    const english = run(german + " GER150H1 GER275H1");
    expect(english.clauses["0.2"]?.status).toBe("unknown");
    expect(english.percent).toBeLessThan(100);
    expect(run(german + " GER301H1 GER310H1", "0.2").percent).toBe(100);
  });

  it.each(["2018-19", "2019-20", "2024-25"])("ASMIN1400 %s counts the remainder separately from the English limit", (year) => {
    const run = calendar("ASMIN1400", year);
    const codes = german + " GER301H1 GER310H1";
    expect(run(codes).clauses["0.2"]).toMatchObject({ status: "met", earnedCredits: 1 });
    expect(run(codes, "0.3").percent).toBe(100);
    expect(run(german + " GER400H1 GER310H1", "0.3").earnedCredits).toBe(3.5);
  });

  it.each(["", "2025-26"])("ASCER1469 %s requires evidence of studying abroad even for a listed course", (year) => {
    const run = calendar("ASCER1469", year);
    const local = "EAS100Y1 TRN250Y1 ECO324H1";
    expect(run(local).clauses["0.3"]).toMatchObject({ status: "unknown", requiredCredits: 0.5 });
    expect(run(local).earnedCredits).toBe(2);
    expect(run(local, "0.3")).toMatchObject({ earnedCredits: 2.5, percent: 100 });
  });

  it("ASCER0552 prices a confirmed language requirement without a second total check", () => {
    const run = calendar("ASCER0552");
    const codes = "SPA101H1 SPA102H1 LAS200H1 LAS201H1 LAS302H1";
    expect(run(codes).percent).toBeLessThan(100);
    const checked = run(codes, "0.0");
    expect(checked).toMatchObject({ earnedCredits: 2.5, percent: 100 });
    expect(checked.creditConfirmation).toBeUndefined();
  });

  it("ASCER1401 keeps the language, named course and global experience in one two-credit row", () => {
    const run = calendar("ASCER1401");
    const core = "GER100Y1 GER290H1";
    expect(run(core + " GER391H1", "0.0")).toMatchObject({ earnedCredits: 2, percent: 100 });
    expect(run(core + " GER391H1").percent).toBe(100);
    expect(run(core + " GER398H0").percent).toBeLessThan(100);
    expect(run("GER100Y1 GER391H1").percent).toBeLessThan(100);
  });
});

describe("limits and named equivalents", () => {
  const math = "MAT135H1 MAT136H1 MAT237Y1 MAT223H1 MAT224H1";
  it.each(["", "2025-26", "2021-22", "2018-19"])("ASMIN1165 %s counts only half of the capped year course", (year) => {
    const run = calendar("ASMIN1165", year);
    expect(run(math + " APM306Y1").earnedCredits).toBe(3.5);
    expect(run(math + " APM306Y1 MAT301H1").percent).toBe(100);
  });

  it("ASMIN1165 accepts the named substitutions and leaves enrolment exceptions for confirmation", () => {
    const run = calendar("ASMIN1165");
    expect(run(math + " HPS390H1 HPS391H1").percent).toBe(100);
    expect(run(math + " PSL432H1 HPS250H1").earnedCredits).toBe(3.5);
    expect(run(math + " MAT329Y1").earnedCredits).toBe(3.5);
    expect(run(math + " MAT329Y1", "0.4").percent).toBe(100);
  });

  it("ASMIN2015 2020-21 keeps the first-year ceiling when 'of' is omitted", () => {
    const run = calendar("ASMIN2015", "2020-21");
    const core = "POL101H1 POL106H1 POL214H1 POL222H1 POL301H1 POL305H1";
    expect(run(core + " POL107H1 POL109H1").percent).toBeLessThan(100);
    expect(run(core + " POL200Y1").percent).toBe(100);
  });

  it("ASCER1500 needs two elective clusters, independently of the foundation and capstone", () => {
    const run = calendar("ASCER1500");
    const core = "ENV222H1 ENV411H1 ENV221H1 ENV200H1";
    expect(run(core + " ESS205H1").percent).toBeLessThan(100);
    expect(run(core + " HPS200H1").percent).toBe(100);
    expect(run("ENV222H1 ENV411H1 INS240Y1 HPS200H1").percent).toBe(100);
    expect(run("ENV222H1 ENV411H1 INS240Y1 ENV221H1").percent).toBeLessThan(100);
  });

  it.each(["", "2022-23"])("ASMIN0506 %s applies the approved list within the outside-department limit", (year) => {
    const run = calendar("ASMIN0506", year);
    const core = "LIN101H1 LIN102H1 LIN228H1 LIN331H1 LIN341H1 CSC384H1 CSC401H1";
    expect(run(core + " LIN229H1").percent).toBe(100);
    expect(run(core + " CSC448H1").earnedCredits).toBe(3.5);
    expect(run(core + " LIN200H1").earnedCredits).toBe(3.5);
  });

  it("ASMIN0652 accepts at most one equivalent half credit with the stated senior minimum", () => {
    const run = calendar("ASMIN0652");
    const core = "HIS102Y1 HIS208Y1 HIS301H1 HIS304H1 CDN280H1";
    expect(run(core + " HIS205H1").percent).toBe(100);
    expect(run(core + " CDN230H1").earnedCredits).toBe(3.5);
    expect(run(core + " HIS262H1").earnedCredits).toBe(3.5);
    expect(run("HIS102Y1 HIS208Y1 HIS205H1 HIS206H1 HIS207H1 CDN280H1").percent).toBeLessThan(100);
  });
});

describe("alternatives and required combinations", () => {
  it("ASMIN1689 fills the balance after either entry route, preserving the senior ceiling", () => {
    const run = calendar("ASMIN1689");
    const core = "CSC148H1 CSC165H1 CSC207H1 CSC236H1 CSC301H1 CSC302H1";
    const short = core + " CSC258H1 CSC263H1";
    expect(run(short).percent).toBe(100);
    expect(run(short).clauses["0.3"]).toMatchObject({ requiredCredits: 2, earnedCredits: 2 });
    expect(run(core + " CSC258H1").clauses["0.3"]?.status).toBe("partial");
    expect(run(core + " CSC309H1 CSC311H1").percent).toBeLessThan(100);
    expect(run("CSC108H1 " + short).clauses["0.3"]?.earnedCredits).toBe(1.5);
  });

  it("ASMIN1689 2025-26 recovers the mandatory suffix and leaves the subtotal in place", () => {
    const run = calendar("ASMIN1689", "2025-26");
    const core = "CSC108H1 CSC148H1 CSC165H1 CSC207H1 CSC258H1 CSC301H1 CSC302H1";
    const complete = run(core + " CSC236H1");
    expect(complete.percent).toBe(100);
    expect(complete.clauses["0.4"]?.matchedCourses).toEqual(["CSC207H1", "CSC236H1"]);
    expect(complete.clauses["0.5"]).toBeUndefined();
    expect(run(core + " CSC240H1", "0.5", "0.6").percent).toBe(100);
    expect(run(core + " CSC263H1").percent).toBeLessThan(100);
    expect(run(core.replace("CSC302H1", "CSC263H1") + " CSC236H1").percent).toBeLessThan(100);
  });

  it("ASMIN1707 includes Group B alongside the named alternatives", () => {
    const run = calendar("ASMIN1707");
    const core = "AFR150Y1 AFR250Y1 AFR351Y1";
    expect(run(core + " ANT204H1 ANT348H1").percent).toBe(100);
    expect(run(core + " AFR280Y1").percent).toBe(100);
    expect(run(core + " ANT204H1").percent).toBeLessThan(100);
  });

  it.each([
    ["ASFOC2431C", "RSM361H1 RSM461H1 RSM462H1 RSM463H1", "RSM464H1"],
    ["ASFOC2015A", "ECO220Y1 POL232H1 POL304H1 POL332H1 POL414H1", "POL483H1"],
  ])("%s accepts remaining courses from the referenced requirement only once", (id, core, last) => {
    const run = calendar(id);
    expect(run(core + " " + last).percent).toBe(100);
    expect(run(core).percent).toBeLessThan(100);
  });

  it("ASMIN2030 2021-22 requires two core courses and one from each methods list", () => {
    const run = calendar("ASMIN2030", "2021-22");
    const core = "GGR101H1 GGR107H1 GGR301H1 GGR314H1 GGR347H1";
    expect(run(core + " GGR201H1 GGR203H1 GGR272H1").percent).toBe(100);
    expect(run(core + " GGR272H1").clauses["0.1"]?.status).toBe("partial");
    expect(run(core + " GGR201H1 GGR203H1 GGR305H1").percent).toBeLessThan(100);
  });

  it("ASMIN0695 accepts either world music option and claims only one", () => {
    const run = calendar("ASMIN0695");
    for (const codes of ["MUS200H1", "MUS211H1", "MUS200H1 MUS211H1"]) {
      expect(run(codes).clauses["0.2"]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    }
    expect(run("MUS220Y1").clauses["0.2"]?.status).not.toBe("met");
  });
});
