import { readFileSync } from "node:fs";
import { evaluateProgram, type DegreeProgram, type ProgramCatalog } from "@better-ttb/shared";
import { expect, it } from "vitest";
import { resolveUtscCoops, utscRequirements } from "../../../../tools/campus-utsc";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../public/programs/utsc.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const p = catalog.programs.find(p => p.id === id);
  if (!p?.completion) throw new Error("Missing program " + id);
  return p;
}

function rules(p: DegreeProgram) {
  return p.completion!.sections.flatMap((section, i) => section.clauses
    .map((row, j) => ({ ...row, key: i + "." + j })).filter(row => !row.advisory));
}

function progress(p: DegreeProgram, courses: string, ticks: string[] = []) {
  const completed = Object.fromEntries(courses.split(/\s+/).filter(Boolean).map(code => [code, null]));
  return evaluateProgram(p, completed, new Set(ticks));
}

function manualKeys(p: DegreeProgram) {
  return rules(p).filter(c => c.req?.kind === "text").map(c => c.key);
}

it("reaches each UTSC total exactly once and leaves unstated totals unset", () => {
  const unstated = [];
  for (const p of catalog.programs) {
    const rows = rules(p);
    const total = p.completion!.totalCredits;
    if (total === null) {
      unstated.push(p.id);
      continue;
    }
    expect(rows.reduce((n, c) => n + (c.credits ?? 0), 0), p.id).toBe(total);
    const keys = rows.map(c => c.key);
    expect(progress(p, "", keys), p.id).toMatchObject({ percent: 100, earnedCredits: total });
    expect(progress(p, "").earnedCredits, p.id).toBe(0);
    for (const row of rows.filter(c => c.req?.kind === "text" && c.credits)) {
      const without = progress(p, "", keys.filter(k => k !== row.key));
      expect(without.earnedCredits, p.id + " " + row.key).toBe(total - row.credits!);
      expect(without.clauses[row.key]?.status).toBe("unknown");
    }
  }
  expect(unstated.sort()).toEqual(["SCCER1010", "SCMIN0571"]);
});

it("inherits the matching academic requirements and total on every linked co-op page", () => {
  const linked = catalog.programs.filter(p => p.name.startsWith("Co-op ") &&
    p.completion?.sections.some(s => s.clauses.some(c => /complete the program requirements as described in/i.test(c.text))));
  expect(linked.length).toBeGreaterThan(50);
  for (const p of linked) {
    const regular = catalog.programs.find(q => q.name === p.name.slice(6) && q.degree === p.degree)!.completion!;
    expect(p.completion!.sections.slice(0, regular.sections.length), p.id).toEqual(regular.sections);
    expect(p.completion!.totalCredits, p.id).toBe(regular.totalCredits);
  }
});

it.each([
  ["SCMAJ0361", [2.5]], ["SCMAJ0616", [4]], ["SCMAJ1160", [2]], ["SCSPE1160", [4]],
  ["SCMAJ15912", [1, 5]], ["SCMIN1591", [0.5, 2]], ["SCMAJ1780", [6]], ["SCSPE17806", [10]],
  ["SCMAJ2540", [4.5]], ["SCMIN2540A", [2]], ["SCSPE0506", [1]], ["SCSPE1013", [0.5]],
  ["SCMIN2150", [3]], ["SCSPE1180", [0.5, 6]], ["SCSPE1190", [0.5, 6]], ["SCSPE2431J", [2]],
  ["SCSPE25406", [1]], ["SCSPEMIT", [1, 0.5]], ["SCMAJ0652", []], ["SCSPE0652", []],
] as const)("%s counts manual coursework once, excluding distributions, caps and prerequisites", (id, expected) => {
  const p = program(id);
  const parsed = { ...p, completion: utscRequirements(p.completion!.rawHtml) };
  const credits = rules(parsed).filter(c => c.req?.kind === "text" && c.credits).map(c => c.credits);
  expect(credits).toEqual(expected);
  expect(progress(parsed, "", manualKeys(parsed)).earnedCredits).toBe(expected.reduce<number>((a, b) => a + b, 0));
});

it("SCMIN1160 awards one credit for confirming both B-level groups and still requires C-level courses", () => {
  const p = program("SCMIN1160");
  const courses = "PSYA01H3 PSYA02H3 PSYB70H3 STAB22H3 PSYB10H3 PSYB51H3 PSYC12H3 PSYC50H3";
  expect(progress(p, courses)).toMatchObject({ earnedCredits: 3, metClauses: 5 });
  expect(progress(p, courses, manualKeys(p))).toMatchObject({ earnedCredits: 4, percent: 100 });
  expect(progress(p, courses.replace("PSYC50H3", "PSYB55H3"), manualKeys(p)).earnedCredits).toBe(3.5);
});

it("SCSPE2540 requires verified Arts components, separate language credit and independent level checks", () => {
  const coop = program("SCSPE2540");
  const arts = program("SCSPE2540A");
  function resolve(...sources: DegreeProgram[]) {
    const p = { ...coop, completion: utscRequirements(coop.completion!.rawHtml) };
    resolveUtscCoops([p, ...sources]);
    return p;
  }
  const science = program("SCSPE2540B");
  const changed = { ...arts, completion: utscRequirements(arts.completion!.rawHtml.replace("6.0 credits", "5.0 credits")) };
  const courses = "IDSA01H3 MGEA02H3 MGEA06H3 EESA01H3 IDSB01H3 IDSB02H3 IDSB04H3 IDSB06H3 IDSB07H3 POLB90H3 " +
    "IDSC04H3 STAB23H3 POLC78H3 AFSA01H3 ANTB20H3 ANTC10H3 ANTC34H3 IDSC12H3 IDSC14H3 MGEB32H3 MGEC81H3 " +
    "IDSD10H3 IDSC07H3 IDSC20H3 IDSD07H3 IDSC01H3 IDSD01Y3 LGGA10H3 LGGA12H3 COPB30H3 COPB33H3";
  for (const p of [resolve(science), resolve(changed), resolve(arts, arts)]) {
    expect(progress(p, courses, manualKeys(p)).earnedCredits).toBe(2.5);
  }
  const p = resolve(science, arts);
  const checked = manualKeys(p);
  const level = rules(p).find(c => c.text.includes("4.0 credits of which"))!;
  expect(progress(p, courses, checked)).toMatchObject({ earnedCredits: 15, percent: 99 });
  expect(progress(p, "IDSC01H3 IDSD01Y3", checked).clauses[level.key]?.status).toBe("partial");
  expect(progress(p, courses, checked).clauses[level.key]?.status).toBe("unknown");
  expect(progress(p, courses, [...checked, level.key]).percent).toBe(100);
  expect(progress(p, courses, [checked[0]!]).earnedCredits).toBe(14);
});

const coopCourses = " COPB50H3 COPB54H3 COPB55H3 COPC98H3 COPC99H3 COPC01H3 COPC02H3 COPC03H3";

it.each(["SCMAJ1762", "SCMAJ1762C"])("%s asks for physics only on the two starred choices", id => {
  const p = program(id);
  const core = "BIOA01H3 BIOA02H3 CHMA10H3 CHMA11H3 MATA29H3 MATA35H3 BIOB10H3 BIOB11H3 BIOB12H3 BIOC12H3 BIOC13H3 BIOC23H3 CHMB16H3 CHMB41H3 CHMB42H3 CHMC47H3 BIOD12H3" +
    (id.endsWith("C") ? coopCourses : "");
  const checks = manualKeys(p);
  const option = rules(p).find(c => c.courses.includes("CHMB20H3"))!;
  expect(JSON.stringify(option.req)).toContain("PHYA10H3 or PHYA11H3");
  for (const trigger of ["CHMB20H3", "CHMB23H3"]) {
    const courses = core + " " + trigger;
    expect(progress(p, courses, checks).percent).toBeLessThan(100);
    for (const physics of ["PHYA10H3", "PHYA11H3"]) {
      expect(progress(p, courses + " " + physics, [...checks, option.key])).toMatchObject({ earnedCredits: 9, percent: 100 });
      expect(progress(p, core + " " + physics, checks).earnedCredits).toBe(8.5);
    }
  }
  expect(progress(p, core + " CHMB31H3", checks).percent).toBe(100);
  expect(progress(p, core + " CHMB20H3 CHMB31H3", checks).percent).toBe(100);
});

it.each(["SCMAJ1376", "SCMAJ1376C"])("%s keeps supplementary math outside the 2.5-credit chemistry selection", id => {
  const p = program(id);
  const math = rules(p).find(c => c.text.includes("will need to be taken in addition"))!;
  expect(math.req).toMatchObject({ kind: "text", text: expect.stringContaining("MATA23H3 and MATB41H3") });
  expect(math.credits).toBeNull();
  const core = "CHMA10H3 CHMA11H3 MATA30H3 MATA36H3 PHYA10H3 PHYA21H3 CHMB16H3 CHMB23H3 CHMB31H3 CHMB41H3 CHMB42H3 CHMB62H3 CHMC11H3 CHMC42H3 CHMC16H3 CHMD69H3" +
    (id.endsWith("C") ? coopCourses : "");
  for (const trigger of ["CHMC20H3", "CHMC21H3"]) {
    const courses = core + " " + trigger;
    expect(progress(p, courses, manualKeys(p).filter(k => k !== math.key)).percent).toBeLessThan(100);
    expect(progress(p, courses + " MATA23H3 MATB41H3", manualKeys(p))).toMatchObject({ earnedCredits: 8.5, percent: 100 });
  }
  expect(progress(p, core + " CHMC47H3", manualKeys(p)).percent).toBe(100);
});

it("SCMINAGS retains both combination limits and keeps each major's instructions together", () => {
  const p = program("SCMINAGS");
  const courses = "BIOA01H3 STAB22H3 HLTA02H3 HLTA03H3 HLTA20H3 HLTB15H3 HLTB16H3 HLTB22H3 HLTB27H3 HLTB41H3 HLTB33H3 HLTB40H3 HLTC27H3 HLTC25H3 HLTC04H3 HLTC16H3 HLTD07H3 HLTB24H3 HLTC22H3 HLTC42H3 HLTC43H3";
  const major = program("SCMAJ2086H");
  const used = Object.values(progress(major, courses).clauses).flatMap(c => c.matchedCourses);
  const shared = Object.values(progress(p, courses).clauses).flatMap(c => c.matchedCourses).filter(code => used.includes(code));
  expect(shared).toHaveLength(5);
  const checks = rules(p).filter(c => c.req?.kind === "text");
  expect(checks.filter(c => /Health Policy: (Must complete|May apply)/.test(c.text))).toHaveLength(2);
  expect(checks.some(c => /Population Health may apply/.test(c.text))).toBe(true);
  for (const limit of ["12.0 distinct credits", "no more than 2.0 credits"]) {
    const row = checks.find(c => c.text.includes(limit))!;
    expect(row.text).toMatch(/Health Policy.*Population Health/);
    expect(row.credits).toBeNull();
    expect(progress(p, courses, manualKeys(p).filter(k => k !== row.key)).percent).toBeLessThan(100);
  }
  const standalone = "HLTA02H3 HLTA03H3 HLTA20H3 HLTB24H3 HLTB40H3 HLTB41H3 HLTC22H3 HLTC19H3 HLTC42H3";
  expect(progress(p, standalone, manualKeys(p))).toMatchObject({ earnedCredits: 4.5, percent: 100 });
});

it("SCSPEMIT checks continuing enrolment and CGPA separately from grades, track and ensemble credits", () => {
  const p = program("SCSPEMIT");
  const courses = "MUZA80H3 MUZA81H3 VPAA10H3 MUZA60H3 MUZA61H3 MUZB80H3 MUZB40H3 MUZB41H3 MUZB60H3 MBTB13H3 MBTB41H3 MBTB50H3 MBTC62H3 MBTC63H3 MBTB30H3 MBTB51H3 MBTB11H3 MBTC60H3 MBTC66H3 MBTC52H3 MBTC98H3 MBTC67H3 MBTC68H3 MBTC74H3 MBTD99H3 MUZB81H3 MUZC41H3 MUZC21H3 MUZC43H3 MUZC42H3 MUZD80H3";
  for (const condition of ["full-time basis", "2.0 or higher to remain", "minimum grade of 60%", "cannot switch tracks"]) {
    const row = rules(p).find(c => c.text.includes(condition))!;
    expect(row.credits).toBeNull();
    const rest = manualKeys(p).filter(k => k !== row.key);
    expect(progress(p, courses, rest)).toMatchObject({ earnedCredits: 15.5, percent: 99 });
  }
  expect(progress(p, courses, manualKeys(p)).percent).toBe(100);
  expect(progress(p, courses.replace("MBTC63H3", "MBTC72H3"), manualKeys(p)).percent).toBeLessThan(100);
});

it("SCMIN2088 offers fine arts for just half a credit and keeps the general starred-course approval", () => {
  const p = program("SCMIN2088");
  const core = "HLTB50H3 HLTC55H3 PHLB09H3 ENGA02H3 ANTC24H3 ANTD10H3 ";
  const ordinary = core + "ANTB01H3 ENGB12H3";
  const general = rules(p).find(c => c.text.includes("indicated by an asterisk"))!.key;
  const slot = rules(p).find(c => c.text.includes("for-credit fine arts"))!;
  expect(progress(p, ordinary).percent).toBeLessThan(100);
  expect(progress(p, ordinary, [general]).percent).toBe(100);
  expect(progress(p, core + "VPSA62H3 VPSA63H3", [general, slot.key]).earnedCredits).toBe(3.5);
  for (const option of ["VPSA62H3", "HLTB30H3", "HLTD01H3", "HLTD71Y3", "CLTB03H3", "CTLB03H3"]) {
    const courses = core + "ANTB01H3 " + option;
    expect(progress(p, courses, [general]).earnedCredits, option).toBe(3.5);
    expect(progress(p, courses, [general, slot.key]), option).toMatchObject({ earnedCredits: 4, percent: 100 });
  }
  expect(progress(p, core + "MUZC02H3 VPMC02H3", [general]).earnedCredits).toBe(3.5);
  for (const name of ["MUZC02H3", "VPMC02H3"]) {
    expect(progress(p, core + name + " ANTB01H3", [general]).percent).toBe(100);
    expect(progress(p, core + name + " VPSA62H3", [general, slot.key]).percent).toBe(100);
  }
  const detail = JSON.stringify(slot.req);
  expect(detail).toContain("CTLB03H3 or CLTB03H3");
  expect(detail).toContain("Permission to count");
  expect(detail).toContain("case-by-case");
  expect(progress(p, core + "ANTB01H3", [general]).earnedCredits).toBe(3.5);
});
