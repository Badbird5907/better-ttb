import { readFileSync } from "node:fs";
import { evaluateProgram, evaluateRequirement, requirementAccepts, type ProgramCatalog } from "@better-ttb/shared";
import { expect, it } from "vitest";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/utm.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const p = catalog.programs.find(p => p.id === id);
  if (!p?.completion) throw new Error("Missing program " + id);
  return p;
}

function rules(id: string) {
  return program(id).completion!.sections.flatMap(s => s.clauses).filter(c => !c.advisory);
}

function progress(id: string, courses: string) {
  const completed = Object.fromEntries(courses.split(" ").filter(Boolean).map(code => [code, null]));
  return evaluateProgram(program(id), completed, new Set());
}

function status(id: string, pattern: RegExp, courses: string) {
  const rule = rules(id).find(c => pattern.test(c.text));
  if (!rule?.req) throw new Error("Missing rule " + pattern);
  return evaluateRequirement(rule.req, courses.split(" "));
}

it.each(["ERMAJ2468", "ERMIN2468"])("%s connects the drama-related directory and reserves senior DRE credits", id => {
  const core = "DRE121H5 DRE122H5 DRE200H5 DRE222H5 DRE300H5 DRE362H5 ENG218H5 ENG223H5";
  const complete = id.startsWith("ERMAJ") ? core + " CIN308H5 CIN317H5 CIN403H5 CIN410H5 ENG261H5 ENG263H5" : core;
  expect(progress(id, complete).percent).toBe(100);
  expect(progress(id, complete.replace("DRE300H5", "DRE223H5")).percent).toBeLessThan(100);
  expect(progress(id, complete.replace("ENG218H5", "ENG312H5")).percent).toBeLessThan(100);
});

it.each([
  ["ERMIN1618", "PHL103H5 PHL113H5 PHL265H5 PHL365H5 PHL366H5 POL111H5 POL112H5", "PHL271H5"],
  ["ERMIN1011", "PHL245H5 PHL246H5 PHL345H5 PHL346H5 PHL103H5 CSC108H5 CSC148H5", "PHL239H5"],
])("%s allows unused courses listed in numbered requirements above", (id, core, extra) => {
  expect(progress(id, core + " " + extra).earnedCredits).toBe(4);
  expect(progress(id, core).earnedCredits).toBe(3.5);
});

it.each([
  ["ERMAJ2070", "GGR304H5 GGR305H5 GGR307H5 GGR309H5 GGR315H5", "GGR316H5"],
  ["ERSPE2070", "GGR304H5 GGR305H5 GGR307H5 GGR309H5 GGR315H5 GGR316H5 GGR317H5", "GGR338H5 GGR374H5"],
])("%s accepts spare Geography options from the list above without counting them twice", (id, core, spare) => {
  expect(progress(id, core).clauses["3.1"]?.earnedCredits).toBe(0);
  expect(progress(id, core + " " + spare).clauses["3.1"]?.status).toBe("met");
});

it("ERSPE1020 accepts spare core courses or other upper-year UTM Biology credits in #6", () => {
  const core = "BIO311H5 BIO329H5 BIO330H5 BIO331H5 BIO302H5 BIO304H5 ";
  const check = (extra: string) => progress("ERSPE1020", core + extra).earnedCredits;
  expect(check("BIO333H5 BIO341H5")).toBe(4);
  expect(check("BIO307H5 BIO309H5")).toBe(4);
  expect(check("BIO307H1 BIO309H1")).toBe(3);
});

it("ERSPE0509 recognizes MAT135H5 and keeps the calendar's original text", () => {
  expect(progress("ERSPE0509", "MAT135H5 MAT136H5").clauses["1.2"]?.status).toBe("met");
  expect(program("ERSPE0509").completion?.rawHtml).toContain("MATH135H5");
});

it("ERCER2020 requires the capstone without awarding half a credit", () => {
  const result = progress("ERCER2020", "MGT231H5 MGT262H5 MGT300H5 MGT010H5 MGT430H5");
  expect(result.earnedCredits).toBe(2);
  expect(result.clauses["0.0"]?.matchedCourses).toContain("MGT010H5");
});

it.each([
  ["ERSPE0137", "2.2", "2.3", "LIN204H5", "HPS100H1", "FAH205H5"],
  ["ERSPE1995", "4.1", "4.2", "BCH473Y1 CHM412H5 CHM444H5", "BCH441H1", "BIO324H5"],
  ["ERSPE2380", "2.6", "2.8", "MGT450H5 MGT341H5 MGT354H5 MGT355H5", "MGT451H5", "MGT373H5"],
])("%s asks for confirmation only when the restricted option counts", (id, key, check, core, restricted, other) => {
  const result = progress(id, core + " " + restricted);
  expect(result.clauses[key]?.status).toBe("met");
  expect(result.clauses[check]?.status).toBe("unknown");
  expect(progress(id, core + " " + other).clauses[check]?.status).toBe("met");
});

it("ERMIN0134 pairs one Communication course with the balance from the other three lists", () => {
  const core = "GLB201H5 GLBC01H3 GLB401Y1 ANT300H5 HIS311H5";
  expect(progress("ERMIN0134", core + " SPA100Y5")).toMatchObject({ earnedCredits: 4, metClauses: 4, totalClauses: 5 });
  expect(progress("ERMIN0134", core + " CHI103H5").earnedCredits).toBe(3.5);
  expect(progress("ERMIN0134", core + " CHI103H5 EDS220H5").earnedCredits).toBe(4);
  expect(rules("ERMIN0134").at(-1)?.req).toMatchObject({ kind: "text", text: expect.stringContaining("native language") });
});

it("ERCER2019 takes the entire credit from only one area", () => {
  const core = "ANT102H5 ANT206H5 CIN208H5 ";
  expect(progress("ERCER2019", core + "EDS250H5").percent).toBeLessThan(100);
  expect(progress("ERCER2019", core + "HIS201H5").percent).toBe(100);
});

it("ERCER1287 requires at least two perspectives", () => {
  const check = (codes: string) => status("ERCER1287", /four Perspectives/, codes);
  expect(check("CCT433H5 ECO302H5 ECO303H5")).not.toBe("met");
  expect(check("CCT433H5 ECO302H5 ENV201H5")).toBe("met");
  expect(check("ECO373Y5 ENV201H5")).toBe("met");
});

it("ERSPE1883 chooses one of the three credit amounts and keeps the separate additional credits", () => {
  const check = (codes: string) => status("ERSPE1883", /^One of the following:/, codes);
  expect(check("ANT202H5 ANT203H5 ANT334H5 ANT335H5")).toBe("met");
  expect(check("ANT202H5 ANT203H5 SOC205H5 SOC209H5")).not.toBe("met");
  expect(status("ERSPE1883", /additional credits/, "CHM242H5 LIN101H5 PHL243H5 PHL244H5 ENG234H5")).toBe("met");
  expect(rules("ERSPE1883").some(c => c.req?.kind === "text" && c.text.includes("any one discipline"))).toBe(true);
});

it.each(["ERMAJ0652", "ERSPE0652"])("%s treats topical areas as a selection with a separate distribution check", id => {
  expect(status(id, /topical areas/, "CLA230H5 HIS221H5 HIS308H5")).toBe("met");
  expect(status(id, /topical areas/, "CLA101H5 HIS221H5 HIS308H5")).not.toBe("met");
  expect(rules(id).some(c => c.req?.kind === "text" && c.text.includes("different topical areas"))).toBe(true);
});

it("ERMIN0605 takes half a credit from each list when one credit remains", () => {
  const core = "EDS100H5 EDS200H5 EDS210H5 EDS220H5 EDS300H5 EDS310H5 EDS325H5 ";
  expect(progress("ERMIN0605", core + "EDS250H5").percent).toBe(100);
  expect(progress("ERMIN0605", core + "EDS377H5").percent).toBeLessThan(100);
});

it("ERMIN1000 selects only the remaining credit and leaves unlisted courses for approval", () => {
  expect(status("ERMIN1000", /remaining credits/, "FSL405H5 FSL406H5")).toBe("met");
  expect(status("ERMIN1000", /remaining credits/, "FSL405H5 FRE444H5")).not.toBe("met");
});

it("ERSPE1384 requires 3.5 credits in one language including a senior credit", () => {
  const check = (codes: string) => status("ERSPE1384", /one language discipline/, codes);
  const core = "FSL105H5 FSL106H5 FSL205H5 FSL206H5 FSL305H5 ";
  expect(check(core + "FSL306H5 FSL405H5")).toBe("met");
  expect(check(core + "ITA315Y5")).not.toBe("met");
  expect(check(core + "FRE282H5 FRE283H5")).not.toBe("met");
});

it.each(["", "-ENTRY2027"])("Applied Statistics %s caps projects across all pools and excludes the banned course", suffix => {
  const major = (courses: string) => status("ERMAJ1540" + suffix, /any 300\/400 level STA/, courses);
  expect(major("STA378H5 STA398H5")).not.toBe("met");
  expect(major("STA378H5 STA313H5")).toBe("met");
  const specialist = (courses: string) => status("ERSPE1540" + suffix, /credits of STA at the 300/, courses);
  const core = "STA312H5 STA313H5 STA378H5 STA398H5 STA360H5 ";
  expect(specialist(core + "STA107H5")).toBe("met");
  expect(specialist(core + "STA246H5")).not.toBe("met");
  expect(specialist(core + "STA478H5")).not.toBe("met");
  expect(specialist("STA312H5 STA313H5 STA107H5 STA108H5 STA109H5 STA110H5")).not.toBe("met");
  expect(status("ERMIN1540" + suffix, /additional credit of STA/, "STA378H5 STA302H5")).not.toBe("met");
});

it.each(["ERMIN1540", "ERMAJ1540", "ERSPE1540"])("%s substitutes ECO227Y5 for exactly the pair in the note", id => {
  const check = (courses: string) => status(id, /^STA256H5 and STA258H5/, courses);
  expect(check("ECO227Y5 STA260H5")).toBe("met");
  expect(check("STA256H5 STA258H5 STA260H5")).toBe("met");
  expect(check("ECO220Y5 STA260H5")).not.toBe("met");
  expect(check("STA256H5 STA258H5 ECO227Y5")).not.toBe("met");
});

it("ERMAJ1478 accepts the named 300/400 ECO substitute but not arbitrary MGT courses", () => {
  const check = (code: string) => status("ERMAJ1478", /credits in 300\/400 level ECO/, "ECO302H5 ECO303H5 ECO325H5 " + code);
  expect(check("MGT437H5")).toBe("met");
  expect(check("MGT438H5")).not.toBe("met");
  expect(check("ECO205Y5")).not.toBe("met");
});

it.each(["ERMAJ0382", "ERMIN0382"])("%s admits only the allowed amount of UTM Greek or Latin", id => {
  const check = (courses: string) => status(id, /CLA credits at the 200/, courses);
  expect(check("CLA201H5 CLA220H5 GRK101H5 LAT102H5")).toBe("met");
  expect(check("CLA201H5 CLA220H5 GRK101H1 LAT102H5")).not.toBe("met");
  expect(check("CLA201H5 GRK101H5 GRK102H5 LAT102H5") === "met").toBe(id.startsWith("ERMAJ"));
});

it("ERSPE1944 requires confirmation of the inline minimum mark even with PHY147H5", () => {
  const p = program("ERSPE1944");
  const r = progress(p.id, "PHY146H5 PHY147H5");
  expect(rules(p.id).find(c => /65% mark/.test(c.text))?.req?.kind).toBe("text");
  expect(Object.values(r.clauses).some(c => c.status === "met" && c.matchedCourses.includes("PHY147H5"))).toBe(true);
  const checked = new Set(Object.values(r.clauses).map(c => c.overrideKey));
  const all = evaluateProgram(p, {}, checked);
  expect(all.percent).toBe(100);
});

it("ERMAJ1034 limits VCC to two credits even with the senior minimum met", () => {
  const check = (code: string) => progress("ERMAJ1034",
    "CCT400H5 CCT401H5 CCT305H5 VCC308H5 VCC334H5 VCC400H5 VCC410H5 " + code);
  expect(check("VCC360H5").metClauses).toBe(check("CCT300H5").metClauses - 1);
});

it("ERMIN1407 keeps the recommended first-year list optional and enforces its cap", () => {
  const core = "DTS201H5 DTS202H5 DTS401H5 ANT209H5 ANT350H5 ANT352H5 ";
  expect(progress("ERMIN1407", core + "CCT200H5 CCT218H5").percent).toBe(100);
  expect(progress("ERMIN1407", core + "POL113H5 POL114H5").percent).toBeLessThan(100);
});

it("ERMAJ1407 applies the first-year ceiling across the entire seven credits", () => {
  const core = "HIS101H5 DTS201H5 DTS202H5 DTS401H5 ANT350H5 ANT352H5 CIN303H5 CCT200H5 GGR207H5 GGR208H5 HIS203H5 HIS306H5 SOC236H5 ";
  expect(progress("ERMAJ1407", core + "ANT209H5").percent).toBe(100);
  expect(progress("ERMAJ1407", core + "POL113H5").percent).toBeLessThan(100);
});

it("ERSPE1465 caps research options without requiring a professional certification pathway", () => {
  const check = (courses: string) => status("ERSPE1465", /4.0 additional credits/, "ERS403H5 ERS404H5 ERS411H5 ERS412H5 " + courses);
  expect(check("ERS399Y5 ERS499Y5")).not.toBe("met");
  expect(check("ERS399Y5 ERS302H5 ERS304H5")).toBe("met");
  expect(rules("ERSPE1465").some(c => /may benefit/.test(c.text))).toBe(false);
});

it("ERMIN0797 accepts up to one cross-listed credit and requires St. George approval", () => {
  const check = (codes: string) => progress("ERMIN0797", "CIN101H5 CIN201H5 CIN203H5 CIN205H5 CIN301H5 " + codes);
  expect(check("CIN302H5 DRE350H5 ITA242H5").percent).toBe(100);
  expect(check("WGS341H5 DRE350H5 ITA242H5").earnedCredits).toBeLessThan(4);
  expect(check("CIN320H1 CIN302H5 PHL221H5")).toMatchObject({ earnedCredits: 4, percent: 99 });
  expect(check("CIN320H1 CIN321H1 PHL221H5").earnedCredits).toBeLessThan(4);
});

it.each(["ERMAJ0615", "ERSPE0615"])("%s checks the four areas once and retains the unspecified balance", id => {
  expect(rules(id).filter(c => /distributed across|four areas/.test(c.text))).toHaveLength(1);
  expect(rules(id).filter(c => c.req?.kind === "text" && c.credits).map(c => c.credits)).toEqual([id.startsWith("ERMAJ") ? 1 : 2]);
});

it.each(["ERMAJ0714", "ERSPE0714"])("%s subtracts mandatory courses from both art subtotals", id => {
  const balances = rules(id).filter(c => /additional credits? in .+ at UTM/.test(c.text));
  expect(balances.map(c => c.req?.kind)).toEqual(["pool", "oneOf"]);
  const amounts = balances.map(c => c.credits);
  expect(amounts).toEqual(id.startsWith("ERMAJ") ? [1, 3.5] : [4, 4]);
  expect(progress(id, "FAS334Y5 FAH387H5").earnedCredits).toBe(1.5);
  expect(progress(id, "FAS334Y1 FAH387H1").earnedCredits).toBe(0);
});

it.each([
  ["ERSPE1307", "CCT219H5", "CCT200H5", "CCT109H5"],
  ["ERSPE1868", "BIO477H5", "JCP410H5", "BIO315H5"],
])("%s keeps conditional substitutions separate from the rest of the core", (id, original, substitute, ineligible) => {
  const pattern = new RegExp("^" + original);
  const rule = rules(id).find(c => pattern.test(c.text))!;
  expect(rule.credits).toBe(0.5);
  expect(status(id, pattern, original)).toBe("met");
  expect(status(id, pattern, substitute)).not.toBe("met");
  expect(requirementAccepts(rule.req!, substitute)).toBe(true);
  expect(requirementAccepts(rule.req!, ineligible)).toBe(false);
});

it.each(["ERSPE1009", "ERSPE1338", "ERSPE1410", "ERSPE1505"])("%s separates IDENT placement timing from capstone options", id => {
  expect(status(id, /^Capstone Requirement/, "FSC481Y5")).toBe("met");
  expect(status(id, /^Capstone Requirement/, "FSC482H5 FSC483H5")).toBe("met");
  expect(status(id, /^Capstone Requirement/, "FSC482H5 FSC302H5")).not.toBe("met");
  expect(rules(id).some(c => c.req?.kind === "text" && /IDENT capstone placement/.test(c.text))).toBe(true);
});

it("ERSPE1200 lets the full CCT path stand and caps the replacements that require permission", () => {
  const pattern = /^CCT417H5/;
  expect(status("ERSPE1200", pattern, "CCT417H5 CCT434H5 CCT453H5")).toBe("met");
  expect(status("ERSPE1200", pattern, "CCT417H5 FAS346Y5")).not.toBe("met");
  expect(progress("ERSPE1200", "CCT417H5 FAS346Y5").earnedCredits).toBe(1.5);
  expect(progress("ERSPE1200", "FAS346Y5 FAS347Y5").earnedCredits).toBe(1);
});

it("ERMAJ2364 excludes the St. George physiology course from UTM Biology", () => {
  expect(program("ERMAJ2364").completion!.rawHtml).toContain("PSL201Y1");
  expect(progress("ERMAJ2364", "PSL201Y1").earnedCredits).toBe(0);
  expect(progress("ERMAJ2364", "BIO310H5 BIO320H5 BIO360H5 BIO370H5").earnedCredits).toBe(2);
});

it.each(["ERSPE1880", "ERSPE1880-ENTRY2026"])("%s keeps the specialist prohibition out of the DRE elective", id => {
  expect(progress(id, "DRE201H5 DRE202H5").earnedCredits).toBe(0);
  expect(progress(id, "DRE223H5 ENG218H5").earnedCredits).toBe(1);
  expect(rules(id).some(c => /not intended for Specialists/.test(c.text))).toBe(false);
});

it("ERMIN0231 distinguishes prerequisite exceptions from the actual program prohibition", () => {
  const check = (code: string) => progress("ERMIN0231", "PHL103H5 PHL113H5 PHL200H5 PHL210Y5 PHL302H5 PHL310H5 " + code);
  expect(check("PHL245H5").earnedCredits).toBe(4);
  expect(check("PHL239H5").earnedCredits).toBe(4);
  expect(check("PHL204H5").earnedCredits).toBe(3.5);
  expect(check("PHL105Y5").earnedCredits).toBe(3.5);
});

it.each(["ERCER0382", "ERMIN0728", "ERMAJ0728", "ERMAJ2468", "ERMIN2468"])("%s leaves bare total headings out of the checklist", id => {
  expect(program(id).completion!.totalCredits).toBeGreaterThan(0);
  expect(rules(id).some(c => /^[\d.]+ credits are required[,:]/.test(c.text))).toBe(false);
});

it("ERCER0382 still checks the average attached to the language list", () => {
  const p = program("ERCER0382");
  const codes = "CLA201H5 LAT101H5 LAT102H5 LAT213H5";
  const r = progress(p.id, codes);
  expect(r).toMatchObject({ earnedCredits: 2, percent: 99, totalClauses: 2 });
  const pending = Object.values(r.clauses).find(c => c.status !== "met")!;
  const completed = Object.fromEntries(codes.split(" ").map(code => [code, null]));
  expect(evaluateProgram(p, completed, new Set([pending.overrideKey])).percent).toBe(100);
});

it("every UTM entry can reach its stated total by confirming all requirements", () => {
  expect(catalog.programs).toHaveLength(178);
  for (const p of catalog.programs) {
    const initial = evaluateProgram(p, {}, new Set());
    const keys = new Set(Object.values(initial.clauses).map(c => c.overrideKey));
    const all = evaluateProgram(p, {}, keys);
    expect(all.metClauses, p.id).toBe(all.totalClauses);
    // Ranges and pages without a single stated total have no numeric target.
    if (all.totalCredits !== null) expect(all.earnedCredits, p.id).toBe(all.totalCredits);
    for (const key of keys) {
      const missing = new Set(keys);
      missing.delete(key);
      expect(evaluateProgram(p, {}, missing).percent, p.id).not.toBe(100);
    }
  }
});

it.each([
  ["ERCER1287", "ENV210H5 ECO302H5 ENV201H5 ENV430H5"],
  ["ERCER2015", "POL116H5 POL318H5 POL322H5 POL362H5"],
  ["ERCER1450", "CSC108H5 ECO225H5 ECO372H5 ECO310H5 ECO324H5 ECO333H5"],
])("%s reserves approval for additional or alternate courses", (id, codes) => {
  expect(progress(id, codes).percent).toBe(100);
  expect(progress(id, codes.split(" ").slice(0, -1).join(" ") + " ENG333H5").percent).toBeLessThan(100);
  expect(rules(id).some(c => c.req?.kind === "oneOf" && c.req.items.some(item =>
    item.kind === "text" && item.text.includes("permission")))).toBe(true);
});
