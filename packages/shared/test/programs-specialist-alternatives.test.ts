import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type ProgramCatalog } from "../src/programs";

const file = new URL("../../../apps/web/public/programs.json", import.meta.url);
const { programs } = JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog;

// Reparse the published wording, including headings outside the numbered rules.
function program(id: string) {
  const source = programs.find((p) => p.id === id)!;
  const completion = parseCompletionRequirements(source.completion!.rawHtml);
  return (courses: string, checks: string[] = []) => evaluateProgram(
    { ...source, completion },
    Object.fromEntries(courses.split(" ").filter(Boolean).map((code) => [code, null])),
    new Set(checks),
  );
}

describe("alternative pathways and shared requirements", () => {
  it("balances electives for one project or both projects in ASSPE0605", () => {
    const run = program("ASSPE0605");
    const core = "BIO120H1 BIO130H1 CHM135H1 CHM136H1 MAT135H1 MAT136H1 BCH210H1 BIO230H1 ENV221H1 ENV222H1 " +
      "PCL201H1 PSL300H1 PSL301H1 CHM247H1 BIO220H1 EEB240H1 JGE321H1 CHM210H1 PCL302H1 PCL381H1 PCL382H1 " +
      "PCL482H1 ENV341H1 STA220H1 PCL477H1 ";
    for (const route of ["PCL367H1 PCL483H1 LMP301H1", "ENV421Y1 PCL367H1", "ENV421Y1 LMP301H1"]) {
      expect(run(core + route)).toMatchObject({ earnedCredits: 14, percent: 100 });
    }
    expect(run(core + "PCL367H1 PCL483H1").clauses["3.1"]?.status).toBe("partial");
    expect(run(core + "ENV421Y1").percent).toBeLessThan(100);
    expect(run(core + "PCL474Y1 PCL367H1").percent).toBeLessThan(100);
  });

  it("uses one STA130 slot and checks the activity within choice 3 in ASSPE1687", () => {
    const run = program("ASSPE1687");
    const core = "MAT137Y1 MAT223H1 CSC108H1 CSC148H1 CSC165H1 MAT237Y1 STA257H1 STA261H1 CSC207H1 CSC236H1 " +
      "JSC270H1 STA302H1 STA303H1 STA355H1 CSC209H1 CSC263H1 CSC343H1 CSC373H1 JSC370H1 STA314H1 STA305H1 STA414H1 CSC401H1 ";
    const full = core + "STA130H1 JSC470H1";
    const result = run(full);
    expect(result.metClauses).toBe(result.totalClauses);
    expect(result.clauses["0.8"]?.matchedCourses).toContain("JSC470H1");
    expect(result.clauses["0.10"]).toMatchObject({ status: "met", earnedCredits: 0 });
    expect(run(full, ["0.5", "0.9", "0.10"]).earnedCredits).toBe(13.5);
    expect(run(core + "JSC470H1").metClauses).toBeLessThan(result.totalClauses);
    expect(run(core + "STA347H1 JSC470H1").metClauses).toBe(result.totalClauses);
    expect(run(core + "STA130H1 CSC413H1").clauses["0.10"]?.status).toBe("unknown");
    expect(run(core + "STA130H1 CSC413H1", ["0.10"]).earnedCredits).toBe(13.5);
  });

  it("requires one complete disciplinary focus in ASSPE2270", () => {
    const run = program("ASSPE2270");
    const core = "STA130H1 CSC108H1 CSC148H1 MAT137Y1 MAT223H1 MAT237Y1 STA257H1 STA261H1 STA302H1 STA303H1 " +
      "STA305H1 STA314H1 STA355H1 STA414H1 STA437H1 STA442H1 STA490Y1 MAT337H1 CSC207H1 ";
    const neuro = core + "BIO120H1 BIO130H1 HMB200H1 BIO260H1 HMB300H1 ";
    const result = run(neuro + "HMB430H1");
    expect(result).toMatchObject({ earnedCredits: 14, metClauses: 7, totalClauses: 7 });
    expect(result.clauses["3.6"]?.matchedCourses).toHaveLength(6);
    expect(run(neuro + "HMB433H1").metClauses).toBe(6);
    expect(run(core + "BIO130H1 PSL300H1 PSL301H1 PCL201H1 PCL302H1 PCL345H1").metClauses).toBe(6);
  });

  it.each([
    ["ASSPE1019", "NMC101H1 NMC103H1 NML110Y1 NML210Y1 NML310Y1 NML410Y1 NMC241H1 NMC248H1 NMC278H1 NMC355H1 NMC386H1 NMC447H1 NMC250H1 NMC260H1 NMC262H1 NMC463H1 NMC414H1 NMC423H1"],
    ["ASSPE2665", "NMC101H1 NMC102H1 NML240Y1 NML340H1 NML341H1 NML445H1 NML446H1 NML305Y1 NMC201H1 NMC238H1 NMC270H1 NMC277H1 NMC330H1 NMC331H1 NMC250H1 NMC260H1 NMC262H1 NMC264H1 NMC271H1 NMC278H1"],
    ["ASSPE2667", "NMC103H1 NMC104H1 NML110Y1 NML210Y1 NML310Y1 NML410Y1 NMC201H1 JSN242H1 JSN274H1 NMC309H1 NMC372H1 NMC330H1 NMC264H1 NMC256H1 NMC202H1 NMC354H1 NMC238H1 NMC278H1"],
    ["ASSPE2669", "NMC101H1 NMC103H1 NML110Y1 NML210Y1 NML310Y1 NML410Y1 NMC355H1 NMC372H1 NMC477H1 NMC278H1 NMC241H1 NMC386H1 NMC264H1 NMC316H1 NMC243H1 NMC244H1 NMC320H1 NMC447H1"],
  ])("counts the language and component lists toward the designator minimum in %s", (id, courses) => {
    const run = program(id);
    const checks = id === "ASSPE1019" ? ["0.2"] : ["0.2", "0.6"];
    expect(run(courses).clauses["0.2"]?.status).not.toBe("met");
    expect(run(courses, checks)).toMatchObject({ percent: 100, earnedCredits: 11 });
    expect(run(courses, checks).clauses["0.0"]?.earnedCredits).toBe(0);
    expect(run(courses.replace(/NML\w+/g, ""), checks).clauses["0.0"]?.status).not.toBe("met");
  });
});

describe("additional credits and reference lists", () => {
  it("keeps CIN230 outside the 5.5 group credits in ASSPE0797", () => {
    const run = program("ASSPE0797");
    const courses = "CIN105Y1 CIN201Y1 CIN301Y1 CIN411H1 CIN412H1 CIN230H1 CIN210H1 CIN213H1 CIN216H1 " +
      "CIN312Y1 CIN320H1 CIN340H1 CIN352H1 CIN360H1 CIN361H1";
    expect(run(courses + " CIN431H1")).toMatchObject({ earnedCredits: 10, percent: 100 });
    expect(run(courses).clauses["4.0"]).toMatchObject({ status: "partial", requiredCredits: 6 });
    expect(run(courses.replace("CIN230H1", "CIN240H1") + " CIN431H1").percent).toBeLessThan(100);
  });

  it("leaves both recommended four-year plans out of ASSPE0509", () => {
    const run = program("ASSPE0509");
    const courses = "CHM135H1 MAT135H1 PHY131H1 BIO120H1 BIO130H1 CSC108H1 CHM136H1 MAT136H1 PHY132H1 ESS234H1 " +
      "ESS224H1 ESS331H1 ESS241H1 ESS262H1 ESS321H1 ESS324H1 ESS223H1 JGA305H1 ESS322H1 ESS424H1 ESS431H1 " +
      "ESS261H1 ESS311H1 ESS312H1 ESS423H1 ESS441H1 ESS445H1 ESS391H1";
    expect(run("GGR415H1").earnedCredits).toBe(0);
    expect(run(courses, ["0.3", "0.4", "0.6", "0.8", "0.13"])).toMatchObject({ earnedCredits: 14, percent: 100 });
    expect(run(courses).percent).toBeLessThan(100);
  });

  it("uses the Society-Culture appendix as a selection and leaves placement manual in ASSPE1058", () => {
    const run = program("ASSPE1058");
    const courses = "EAS103H1 EAS105H1 EAS209H1 EAS120Y1 EAS220Y1 EAS320Y1 EAS247H1 EAS256H1 EAS333H1 " +
      "EAS334H1 EAS357H1 EAS364H1 EAS366H1 EAS378H1 EAS474H1 EAS439H1 EAS461H1";
    expect(run(courses, ["0.3"])).toMatchObject({ earnedCredits: 10, percent: 100 });
    expect(run(courses).percent).toBeLessThan(100);
    expect(run(courses.replace("EAS120Y1", ""), ["0.3"]).percent).toBeLessThan(100);
  });

  it("substitutes a separate 300-level course only with MAT157 in ASSPE2599", () => {
    const run = program("ASSPE2599");
    const courses = "ECO101H1 ECO102H1 MAT157Y1 ECO206Y1 ECO208Y1 ECO227Y1 CSC148H1 MAT223H1 MAT224H1 MAT237Y1 " +
      "MAT301H1 ECO325H1 ECO326H1 ECO375H1 MAT337H1 APM462H1 ECO331H1 ECO475H1 ECO401H1 MAT344H1 MAT334H1";
    expect(run(courses).percent).toBe(100);
    expect(run(courses).clauses["1.5"]?.matchedCourses).toContain("MAT301H1");
    expect(run(courses.replace("MAT157Y1", "MAT137Y1")).percent).toBeLessThan(100);
    expect(run(courses.replace("MAT301H1", "")).percent).toBeLessThan(100);
  });

  it("caps a listed substitute at half a credit and keeps pairs intact in ASSPE2722", () => {
    const run = program("ASSPE2722");
    const courses = "ECO101H1 ECO102H1 MAT137Y1 ECO206Y1 ECO208Y1 ECO227Y1 ECO325H1 ECO326H1 ECO375H1 ECO358H1 " +
      "ECO359H1 ECO349H1 ECO462H1 ECO313H1 ECO314H1 ECO324H1 ECO331H1 ECO333H1 ECO362H1 ECO403H1 ECO475H1 ";
    for (const sub of ["MAT223H1", "MAT237Y1", "MAT235H1 MAT236H1", "ECO210H1"]) {
      expect(run(courses + sub, ["1.7"])).toMatchObject({ earnedCredits: 13, percent: 100 });
    }
    expect(run(courses + "MAT235H1", ["1.7"]).percent).toBeLessThan(100);
    expect(run(courses.replace("ECO314H1", "") + "MAT237Y1", ["1.7"]).percent).toBeLessThan(100);
  });

  it.each([
    ["ASSPE0600", "CHM151Y1 MAT137Y1 PHY151H1 PHY152H1 APM346H1 CHM222H1 CHM223H1 CHM326H1 CHM327H1 CHM328H1 MAT223H1 MAT235Y1 MAT244H1 MAT334H1 PHY250H1 PHY254H1 PHY354H1 PHY350H1 CHM423H1 CHM210H1 CHM217H1 CHM249H1 CHM310H1 CHM426H1", "PHY452H1"],
    ["ASSPE1995", "BIO120H1 BIO130H1 CHM151Y1 MAT135H1 MAT136H1 PHY131H1 PHY132H1 BCH210H1 BIO230H1 CHM217H1 CHM220H1 CHM236H1 CHM237H1 CHM249H1 CHM310H1 CHM347H1 CHM348H1 CHM379H1 CHM437H1 CHM447H1 CHM479H1 CHM499Y1 BCH425H1 BCH311H1 CHM414H1", "CHM440H1"],
  ])("fills only the balance with ordinary eligible courses in %s", (id, courses, last) => {
    const run = program(id);
    expect(run(courses + " " + last)).toMatchObject({ percent: 100, earnedCredits: 14 });
    expect(run(courses + " MAT401H1").percent).toBeLessThan(100);
  });
});

describe("manual component amounts", () => {
  it("credits both first-year amounts on confirmation in ASSPE1536", () => {
    const run = program("ASSPE1536");
    const courses = "ECO101H1 SOC100H1 PSY100H1 SOC150H1 IRE242H1 IRE244H1 IRE260H1 IRE339H1 IRE430H1 IRE431H1 " +
      "IRE379H1 IRE446H1 IRE342H1 IRE346H1 IRE347H1 IRE348H1 IRE367H1 IRE378H1 IRE447H1 SOC207H1";
    expect(run(courses).percent).toBeLessThan(100);
    expect(run(courses, ["1.0"])).toMatchObject({ percent: 100, earnedCredits: 10 });
  });

  it.each([
    ["ASSPE1469", "0.13", 0.5],
    ["ASSPE0532", "0.7", 2],
    ["ASSPE1707", "1.5", 2],
    ["ASSPE0623", "0.7", 7],
    ["ASSPE0338", "0.3", 9],
    ["ASSPE2525", "0.3 0.4 0.5 0.6", 4],
    ["ASSPE2148", "0.3 0.4", 5],
    ["ASSPE1100", "0.0 3.2", 3],
    ["ASSPE1102", "0.0", 3],
    ["ASSPE0231", "0.6", 6],
    ["ASSPE0826", "0.6", 1.5],
    ["ASSPE2015", "2.8", 4],
  ] as const)("counts the fixed component or balance only after confirmation in %s", (id, checks, amount) => {
    const run = program(id);
    expect(run("").earnedCredits).toBe(0);
    expect(run("", checks.split(" ")).earnedCredits).toBe(amount);
  });

  it.each([
    ["ASSPE1240", "0.4", "SDS199H1 SDS255H1 SDS256H1 SDS355H1 SDS345H1 SDS365H1 SDS377H1 SDS380H1 SDS279H1 SDS470H1 SDS460Y1 SDS246H1 SDS378H1 SDS381H1 SDS382H1 SDS385H1 SOC209H1 SOC309H1 WGS369H1"],
    ["ASSPE0652", "0.3 0.4 0.5 0.9 1.0", "HIS111H1 HIS112H1 HIS282Y1 HIS295Y1 HIS230H1 HIS221H1 HIS243H1 HIS244H1 HIS310H1 HIS321H1 HIS302H1 HIS307H1 HIS335H1 HIS334H1 HIS363H1 HIS424H1 HIS417H1 HIS419H1"],
    ["ASSPE1006", "0.9 0.10 1.0", "BIO120H1 BIO130H1 CHM135H1 CHM136H1 MAT135H1 MAT136H1 BIO220H1 BIO230H1 BIO260H1 BIO251H1 EEB125H1 EEB225H1 EEB323H1 EEB319H1 EEB266H1 EEB324H1 EEB320H1 EEB428H1 EEB403H1 EEB491H1 EEB497H1 EEB440H1 EEB460H1 EEB255H1 PSY260H1"],
  ])("keeps a separate total confirmation for variable or overlapping amounts in %s", (id, keys, courses) => {
    const run = program(id);
    const checks = keys.split(" ");
    const first = run(courses, checks);
    expect(first.percent).toBeLessThan(100);
    expect(first.creditConfirmation?.confirmed).toBe(false);
    expect(run(courses, [...checks, first.creditConfirmation!.overrideKey]).percent).toBe(100);
  });
});
