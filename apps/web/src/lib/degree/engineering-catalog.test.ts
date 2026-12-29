import { readFileSync } from "node:fs";
import { evaluateProgram, type ProgramCatalog } from "@better-ttb/shared";
import { migrateDegreePlanState } from "../../stores/degree";
import { describe, expect, it } from "vitest";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const found = catalog.programs.find((p) => p.id === id);
  if (!found?.completion) throw new Error(`Missing curriculum for ${id}`);
  return found;
}

function clauses(id: string) {
  return program(id).completion!.sections.flatMap((s) => s.clauses);
}

function required(id: string) {
  return clauses(id).flatMap((c) => (c.req?.kind === "course" ? [c.req.code] : []));
}

function manual(id: string) {
  return clauses(id)
    .filter((c) => c.req?.kind === "text" && !c.advisory)
    .map((c) => c.text)
    .join("\n");
}

/** Every counted row that isn't one plain course, whether or not its courses can be checked. */
function rules(id: string) {
  return clauses(id)
    .filter((c) => c.req && c.req.kind !== "course" && !c.advisory)
    .map((c) => c.text)
    .join("\n");
}

function progress(id: string, ...courses: string[]) {
  return evaluateProgram(
    program(id),
    Object.fromEntries(courses.map((code) => [code, null])),
    new Set(),
  );
}

describe("Engineering manual checks", () => {
  it("rejects positional checks and requires confirmation after changing a clause", () => {
    const entry = structuredClone(program("AEMINBME"));
    const row = entry.completion!.sections[0]!.clauses[4]!;
    const before = evaluateProgram(entry, {}, new Set(["0.4"]));
    expect(before.metClauses).toBe(0);
    const checks = new Set([before.clauses["0.4"]!.overrideKey]);
    expect(evaluateProgram(entry, {}, checks).earnedCredits).toBe(1);
    row.credits = 0.5;
    expect(evaluateProgram(entry, {}, checks).earnedCredits).toBe(0);
    row.credits = 1;
    row.req = { kind: "course", code: "BME499Y1" };
    expect(evaluateProgram(entry, {}, checks).metClauses).toBe(0);
  });

  it("compacts saved clause JSON while preserving the same manual check", () => {
    const entry = program("AEMINBME");
    const section = entry.completion!.sections[0]!;
    const old = `ae:0:${JSON.stringify([section.label, section.clauses[4]])}`;
    const key = progress(entry.id).clauses["0.4"]!.overrideKey;
    expect(key).toMatch(/^ae:[0-9a-f]{32}$/);
    const plan = migrateDegreePlanState({ manualOverrides: { [entry.id]: [old, key, "0.4"] } });
    expect(plan.manualOverrides[entry.id]).toEqual([key]);
    expect(migrateDegreePlanState(plan)).toEqual(plan);
  });

  it("keeps repeated free elective slots independent", () => {
    const entry = program("AECIVBASC");
    const before = evaluateProgram(entry, {}, new Set());
    const keys = Object.values(before.clauses).map((clause) => clause.overrideKey);
    expect(new Set(keys).size).toBe(before.totalClauses);
  });
});

describe("2026–27 Engineering calendar", () => {
  it("uses all 47 official program codes, titles, aliases and completion fields", () => {
    expect(catalog.version).toBe(1);
    expect(catalog.programs).toHaveLength(47);
    expect(new Set(catalog.programs.map((p) => p.id)).size).toBe(47);
    const counts: Record<string, number> = {};
    for (const p of catalog.programs) {
      counts[p.type] = (counts[p.type] ?? 0) + 1;
      expect(p.id).toMatch(/^AE[A-Z]+$/);
      expect(p.code).toBe(p.id);
      expect(p.title.endsWith(`(${p.id})`)).toBe(true);
      expect(p.name).toMatch(/[a-z]/);
      expect(p.url).toBe(`https://engineering.calendar.utoronto.ca/${p.slug}`);
      expect(p.completion?.rawHtml).toContain("<table");
      expect(p.completion?.sections.length).toBeGreaterThan(0);
      for (const c of clauses(p.id)) {
        expect(c.text).not.toMatch(/<\/?\w|&(?:amp|nbsp);|^notes?:$/i);
        // One page asks for "a half-year thesis" and names only the full-year one.
        const unnamed = p.id === "AEESCBASER" ? ["ESC499H1"] : [];
        expect(c.courses.filter((code) => ![...p.courseCodes, ...unnamed].includes(code))).toEqual([]);
      }
    }
    expect(counts).toEqual({ engineering: 10, major: 9, minor: 11, certificate: 17 });
    expect(program("AEENGBASC").name).toContain("Track One");
    expect(program("AEMINBME").name).toContain("Closed to new enrolments");
  });

  it("honours table weights and program-specific first-year substitutions", () => {
    const track = program("AEENGBASC");
    expect(track.completion!.sections.slice(0, 2).map((s) => s.label)).toEqual([
      "Year 1 · Fall",
      "Year 1 · Winter",
    ]);
    expect(progress(track.id, "APS100H1", "APS191H1").earnedCredits).toBe(0.4);
    expect(progress("AECIVBASC", "CIV201H1").earnedCredits).toBe(0.2);
    expect(progress(track.id, "APS162H1", "MAT186H1").earnedCredits).toBe(0.5);
    expect(progress(track.id, "APS160H1").earnedCredits).toBe(0);
    expect(progress("AECPEBASC", "APS160H1").earnedCredits).toBe(0.5);
    expect(clauses("AECIVBASC").filter((c) => c.courses.includes("CIV382Y1"))).toMatchObject([
      { credits: 0, req: { kind: "course" } },
    ]);
    expect(progress("AECIVBASC", "CIV382Y1")).toMatchObject({ metClauses: 1, earnedCredits: 0 });
  });

  it.each([
    ["AECPEBASC", "ECE297H1", "C"],
    ["AEELEBASC", "ECE295H1", "A"],
  ])(
    "keeps %s depth, approval and capstone conditions distinct from the sample plan",
    (id, design, group) => {
      expect(required(id)).toEqual(expect.arrayContaining([design, "ECE472H1"]));
      expect(rules(id)).toContain(
        `two additional courses from Group ${group} and two additional courses from Group B`,
      );
      expect(rules(id)).toMatch(/APS490Y1.*Biomedical Engineering minor/);
      expect(manual(id)).toContain("600 hours");
      expect(program(id).courseCodes).toContain("ECE344H1");
      // Only the capstone is complete. Both kernels count toward other requirements.
      expect(progress(id, "ECE344H1", "ECE314H1", "ECE496Y1")).toMatchObject({
        metClauses: 1, earnedCredits: 2,
      });
      expect(progress(id, "ECE191H1", "ECE201H1").earnedCredits).toBe(0.3);
    },
  );

  it("keeps EngSci foundation years separate and counts annual seminars and theses once", () => {
    expect(required("AEESCBASE")).toContain("ESC101H1");
    expect(manual("AEESCBASE")).toContain("0.5 HSS credit");
    for (const p of catalog.programs.filter((p) => p.type === "major")) {
      expect(p.id).toMatch(/^AEESCBASE[A-Z]$/);
      expect(required(p.id)).not.toContain("ESC101H1");
      expect(required(p.id).filter((c) => c === "ESC301H1")).toHaveLength(1);
      expect(progress(p.id, "ESC301H1").earnedCredits).toBe(0.25);
    }
    expect(progress("AEESCBASEZ", "ESC499Y1").earnedCredits).toBe(1);
    expect(rules("AEESCBASEF")).toMatch(/half-year thesis.*additional 0.5 credit/);
    expect(rules("AEESCBASEL")).toContain("2.0 credits of Technical Electives");
    // One of the pair is required. Both are listed technical electives, so the other counts there.
    const pair = progress("AEESCBASEL", "ECE352H1", "ECE419H1").clauses;
    expect(pair["2.4"]).toMatchObject({ matchedCourses: ["ECE352H1"], earnedCredits: 0.5 });
    expect(pair["2.5"]).toMatchObject({ matchedCourses: ["ECE419H1"], status: "partial" });
  });

  it("distinguishes year-labelled electives and choices spanning multiple tables", () => {
    expect(required("AEESCBASEJ")).toContain("ESC470H1");
    expect(progress("AEESCBASEJ", "AER507H1", "CHE333H1").earnedCredits).toBe(1);
    expect(rules("AEESCBASEJ")).toContain("in place of CIV401H1");
    const biomechanics = progress("AEESCBASET", "MIE439H1", "BME530H1").clauses;
    expect(biomechanics["2.0"]).toMatchObject({ matchedCourses: ["MIE439H1"], earnedCredits: 0.5 });
    const materials = progress("AEMMSBASC", "MSE401H1", "MSE543H1").clauses;
    expect(materials["6.0"]).toMatchObject({ matchedCourses: ["MSE401H1"], earnedCredits: 0.5 });
    // Two elective rows, and the full-year thesis covers "two at the 400 or 500 level".
    expect(progress("AEMMSBASC", "MSE343H1", "MSE491Y1").metClauses).toBe(3);
    expect(rules("AECHEBASC")).toContain("4 Technical Electives and CHE499Y1");
    expect(progress("AECHEBASC", "CHE499Y1", "APS330H1").metClauses).toBe(0);
    expect(manual("AEMECBASC")).toContain("5 Technical Electives");
    expect(required("AEMECBASC")).not.toContain("MIE422H1");
  });

  it("preserves minor elective groups, exclusions, and cross-campus course codes", () => {
    expect(required("AEMINAIEN")).toEqual(["APS360H1"]);
    expect(rules("AEMINAIEN")).toMatch(/Director's approval.*bring credit weight to 3.0/);
    expect(rules("AEMINRAM")).toContain("Four (4) other electives");
    expect(
      clauses("AEMINENR").find((c) => c.text.startsWith("Advanced Courses"))?.courses,
    ).not.toContain("APS305H1");
    expect(required("AEMINGLOB")).toEqual(["GLB201H5", "GLBC01H3", "GLB401Y1"]);
    expect(rules("AEMINGLOB")).toContain("at least 1.0 FCE must come from List A");
    expect(program("AEMINGLOB").enrolmentRawHtml).toContain("2.7");
  });

  it("accounts for every current and former course in all minor and certificate requirements or notes", () => {
    for (const p of catalog.programs.filter((p) => p.type === "minor" || p.type === "certificate")) {
      const described = new Set(clauses(p.id).flatMap((c) => c.courses));
      expect(p.courseCodes.filter((code) => !described.has(code)), p.id).toEqual([]);
    }
  });

  it("ends the Biomedical minor biomechanics choice before its separate capstone", () => {
    const id = "AEMINBME";
    expect(program(id).completion!.totalCredits).toBe(3);
    expect(required(id)).toEqual(["BME331H1", "BME440H1", "BME498Y1"]);
    expect(clauses(id)[3]).toMatchObject({
      courses: ["MIE439H1", "BME530H1"],
      req: { kind: "oneOf" },
    });
    expect(progress(id, "MIE439H1", "BME530H1").earnedCredits).toBe(0.5);
    expect(progress(id, "BME530H1", "BME498Y1").earnedCredits).toBe(1.5);
    expect(progress(id, "CHE353H1", "BME331H1", "BME440H1", "MIE439H1")).toMatchObject({
      metClauses: 4,
      totalClauses: 5,
      earnedCredits: 2,
    });
    // Whether a transfer student may use BME205H1 instead still needs a check.
    const transferCheck = progress(id).clauses["0.0"]!.overrideKey;
    expect(progress(id, "BME205H1").metClauses).toBe(0);
    expect(evaluateProgram(program(id), {}, new Set([transferCheck])).metClauses).toBe(1);
    expect(rules(id)).toContain("BME205H1 can replace CHE353H1");
    expect(clauses(id).some((c) => c.text.includes("exception of students"))).toBe(true);
  });

  it("uses the Bioengineering half-credit choice independently of the project and top-up", () => {
    const id = "AEMINBIO";
    // One fills the choice. The themes list all four as electives, so the rest top up.
    const { clauses: rows } = progress(id, "BME331H1", "BME412H1", "BME455H1", "CHE354H1");
    expect(rows["0.1"]).toMatchObject({ status: "met", earnedCredits: 0.5 });
    expect(rows["0.2"]).toMatchObject({ status: "partial", earnedCredits: 1.5 });
    expect(clauses(id)[2]).toMatchObject({ credits: 2, req: { kind: "chooseCredits" } });
    expect(rules(id)).toMatch(/BME498Y1.*Director's approval.*bring credit weight to 3.0/);
    expect(clauses(id).some((c) => /BME412H1.*not offered/.test(c.text))).toBe(true);
  });

  it("requires a complete Mineral Resources theme, including pairs sharing a course", () => {
    const id = "AECERMINR";
    for (const pair of [
      ["MIN250H1", "MIN351H1"],
      ["MIN301H1", "MIN350H1"],
      ["MIN250H1", "MIN330H1"],
      ["MIN301H1", "MIN330H1"],
    ]) {
      expect(progress(id, "MIN120H1", ...pair)).toMatchObject({ metClauses: 2, earnedCredits: 1.5 });
    }
    expect(progress(id, "MIN351H1", "MIN350H1")).toMatchObject({ metClauses: 0, earnedCredits: 0.5 });
  });

  it("keeps cohort and term exceptions with the requirements they modify", () => {
    expect(required("AEMECBASC")).not.toContain("MIE491Y1");
    expect(progress("AEMECBASC", "MIE491Y1")).toMatchObject({ metClauses: 0, earnedCredits: 1 });
    expect(manual("AEMECBASC")).toMatch(/2025-2026: MIE491Y1.*Bioengineering.*MIE439H1, MIE458H1/);
    const old = clauses("AEMECBASC").find((c) => c.text.startsWith("Old curriculum only"));
    expect(old?.advisory).toBe(true);
    expect(rules("AEESCBASEJ")).toMatch(/CIV401H1: .*CIV301H1.*in place of CIV401H1/);
    expect(rules("AEESCBASER")).toMatch(/CHE374H1: .*prior to Fall 2025/);
    expect(progress("AEESCBASEJ", "CIV401H1").metClauses).toBe(1);
    expect(progress("AEESCBASEJ", "CIV301H1").metClauses).toBe(0);
    expect(progress("AEESCBASER", "CHE374H1").metClauses).toBe(1);
    expect(manual("AEESCBASER")).toContain("prior to Fall 2025");
    expect(rules("AEESCBASER")).toMatch(/Two \(2\) ECE Electives.*BME498Y1.*only one/);
    expect(rules("AEESCBASEP")).toMatch(/Group A Electives.*Winter Session.*Fall Session.*5\.75/);
  });

  it("retains program-specific CS and HSS minimums as checkable requirements", () => {
    expect(manual("AECIVBASC")).toMatch(/at least two of which must be HSS.*CME259H1/);
    expect(manual("AELMEBASC")).toContain("at least two half-year credits");
    expect(manual("AEMMSBASC")).toContain("Two of those CS electives must be");
    expect(manual("AEMECBASC")).toContain("At least two of the four half credit");
    expect(manual("AEINDBASC")).toMatch(/old.*two of the four.*new.*two of the three/);
  });

  it("keeps certificate choices distinct from seasonal offerings", () => {
    expect(required("AECERPHEN")).toEqual(["APS470H1"]);
    expect(progress("AECERPHEN", "HST209H1", "HST211H1").earnedCredits).toBe(0.5);
    expect(progress("AECERBUS", "CHE249H1", "ECE472H1", "JRE300H1", "JRE410H1").earnedCredits).toBe(1.5);
    expect(rules("AECERJEDI")).toContain("at least one course must be FASE affiliated");
    expect(rules("AECERCYSE")).toContain("approval of Director");
    expect(required("AECERCYSE")).toEqual(["ECE381H1"]);
  });
});
