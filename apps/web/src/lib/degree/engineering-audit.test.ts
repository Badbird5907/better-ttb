import { readFileSync } from "node:fs";
import { evaluateProgram, type ProgramCatalog } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { engineeringCourseWeight } from "./projection";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function plan(id: string, transcript = "", confirm: RegExp[] = []) {
  const program = catalog.programs.find((p) => p.id === id)!;
  const weight = engineeringCourseWeight(program, null);
  const completed = Object.fromEntries(transcript.split(" ").filter(Boolean).map((code) => [code, weight(code)]));
  const rows = program.completion!.sections.flatMap((s, i) =>
    s.clauses.map((c, j) => ({ ...c, key: `${i}.${j}` })),
  );
  const find = (text: RegExp) => {
    const found = rows.filter((c) => !c.advisory && text.test(c.text));
    expect(found.map((c) => c.text), String(text)).toHaveLength(1);
    return found[0]!;
  };
  const before = evaluateProgram(program, completed, new Set());
  const checks = new Set(confirm.map((text) => before.clauses[find(text).key]!.overrideKey));
  const result = checks.size ? evaluateProgram(program, completed, checks) : before;
  return { ...result, rows, get: (text: RegExp) => result.clauses[find(text).key]! };
}

describe("Engineering certificates and minors", () => {
  it.each([
    ["AECERBUS", "CHE374H1 JRE300H1 JRE420H1"],
    ["AECERENTR", "TEP234H1 TEP432H1 CHE374H1"],
    ["AECERFORE", "MSE431H1 MIE304H1 APS440H1"],
    ["AECERGLOB", "APS420H1 APS530H1 POL208H1"],
    ["AECERMINR", "MIN120H1 MIN250H1 MIN330H1"],
    ["AECERMUST", "DMU111H1 ECE446H1 HMU111H1"],
    ["AECERCOM", "TEP320H1 TEP324H1 TEP449H1"],
    ["AECERLEAD", "TEP448H1 TEP449H1 TEP322H1"],
    ["AECERNUC", "CHE568H1 AER507H1"],
    ["AECERRRE", ""],
  ])("%s asks once about sharing degree credit", (id, courses) => {
    const rule = /no course counted for degree credit,? can be counted for more than one minor or certificate/i;
    const before = plan(id, courses);
    expect(before.get(rule).status).toBe("unknown");
    expect(before.percent).toBeLessThan(100);
    expect(plan(id, courses, [rule]).metClauses).toBe(before.metClauses + 1);
  });

  it.each([
    ["AEMINADVM", "MIE221H1 MIE564H1 TEP234H1 MIE243H1 AER525H1 MSE543H1"],
    ["AEMINENR", "CIV300H1 APS305H1 MIE311H1 MIE313H1 MIE515H1 MIE517H1"],
    ["AEMINENV", "CME259H1 CIV440H1 MIN330H1 MIN511H1 CHE565H1 CIV550H1"],
    ["AEMINNANO", "MSE219H1 ECE442H1 ECE335H1 ECE350H1 ECE427H1 MSE543H1"],
    ["AEMINRAM", "ECE311H1 ECE470H1 MIE243H1 MIE301H1 ECE410H1 MIE443H1"],
  ])("%s needs confirmation of the one-core-course maximum", (id, courses) => {
    const rule = /^Of the .*core course/;
    expect(plan(id, courses).get(rule).status).toBe("unknown");
    expect(plan(id, courses).percent).toBe(99);
    expect(plan(id, courses, [rule]).percent).toBe(100);
  });

  it("AECERMUST keeps the compulsory 0.00 row and shows the gap to 1.5 FCE", () => {
    const gap = /remaining 0.5 FCE/;
    const courses = "TMU130H1 TMU131H1";
    expect(plan("AECERMUST", courses, [gap]).get(/^DMU111H1/).status).toBe("unmet");
    const done = plan("AECERMUST", "DMU111H1 " + courses);
    expect(done.get(/^DMU111H1/)).toMatchObject({ status: "met", earnedCredits: 0 });
    expect(done.get(gap)).toMatchObject({ status: "unknown", requiredCredits: 0.5 });
    expect(done.earnedCredits).toBe(1);
  });

  it("AECERJEDI checks FASE affiliation among the three selected options", () => {
    const check = (middle: string) => plan("AECERJEDI", `WGS273H1 ${middle} HPS200H1`).get(/FASE affiliated/);
    expect(check("ESC203H1").status).toBe("met");
    expect(check("HPS202H1").status).toBe("unknown");
    expect(check("HPS202H1 ECE463H1").status).toBe("unknown");
  });

  it("AEMINBIO accepts MIE434H1 (formerly MIE343) once", () => {
    const base = "CHE353H1 CHE354H1 CHE450H1 BME330H1 ";
    expect(plan("AEMINBIO", base + "CHE462H1 MIE343H1").percent).toBe(100);
    expect(plan("AEMINBIO", base + "MIE434H1 MIE343H1").earnedCredits).toBe(2.5);
  });

  it("AEMINAIEN checks Engineering Science status once, only if ROB313H1 or ROB501H1 is needed", () => {
    const base = "APS360H1 ECE345H1 MIE369H1 ROB313H1 ROB501H1 ECE344H1";
    const rule = /may be only used towards/;
    for (const extra of ["", " CHE408H1", " MIE424H1"]) {
      expect(plan("AEMINAIEN", base + extra).percent).toBe(99);
      expect(plan("AEMINAIEN", base + extra, [rule]).percent).toBe(100);
    }
    expect(plan("AEMINAIEN", base + " CHE408H1 MIE424H1").percent).toBe(100);
  });

  it("AEMINRAM requires more than one course prefix among the six counted courses", () => {
    const check = (more: string) =>
      plan("AEMINRAM", "ECE311H1 ECE470H1 ECE345H1 ECE410H1 " + more).get(/same course prefix/);
    expect(check("APS360H1 MIE443H1").status).toBe("met");
    expect(check("ECE334H1 ECE431H1 MIE491Y1").status).not.toBe("met");
  });

  it("AEMINNANO needs three electives including two Advanced with an approved 1.0 FCE project", () => {
    const approval = /^One of: .*Thesis or Capstone/;
    const full = /second half of an approved 1.0 FCE/;
    const core = /^Of the .*Thesis and capstone are exempt/;
    const base = "MSE219H1 MIE498Y1 ECE350H1 ECE427H1 ";
    const courses = base + "MSE459H1";
    expect(plan("AEMINNANO", courses, [approval, core]).earnedCredits).toBe(2.5);
    expect(plan("AEMINNANO", courses, [approval, full, core]).percent).toBe(100);
    expect(plan("AEMINNANO", base + "ECE335H1", [approval, full, core]).percent).toBeLessThan(100);
  });
});

describe("Engineering conditions outside the selected courses", () => {
  it.each(["AEESCBASEL", "AEESCBASER", "AEESCBASEZ"])("%s keeps the CSC maximum even for unused courses", (id) => {
    const rule = /maximum of four .*Computer Science/;
    const courses = "CSC309H1 CSC311H1 CSC343H1 CSC384H1";
    expect(plan(id, courses + " CSC413H1").get(rule).status).toBe("unknown");
    expect(plan(id, courses, [rule]).get(rule).status).toBe("met");
  });

  it("AELMEBASC retains the 2.5-credit minimum load per term separately from elective counts", () => {
    const rule = /minimum required course load of 2.5 credits per term/;
    const other = [/Year 4: 2 CS/, /Year 4: 1 Free/];
    expect(plan("AELMEBASC", "", other).get(rule).status).toBe("unknown");
    expect(plan("AELMEBASC", "", [rule]).get(rule).status).toBe("met");
  });

  it("AEESCBASEV lists all three graduate courses with their approval condition", () => {
    const result = plan("AEESCBASEV", "CIV1535 CIV1538 CIV1536");
    const note = result.rows.find((r) => r.advisory && /1000-level.*approval/.test(r.text))!;
    expect(note.text).toContain("CIV1535 Transportation and Development");
    expect(note.text).toContain("CIV1538 Transportation Demand Analysis");
    expect(note.text).toContain("CIV1536 Modelling Transport Emissions");
    expect(result.earnedCredits).toBe(0);
  });

  it("AEMECBASC requires confirmation of the MIE422H1 or AER525H1 exclusion", () => {
    const rule = /may take only one of MIE422H1 .* or AER525H1/;
    expect(plan("AEMECBASC", "MIE422H1 AER525H1").get(rule).status).toBe("unknown");
    expect(plan("AEMECBASC", "MIE422H1", [rule]).get(rule).status).toBe("met");
  });
});
