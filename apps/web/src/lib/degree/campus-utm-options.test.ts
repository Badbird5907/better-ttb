import { readFileSync } from "node:fs";
import { evaluateProgram, type ProgramCatalog } from "@better-ttb/shared";
import { expect, it } from "vitest";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/utm.json", import.meta.url), "utf8"),
);

function progress(id: string, codes: string, checks: string[] = []) {
  const program = catalog.programs.find(p => p.id === id)!;
  const completed = Object.fromEntries(codes.trim().split(/\s+/).map(code => [code, null]));
  const result = evaluateProgram(program, completed, new Set());
  if (!checks.length) return result;
  return evaluateProgram(program, completed, new Set(checks.map(key => result.clauses[key]!.overrideKey)));
}

it.each([
  "ENV205H5 ENV305H5", "ENV351H5 JEP351H5", "ENV356H5 JEP356H5", "ENV452H5 JEP452H5",
])("ERCER1287 counts %s once across the Perspectives and the remaining credit", pair => {
  const check = (options: string) => progress("ERCER1287", "ENV210H5 ECO302H5 " + options);
  expect(check(pair)).toMatchObject({ earnedCredits: 1.5, percent: 75 });
  expect(check(pair + " GGR207H5").percent).toBe(100);
  expect(check(pair.split(" ")[1] + " ECO303H5").percent).toBe(100);
});

it("ERMIN0797 shares one approved half credit between foundation and upper years", () => {
  const core = "CIN101H5 CIN301H5 CIN302H5 CIN303H5 CIN306H5 CIN401H5 ";
  const approved = (codes: string) => progress("ERMIN0797", core + codes, ["2.4"]);
  for (const courses of ["CIN210H1 CIN404H5", "CIN201H5 CIN320H1"]) {
    expect(progress("ERMIN0797", core + courses)).toMatchObject({ earnedCredits: 4, percent: 99 });
    expect(approved(courses).percent).toBe(100);
    expect(progress("ERMIN0797", core + courses + " CIN203H5").percent).toBe(100);
  }
  expect(approved("CIN210H1 CIN320H1").earnedCredits).toBe(3.5);
  expect(approved("CIN320H1 CIN404H5").earnedCredits).toBe(3.5);
  expect(approved("CIN210H1").earnedCredits).toBe(3.5);
  expect(approved("CIN210H3 CIN404H5").earnedCredits).toBe(3.5);
  const listed = "CIN101H5 CIN210H1 CIN301H5 CIN302H5 CIN303H5 DRE350H5 ITA242H5 ";
  expect(progress("ERMIN0797", listed + "WGS341H5", ["2.4"]).earnedCredits).toBe(3.5);
  expect(progress("ERMIN0797", listed + "CIN404H5", ["2.4"]).percent).toBe(100);
});

it.each(["ERMAJ0714", "ERSPE0714"])("%s accepts one listed visiting FAH half with area confirmation", id => {
  const major = id.startsWith("ERMAJ");
  const section = major ? 3 : 4;
  const total = major ? 8.5 : 12.5;
  const core = "ISP100H5 FAH101H5 FAS143H5 FAS145H5 FAS147H5 FAS232H5 FAS236H5 FAS248H5 FAS334Y5 " +
    "FAH205H5 FAH215H5 FAH279H5 FAH388H5 " +
    (major ? "FAH287H5 VCC308H5 " : "VCC101H5 FAS343Y5 FAS345Y5 FAS434Y5 FAH390H5 VCC400H5 VCC407H5 ");
  const checks = [4, 5, 6, 10, 12].map(index => section + "." + index);
  const approved = [...checks, section + ".7"];
  expect(progress(id, core + "FAH289H5", checks).percent).toBe(100);
  for (const code of ["FAH248H1", "FAH260H1", "FAH262H1", "FAH270H1", "FAH272H1"]) {
    expect(progress(id, core + code, checks)).toMatchObject({ percent: 99, earnedCredits: total });
    expect(progress(id, core + code, approved).percent).toBe(100);
  }
  expect(progress(id, core + "FAH205H1", approved).earnedCredits).toBe(total - 0.5);
  expect(progress(id, core.replace("FAH388H5", "FAH248H1") + "FAH260H1", approved).earnedCredits).toBe(total - 0.5);
  expect(progress(id, core.replace("FAH205H5", "VCC205H5") + "FAH260H1", approved).percent).toBeLessThan(100);
});

it("ERMIN1670 allows up to one geography topic credit and checks only used substitutes", () => {
  const base = "GGR277H5 GGR253H5 GGR301H5 GGR322H5 GGR363H5 GGR364H5 ";
  const direct = base + "GGR366H5 GGR375H5";
  expect(progress("ERMIN1670", direct).percent).toBe(100);
  expect(progress("ERMIN1670", direct + " GGR399Y5").percent).toBe(100);
  for (const option of ["JEG417Y5", "GGR399Y5", "GGR300H5 GGR489H5"]) {
    expect(progress("ERMIN1670", base + option)).toMatchObject({ percent: 99, earnedCredits: 4 });
    expect(progress("ERMIN1670", base + option, ["3.0"]).percent).toBe(100);
  }
  expect(progress("ERMIN1670", base.replace("GGR301H5", "GGR300H5") + "GGR399Y5", ["3.0"]).earnedCredits).toBe(3.5);
  expect(progress("ERMIN1670", base + "GGR399Y1", ["3.0"]).earnedCredits).toBe(3);
});

it("ERMIN2023 keeps the ENG, CCT and senior minima separate from optional CSC permission", () => {
  const base = "ENG110H5 CCT109H5 ENG263H5 CCT270H5 ENG319H5 CCT311H5 ENG324H5 ";
  expect(progress("ERMIN2023", base + "CCT334H5").percent).toBe(100);
  for (const code of ["CSC404H5", "CSC397H5", "CSC398H5"]) {
    expect(progress("ERMIN2023", base + code)).toMatchObject({ percent: 99, earnedCredits: 4 });
    expect(progress("ERMIN2023", base + code, ["4.1"]).percent).toBe(100);
  }
  expect(progress("ERMIN2023", base + "CSC311H5", ["4.1"]).earnedCredits).toBe(3.5);
  expect(progress("ERMIN2023", base.replace("CCT311H5", "CSC397H5") + "CSC404H5", ["4.1"]).percent).toBeLessThan(100);
  const junior = base.replace("ENG319H5 CCT311H5 ENG324H5", "ENG218H5 CCT285H5 ENG279H5");
  expect(progress("ERMIN2023", junior + "CSC404H5", ["4.1"]).percent).toBeLessThan(100);
});

it("ERMAJ1013 grants no ISP credit for confirming entry before 2024-2025", () => {
  const base = "SOC100H5 SOC221H5 SOC222H5 SOC231H5 SOC301H5 SOC302H5 SOC439Y5 SOC303H5 SOC304H5 SOC204H5 SOC205H5 SOC206H5 SOC207H5";
  expect(progress("ERMAJ1013", base, ["3.0"]).metClauses).toBe(7);
  expect(progress("ERMAJ1013", base, ["3.0", "1.1"])).toMatchObject({ earnedCredits: 7, metClauses: 8 });
  expect(progress("ERMAJ1013", base + " ISP100H5", ["3.0"])).toMatchObject({ earnedCredits: 7.5, metClauses: 8 });
});

it("ERSPE0137 includes all writing subjects, excludes named courses and counts at most one listed ECO course", () => {
  const core = "ECO101H5 ECO102H5 MAT135H5 MAT136H5 MGT120H5 MGM101H5 MGT220H5 MGT223H5 MGT231H5 MGT232H5 " +
    "MGT252H5 MGT262H5 MGT323H5 MGT325H5 MGT420H5 MGT421H5 ECO206Y5 ECO208Y5 ECO227Y5 ECO375H5 " +
    "ECO302H5 ECO303H5 ECO325H5 ECO326H5 ECO313H5 ";
  const check = (codes: string) => progress("ERSPE0137", core + codes);
  for (const pair of ["WRI307H5 ENG218H5", "HIS221H5 FAH205H5", "HPS211H5 LIN204H5", "POL209H5 RLG202H5",
    "CLA230H5 PHL204H5", "ECO320H5 SOC205H5", "ECO373Y5"]) expect(check(pair).percent, pair).toBe(100);
  for (const code of ["CLA201H5", "PHL245H5", "PHL347H5", "SOC300Y5", "MAT102H5"]) {
    expect(check("WRI307H5 " + code).earnedCredits, code).toBe(14.5);
  }
  expect(check("ECO320H5 ECO321H5").earnedCredits).toBe(14.5);
});

it("ERSPE2015 checks the POL minimum without a separate confirmation for 'where'", () => {
  const core = "ISP100H5 POL200Y5 POL209H5 POL210H5 POL215H5 POL216H5 POL218Y5 POL243H5 POL244H5 " +
    "POL320Y5 POL343H5 POL317H5 POL318H5 POL402H5 POL403H5 POL404H5 POL309H5 POL311H5 ";
  const check = (last: string) => progress("ERSPE2015", core + last, ["0.1", "1.0"]);
  expect(check("POL438H5").percent).toBe(100);
  expect(check("POL312H5").earnedCredits).toBe(10.5);
});

it("ERSPE1384 treats the parenthesized HIS or ECO alternatives as a single elective", () => {
  const core = "ECO101H5 ECO102H5 MAT133Y5 ECO200Y5 ECO202Y5 ECO220Y5 POL209H5 POL210H5 ECO364H5 ECO365H5 " +
    "FSL105H5 FSL106H5 FSL205H5 FSL206H5 FSL305H5 FSL306H5 FSL405H5 ENV311H5 GGR325H5 GGR333H5 POL312H5 ECO400Y5 ";
  for (const code of ["HIS392H5", "ECO303H5"]) {
    expect(progress("ERSPE1384", core + code + " ECO302H5").earnedCredits).toBe(14);
    expect(progress("ERSPE1384", core + code + " POL311H5").percent).toBe(100);
  }
});

it.each(["ERMAJ1540", "ERSPE1540", "ERMAJ1540-ENTRY2027", "ERSPE1540-ENTRY2027"])(
  "%s keeps its own calculus and requires confirmation and MAT233H5 for MAT133Y5", id => {
    const later = id.endsWith("2027");
    const major = id.startsWith("ERMAJ");
    const core = "CSC108H5 MAT102H5 MAT223H5 ISP100H5 STA256H5 STA258H5 STA260H5 STA302H5 STA304H5 STA305H5 STA312H5 STA313H5 " +
      (major ? "" : "MAT244H5 STA348H5 STA314H5 STA315H5 CSC322H5 CSC311H5 MAT302H5 MAT311H5 STA107H5 STA360H5 ");
    const total = major ? 7.5 : 12.5;
    const check = (courses: string, confirm = false) => progress(id, core + courses, confirm ? [later ? "2.1" : "2.2"] : []);
    const direct = check("MAT137H5 MAT139H5 MAT232H5");
    expect(direct.metClauses).toBe(direct.totalClauses);
    expect(check("MAT135H5 MAT136H5 MAT232H5").earnedCredits).toBe(later ? total - 1 : total);
    const pending = check("MAT133Y5 MAT233H5");
    expect(pending.metClauses).toBe(pending.totalClauses - 1);
    expect(check("MAT133Y5 MAT233H5", true)).toMatchObject({ metClauses: direct.totalClauses, earnedCredits: total });
    expect(check("MAT133Y5 MAT232H5 MAT233H5", true)).toMatchObject({ metClauses: direct.totalClauses, earnedCredits: total });
    expect(check("MAT133Y5 MAT232H5").earnedCredits).toBe(total - 1);
    expect(check("MAT133Y5 MAT232H5", true).metClauses).toBeLessThan(direct.totalClauses);
    // A full-year course can occupy the second-year slot. Confirming the
    // companion separately must not award a second copy of its half credit.
    const both = core + "MAT133Y5 MAT233H5 MAT257Y5";
    const checks = [later ? "2.1" : "2.2", major ? "4.3" : "4.5"];
    expect(progress(id, both, checks)).toMatchObject({ metClauses: direct.totalClauses, earnedCredits: total + 0.5 });
  },
);

it.each([
  ["ERMAJ0205", "2.2", "PSY201H5"], ["ERSPE1338", "2.0", "ANT407H5"],
])("%s requires a timing check only for the statistics option ending in September 2027", (id, key, direct) => {
  const rule = (codes: string, checks: string[] = []) => progress(id, codes, checks).clauses[key];
  expect(rule(direct)).toMatchObject({ status: "met", earnedCredits: 0.5 });
  expect(rule(direct + " STA215H5")).toMatchObject({ status: "met", earnedCredits: 0.5 });
  expect(rule("STA215H5")).toMatchObject({ status: "partial", earnedCredits: 0.5 });
  expect(rule("STA215H5", [key])).toMatchObject({ status: "met", earnedCredits: 0.5 });
  expect(rule("STA215H1")?.earnedCredits).toBe(0);
});

it("does not credit an unrelated subject in any UTM entry", () => {
  expect(catalog.programs).toHaveLength(178);
  for (const { id } of catalog.programs) {
    expect(progress(id, "QQQ101H5 QQQ201H5 QQQ301H5 QQQ401H5"), id).toMatchObject({ earnedCredits: 0, metClauses: 0 });
  }
});
