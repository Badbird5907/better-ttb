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
    ["AECERJEDI", "WGS273H1 ESC203H1 HPS200H1", []],
    ["AECERPHEN", "APS470H1 HST209H1 CHE416H1", []],
    ["AECERMINR", "MIN120H1 MIN250H1 MIN330H1", [/^No course counted/]],
    ["AECERNUC", "CHE566H1 CHE568H1 AER507H1", [/^No course counted/]],
    ["AECERRRE", "CHE475H1 CIV544H1 FOR308H1", [/^No course counted/]],
  ] as const)("%s notes home approval for electives outside the approved list once", (id, courses, checks) => {
    const rule = "Students must secure approval from their home department before selecting any elective outside their departmental approved list.";
    const done = plan(id, courses, [...checks]);
    expect(done.rows.filter((c) => c.text.includes(rule)).map((c) => c.advisory)).toEqual([true]);
    expect(done.percent).toBe(100);
    expect(plan(id, courses.split(" ").slice(1).join(" "), [...checks]).percent).toBeLessThan(100);
  });

  it.each([
    ["AECERMUST", "DMU111H1 ECE446H1 HMU111H1", [/^No course counted/, /remaining 0.5 FCE/]],
    ["AEMINMUSP", "PMU299Y1 TMU130H1 ECE446H1 DMU313H1 HMU111H1", []],
  ] as const)("%s keeps FE/EXT and technical substitution approval in one note", (id, courses, checks) => {
    const done = plan(id, courses, [...checks]);
    const notes = done.rows.filter((c) => /Free Elective \(FE\)|Technical Elective Substitutions/.test(c.text));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.advisory).toBe(true);
    expect(notes[0]!.text).toContain("only eligible for Free Elective (FE) or Extra course status (EXT)");
    expect(notes[0]!.text).toMatch(/ECE446 .*Technical Elective Substitutions \(TES\).*approval of the student's home department/);
    expect(done.rows.some((c) => c.advisory && c.text.includes("final list of MUS electives eligible"))).toBe(true);
    expect(done.percent).toBe(100);
    expect(plan(id, courses.split(" ").slice(1).join(" "), [...checks]).percent).toBeLessThan(100);
  });

  it("keeps the AECERJEDI petition and AEMINAIEN Robotics overlap advice", () => {
    const notes = (id: string) => plan(id).rows.filter((c) => c.advisory).map((c) => c.text).join(" ");
    expect(notes("AECERJEDI")).toContain("count toward the certificate on a case-by-case basis");
    expect(notes("AEMINAIEN")).toContain("Robotics Major will have to take additional courses");
    expect(notes("AECERPHEN")).not.toContain("case-by-case");
  });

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
    ["AECERBUS", "CHE374H1 JRE300H1 JRE420H1"],
    ["AECERENTR", "TEP234H1 TEP432H1 CHE249H1"],
  ])("%s requires a separate transcript confirmation even with no shared courses", (id, courses) => {
    const sharing = /^No course counted for degree credit/;
    const transcript = /only receive credit on their transcript for one of .*Engineering Business Minor/;
    const before = plan(id, courses, [sharing]);
    expect(before.get(transcript).status).toBe("unknown");
    expect(before.earnedCredits).toBe(1.5);
    expect(before.percent).toBe(99);
    expect(plan(id, courses, [transcript]).percent).toBe(99);
    expect(plan(id, courses, [sharing, transcript]).percent).toBe(100);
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
    expect(check("HPS202H1 TEP440H1").status).toBe("met");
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
    const electives = /^Three electives including two Advanced/;
    // Confirming the project rows alone does not identify a substitute for
    // the elective they hold. The student can confirm the electives too.
    expect(plan("AEMINNANO", courses, [approval, full, core]).percent).toBeLessThan(100);
    expect(plan("AEMINNANO", courses, [approval, full, core, electives]).percent).toBe(100);
    expect(plan("AEMINNANO", base + "ECE335H1", [approval, full, core]).percent).toBeLessThan(100);
    const checked = plan("AEMINNANO", base + "ECE442H1", [approval, full, core]);
    expect(checked.get(approval).matchedCourses).toEqual(["ECE442H1"]);
    expect(checked.percent).toBeLessThan(100);
    expect(plan("AEMINNANO", base + "ECE442H1", [approval, full, core, electives]).percent).toBe(100);
    // Without the full project, four courses still need two from Advanced.
    const ordinary = "MSE219H1 ECE442H1 BME346H1 ECE330H1 CHE562H1 ";
    expect(plan("AEMINNANO", ordinary + "CHM338H1", [core]).percent).toBe(100);
    expect(plan("AEMINNANO", ordinary + "ECE335H1", [core]).percent).toBeLessThan(100);
  });
});

describe("Engineering conditions outside the selected courses", () => {
  it.each(["AEESCBASEL", "AEESCBASER", "AEESCBASEZ"])("%s keeps the CSC maximum even for unused courses", (id) => {
    const rule = /maximum of four .*Computer Science/;
    const courses = "CSC384H1 CSC401H1 CSC412H1 CSC413H1";
    const over = plan(id, courses + " CSC485H1");
    expect(over.get(rule).status).toBe("unknown");
    // The listed CSC options still contribute to the regular elective targets.
    const counted = Object.values(over.clauses).flatMap((c) => c.matchedCourses);
    expect(counted.length).toBeGreaterThanOrEqual(3);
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

describe("Engineering elective alternatives", () => {
  it("AEESCBASEP counts JPE395H1 (formerly PHY395H1) just once across the two lists", () => {
    const base = "APM346H1 PHY427H1 ECE358H1 ECE318H1 ECE350H1 PHY450H1 PHY452H1 PHY454H1 ";
    const credits = (extra: string) => {
      const done = plan("AEESCBASEP", base + extra);
      return done.get(/^Three .*Group A/).earnedCredits + done.get(/^Two .*Groups A or B/).earnedCredits;
    };
    expect(credits("PHY395H1 JPE395H1")).toBe(2);
    expect(credits("PHY395H1 APS360H1")).toBe(2.5);
    expect(credits("JPE395H1 APS360H1")).toBe(2.5);
  });

  it("AEESCBASEP accepts Year 3 substitutions in Group A, once per completed course", () => {
    const base = "APM346H1 ECE318H1 ECE350H1 PHY452H1 PHY454H1 PHY456H1 PHY484H1 PHY485H1";
    const group = /^Three .*Group A/;
    for (const code of ["MAT334H1", "MAT389H1"]) {
      const done = plan("AEESCBASEP", base + " " + code);
      expect(done.get(group).status).toBe("met");
      expect(done.get(/^At least one of/).status).toBe("met");
      expect(done.get(/^Two .*Groups A or B/).status).toBe("met");
    }
    expect(plan("AEESCBASEP", base).get(group).status).not.toBe("met");
  });

  it("AEESCBASEF pairs the half-year thesis with a fifth technical elective", () => {
    const electives = " APS360H1 MIE365H1 STA410H1 ECE421H1";
    const thesis = /^ESC499Y1/;
    const four = plan("AEESCBASEF", "ESC499H1" + electives);
    expect(four.earnedCredits).toBe(2.5);
    expect([four.get(thesis).status, four.get(/^Four .*Technical/).status].sort()).toEqual(["met", "partial"]);
    const done = plan("AEESCBASEF", "ESC499H1 CSC343H1" + electives);
    expect(done.get(thesis)).toMatchObject({ status: "met", earnedCredits: 1 });
    expect(done.get(/^Four .*Technical/).status).toBe("met");
    expect(done.earnedCredits).toBe(3);
    expect(plan("AEESCBASEF", "ESC499Y1" + electives).earnedCredits).toBe(3);
    const renamed = "ESC499H1 APS360H1 MIE365H1 STA410H1 RSM434H1 RSM412H1";
    expect(plan("AEESCBASEF", renamed).earnedCredits).toBe(2.5);
  });

  it.each(["ESC472H1 AER336H1", "BME498Y1"])("AEESCBASER pairs a half thesis with an extra elective beside %s", (capstone) => {
    const base = capstone + " ESC499H1 ECE444H1 ECE454H1 APS360H1";
    const thesis = /^ESC499Y1/;
    const other = /^Two .*ECE Electives/;
    const done = plan("AEESCBASER", base + " CHE374H1 ECE568H1");
    expect(done.get(thesis)).toMatchObject({ status: "met", earnedCredits: 1 });
    expect(done.get(other)).toMatchObject({ status: "met", earnedCredits: 2.5 });
    const short = plan("AEESCBASER", base + " CHE374H1");
    expect([short.get(thesis).status, short.get(other).status]).not.toEqual(["met", "met"]);
  });

  it("AEESCBASEJ needs CIV401H1 or a fourth technical elective, never the Year 3 trigger alone", () => {
    const base = "CIV301H1 CHE451H1 CHE565H1 MIE516H1";
    const slot = /^CIV401H1:/;
    expect(plan("AEESCBASEJ", "CIV301H1").earnedCredits).toBe(0);
    expect(plan("AEESCBASEJ", base).get(slot).earnedCredits).toBe(0);
    for (const code of ["CIV401H1", "ECE526H1"]) {
      const done = plan("AEESCBASEJ", base + " " + code);
      expect(done.get(slot)).toMatchObject({ status: "met", matchedCourses: [code] });
      expect(done.get(/^Three .*Technical Electives/).status).toBe("met");
      expect(done.get(/^Confirm .*cohort/).status).toBe("unknown");
      expect(done.earnedCredits).toBe(2);
    }
  });

  it("AEESCBASER checks the additional ECE elective in place of CHE374H1", () => {
    const base = "ECE427H1 ECE444H1 ECE454H1 AER336H1 ESC472H1 ESC499Y1 ";
    const slot = /^CHE374H1:/;
    for (const extra of ["CHE374H1", "ECE568H1", "CHE374H1 ECE568H1"]) {
      const done = plan("AEESCBASER", base + extra);
      expect(done.get(slot)).toMatchObject({ status: "met", earnedCredits: 0.5 });
      expect(done.get(/^Two .*ECE Electives/).status).toBe("met");
      expect(done.get(/^Confirm .*cohort/).status).toBe("unknown");
      expect(done.earnedCredits).toBe(4);
    }
    // An elective in this slot leaves the elective list short.
    const short = plan("AEESCBASER", base);
    expect(short.earnedCredits).toBe(3.5);
    expect([short.get(slot).status, short.get(/^Two .*ECE Electives/).status]).not.toEqual(["met", "met"]);
  });

  it("AEESCBASEA accepts a Winter Engineering technical elective and keeps the prerequisite check", () => {
    const base = "AER407H1 AER506H1 AER525H1 AER406H1 ESC499H1 ECE314H1 AER372H1 ";
    const done = plan("AEESCBASEA", base + "ECE463H1");
    expect(done.get(/^Fall:/)).toMatchObject({ status: "met", earnedCredits: 3 });
    expect(done.get(/any 400 or 500 level/).status).toBe("unknown");
    for (const code of ["ECE311H1", "APM466H1", "HPS400H1"])
      expect(plan("AEESCBASEA", base + code).get(/^Fall:/).status).toBe("partial");
  });

  it.each([
    ["AECPEBASC", "ECE344H1 ECE345H1 ECE361H1 ECE302H1 ECE419H1 ECE421H1 ECE316H1 ECE367H1 ECE454H1 ECE552H1 ECE444H1 ECE461H1", "ECE568H1"],
    ["AEELEBASC", "ECE314H1 ECE331H1 ECE335H1 ECE302H1 ECE430H1 ECE437H1 ECE311H1 ECE410H1 ECE367H1 ECE330H1 ECE412H1 ECE345H1", "ECE470H1"],
  ])("%s can use a spare ECE course for the free elective", (id, base, spare) => {
    const done = plan(id, base + " " + spare);
    const rules = [/^BREADTH/, /^DEPTH/, /^MATH/, /^TECHNICAL/, /^FREE/];
    for (const rule of rules) expect(done.get(rule).status).toBe("met");
    expect(done.earnedCredits).toBe(6.5);
    expect(plan(id, base).get(/^FREE/).status).not.toBe("met");
  });
});

describe("AEMECBASC fourth-year cohorts", () => {
  const design = /^Engineering design courses marked with an asterisk/;
  const other = /^Three other technical electives/;
  const path = /^Old curriculum:/;
  const four = "MIE410H1 MIE441H1 MIE402H1 MIE438H1";
  const old = "MIE491Y1 MIE404H1 MIE515H1";
  const requirements = (courses: string) => {
    const done = plan("AEMECBASC", courses);
    return [design, other, path].map((rule) => done.get(rule).status);
  };

  it("requires at least one starred design elective in either cohort", () => {
    const ordinary = "MIE402H1 MIE438H1 MIE369H1 MIE469H1 MIE517H1";
    for (const core of ["", old]) {
      expect(plan("AEMECBASC", ordinary + " " + core).get(design).status).toBe("unmet");
      expect(plan("AEMECBASC", four + " " + core).get(design).status).toBe("met");
    }
  });

  it("checks five technical electives or four alongside the old capstone and two streams", () => {
    const met = ["met", "met", "met"];
    expect(requirements(four + " MIE369H1 MIE491Y1")).toEqual(met);
    expect(requirements(four + " MIE491Y1")).not.toEqual(met);
    expect(requirements(four + " " + old)).toEqual(met);
    expect(requirements("MIE410H1 MIE441H1 MIE402H1 " + old)).not.toEqual(met);
    expect(requirements(four + " MIE491Y1 MIE439H1 MIE458H1")).not.toEqual(met);
    expect(plan("AEMECBASC", four + " " + old).get(/^Confirm your cohort/).status).toBe("unknown");
  });
});
