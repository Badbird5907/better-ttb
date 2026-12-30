import { evaluateProgram, type DegreeProgram } from "@better-ttb/shared";
import { afterEach, expect, it, vi } from "vitest";

import { migrateDegreePlanState, useDegreePlanStore } from "@/stores/degree";
import { campusPrograms, type CampusRecord } from "../../../../../tools/campus-calendar";
import {
  CURRENT_CALENDAR, focusCodes, programCatalogKey, programEdition, programInYear, programKey, programYear,
} from "./calendar";
import { buildProgramIndex, filterPrograms } from "./filter";
import { loadProgramCatalog, resetProgramCatalogCache } from "./use-programs";

function record(code: string, name: string, value: string, note = ""): CampusRecord {
  return {
    drupal_internal__nid: 1, field_post_code: code, title: name + " - " + code, changed: "",
    path: { alias: "/program/" + code.toLowerCase() },
    field_completion_req: { value }, field_program_note: { value: note },
  };
}

function pair(page: CampusRecord) {
  const programs = campusPrograms("utm", page);
  expect(programs).toHaveLength(2);
  return [programs[0]!, programs[1]!] as const;
}

function progress(p: DegreeProgram, codes: string[]) {
  return evaluateProgram(p, Object.fromEntries(codes.map(code => [code, null])), new Set());
}

const earlier = "<p><strong>For students entering the program in 2026-2027 (and earlier):</strong></p>";
const later = "<p><strong>For students entering the program in 2027-2028 (and beyond):</strong></p>";
const calculus = "[(MAT132H5 or MAT135H5 or MAT137H5 or MAT157H5) and (MAT134H5 or MAT136H5 or MAT139H5 or MAT159H5)] or MAT137Y5 or MAT157Y5";
const newCalculus = "(MAT137H5 or MAT157H5) and (MAT139H5 or MAT159H5)";
const intro = "(CSC108H5 and MAT102H5) or CSC110Y5";

it("checks both complete ERMAJ1540 transcripts against their own calculus and shared upper years", () => {
  const [old, next] = pair(record("ERMAJ1540", "Applied Statistics - Major (Science)", `
    <p>7.5 - 8.0 credits are required.</p><p><strong>First Year:</strong></p>
    ${earlier}<ol><li>CSC108H5</li><li>MAT102H5</li><li>${calculus}</li>
    <li>MAT223H5 or MAT240H5</li><li>ISP100H5</li></ol>
    ${later}<ol><li>${intro}</li><li>${newCalculus}</li><li>MAT223H5 or MAT240H5</li><li>ISP100H5</li></ol>
    <p><strong>Second Year:</strong></p><ol><li>MAT232H5 or MAT233H5 or MAT257Y5</li>
    <li>STA256H5 and STA258H5 and STA260H5</li></ol>
    <p><strong>Higher Years:</strong></p><ol><li>STA302H5 and STA304H5 and STA305H5</li>
    <li>1.0 credit from any 300/400 level STA course or CSC322H5 or CSC311H5</li></ol>`));
  const common = "MAT223H5 ISP100H5 MAT232H5 STA256H5 STA258H5 STA260H5 STA302H5 STA304H5 STA305H5 STA312H5 STA313H5".split(" ");
  const before = [...common, "CSC108H5", "MAT102H5", "MAT135H5", "MAT136H5"];
  const after = [...common, "CSC110Y5", "MAT137H5", "MAT139H5"];
  expect(progress(old, before)).toMatchObject({ metClauses: 9, totalClauses: 9, earnedCredits: 7.5 });
  expect(progress(next, after)).toMatchObject({ metClauses: 8, totalClauses: 8, earnedCredits: 7.5 });
  expect(progress(old, after).metClauses).toBe(7);
  expect(progress(next, before).metClauses).toBe(7);
  expect(old.courseCodes).not.toContain("CSC110Y5");
  expect(next.courseCodes).not.toContain("MAT135H5");
  for (const p of [old, next]) {
    const rows = p.completion!.sections.flatMap(s => s.clauses);
    expect(rows.filter(c => c.advisory && c.text.includes("separate entry"))).toHaveLength(1);
    expect(rows.some(c => c.text.includes("not counted"))).toBe(false);
    expect(p.completion!.rawHtml.match(/For students/g)).toHaveLength(1);
  }
});

const csYear = (math: string) => `<ol><li>${intro}</li><li>CSC148H5 or CSC111H5</li><li>ISP100H5</li><li>${math}</li></ol>`;
const cs = record("ERMAJ1688", "Computer Science - Major (Science)", `
  <p>7.5-8.5 credits are required.</p><p><strong>First Year:</strong></p>
  <p><strong>For students entering the program in 2026-27 (and earlier):</strong></p>
  ${csYear(calculus + " or MAT233H5")}
  <p><strong>For students entering the program in 2027-28 (and beyond):</strong></p>
  ${csYear(newCalculus)}
  <p><em>All students have the same upper year requirements:</em></p>
  <p><strong>Second Year:</strong></p><ol><li>CSC207H5 and CSC236H5</li>
  <li>1.0 credit from the following: CSC209H5 or CSC258H5 or CSC263H5</li>
  <li>MAT223H5 or MAT240H5</li><li>STA246H5 or STA256H5 or ECO227Y5</li></ol>
  <p><strong>Higher Years:</strong></p><ol><li>Additional 2.0 credits from any 300/400 level CSC course or GGR335H5 or GGR337H5 or GGR437H5 or LIN340H5 or LIN341H5, of which 1.0 must be at the 400 level courses and at least 0.5 credit must come from CSC369H5 or CSC311H5 or CSC338H5 or CSC347H5 or CSC376H5 or LIN340H5 or LIN341H5. No more than 0.5 credit of GGR or LIN courses may count to this requirement.</li></ol>
  <p><strong>Notes:</strong></p><p>1. In addition to the course requirements above, students must complete an integrative learning experience. This requirement may be met by participating in the UTM Co-op Internship Program (UTMCIP)* or by completing one of the following half-courses: CSC318H5, CSC367H5, CSC375H5, CSC376H5, CSC409H5, CSC420H5, CSC427H5, CSC477H5, CSC490H5.</p>`);

it("accepts the narrower ERMAJ1688 calculus options under either set, and the older options only before 2027", () => {
  const [old, next] = pair(cs);
  const common = "CSC108H5 MAT102H5 CSC148H5 ISP100H5 CSC207H5 CSC236H5 CSC209H5 CSC258H5 MAT223H5 STA256H5 CSC311H5 CSC363H5 CSC409H5 CSC413H5 CSC318H5".split(" ");
  const before = [...common, "MAT135H5", "MAT136H5"];
  const after = [...common, "MAT137H5", "MAT139H5"];
  const complete = { metClauses: 10, totalClauses: 10, earnedCredits: 8.5 };
  expect(progress(old, before)).toMatchObject(complete);
  expect(progress(next, before).metClauses).toBe(9);
  expect(progress(next, after)).toMatchObject(complete);
  expect(progress(old, after)).toMatchObject(complete);
  for (const p of [old, next]) expect(progress(p, after.filter(code => code !== "CSC207H5")).metClauses).toBe(9);
});

it("keeps the ERMAJ2512 second year lists separate and the closing restriction in both", () => {
  const [old, next] = pair(record("ERMAJ2512", "Mathematical Sciences - Major: Applied Mathematics (Science)", `
    <p><strong><em>For students entering the program in 2026-2027 (and earlier)</em>:</strong></p>
    <p>First Year:</p><ol><li>MAT102H5</li></ol><p>Second Year:</p><ol><li>MAT232H5</li></ol>
    <p><i><strong>For students entering the program in 2027-2028 (and beyond):</strong></i></p>
    <p>First Year:</p><ol><li>MAT102H5</li></ol><p>Second Year:</p><ol><li>MAT237H5 and MAT239H5</li></ol>
    <p>Students cannot be simultaneously enrolled in or complete both the Mathematical Sciences – Major: Mathematics (ERMAJ2511) and the Mathematical Sciences – Major: Applied Mathematics (ERMAJ2512) programs.</p>`));
  expect(old.courseCodes).toEqual(["MAT102H5", "MAT232H5"]);
  expect(next.courseCodes).toEqual(["MAT102H5", "MAT237H5", "MAT239H5"]);
  for (const p of [old, next]) expect(p.completion!.rawHtml).toContain("simultaneously enrolled");
});

it("splits ERMIN1540 inline paragraphs and preserves the shared higher years", () => {
  const [old, next] = pair(record("ERMIN1540", "Applied Statistics - Minor (Science)", `
    <p><strong>For students entering the program in 2026-2027 (and earlier</strong>):</p>
    <p><strong>First Year: </strong> MAT133Y5 or ${calculus}</p>${later}
    <p><strong>First Year: </strong> MAT133Y5 or [(MAT132H5 or MAT135H5) and (MAT134H5 or MAT136H5)]</p>
    <p><strong>Higher Years:</strong></p><ol><li>STA256H5 and STA258H5 and STA260H5</li></ol>`));
  expect(old.courseCodes).toContain("MAT137Y5");
  expect(next.courseCodes).not.toContain("MAT137Y5");
  for (const p of [old, next]) expect(p.courseCodes).toContain("STA260H5");
});

it("names ERSPE1038 by UTM admission and the later CMP1 category after the same session", () => {
  const [old, next] = pair(record("ERSPE1038", "Information Security - Specialist (Science)", `
    <p>For students admitted to UTM in the Fall/Winter 2025/2026 session (or earlier):</p>
    <ol><li>CSC108H5 and CSC148H5 and ISP100H5</li><li>MAT102H5</li></ol>
    <p>For students admitted to UTM in the Year 1 Computer Science (CMP1) admission category after Fall/Winter 2025/2026:</p>
    <ol><li>CSC110Y5 and CSC111H5</li><li>ISP100H5</li></ol>
    <p>All students have the same upper year requirements:</p><p>Second Year:</p><ol><li>CSC207H5</li></ol>`));
  expect(old.name).toContain("admitted to UTM in Fall/Winter 2025-26 or earlier");
  expect(next.name).toContain("admitted to UTM in CMP1 after Fall/Winter 2025-26");
  expect(next.id).toBe("ERSPE1038-ENTRY2026");
  expect(old.courseCodes).toEqual(["CSC108H5", "CSC148H5", "CSC207H5", "ISP100H5", "MAT102H5"]);
  expect(next.courseCodes).toEqual(["CSC110Y5", "CSC111H5", "CSC207H5", "ISP100H5"]);
});

it.each(["unknown", "third"])("keeps the full ERMAJ1540 page and flags an %s entry heading", kind => {
  const second = kind === "unknown" ? later.replace("and beyond", "different entry rules") : later;
  const third = kind === "third" ? later.replace("2027-2028", "2028-2029") + "<ol><li>MAT102H5</li></ol>" : "";
  const raw = earlier + "<ol><li>CSC108H5</li></ol>" + second + "<ol><li>CSC110Y5</li></ol>" + third;
  const warn = vi.fn();
  const entries = campusPrograms("utm", record("ERMAJ1540", "Applied Statistics - Major (Science)", raw), warn);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("/program/ermaj1540"));
  expect(entries).toHaveLength(1);
  expect(entries[0]!.completion!.rawHtml).toBe(raw);
  expect(entries[0]!.courseCodes).toEqual(kind === "third" ? ["CSC108H5", "CSC110Y5", "MAT102H5"] : ["CSC108H5", "CSC110Y5"]);
  const program = entries[0]!;
  expect(program.completion!.confidence).toBe("none");
  const result = progress(program, program.courseCodes);
  expect(result).toMatchObject({ totalClauses: 1, metClauses: 0, earnedCredits: 0 });
  const key = result.clauses["0.0"]!.overrideKey;
  expect(evaluateProgram(program, {}, new Set([key])).metClauses).toBe(1);
  expect(evaluateProgram(program, {}, new Set(["0.0"])).metClauses).toBe(0);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetProgramCatalogCache();
  useDegreePlanStore.setState(useDegreePlanStore.getInitialState());
});

it("loads and finds both ERMAJ1688 entries by name and code without confusing their links or ticks", async () => {
  const get = vi.fn(async () => Response.json({ version: 1, programs: pair(cs) }));
  vi.stubGlobal("fetch", get);
  const { programs } = await loadProgramCatalog("utm");
  expect(get).toHaveBeenCalledWith("/programs/utm.json");
  const index = buildProgramIndex(programs);
  const search = (query: string) => filterPrograms(index, query, "major", 10).matches.map(p => p.id);
  expect(programs.map(p => p.name)).toEqual([
    "Computer Science Major (entered 2026-27 or earlier)",
    "Computer Science Major (entering 2027-28 or later)",
  ]);
  for (const query of ["ERMAJ1688", "cs major", "computer science"]) {
    expect(search(query)).toEqual(["ERMAJ1688", "ERMAJ1688-ENTRY2027"]);
  }
  const store = useDegreePlanStore.getState();
  for (const p of programs) {
    expect(search(p.name)).toEqual([p.id]);
    expect(programKey(p.id)).toBe(p.id);
    expect(programYear(p.id)).toBe(CURRENT_CALENDAR);
    expect(programCatalogKey(p.id)).toBe("utm");
    expect(programInYear(p.id, "2025-26")).toBe(p.id);
    expect(programEdition(p, CURRENT_CALENDAR, programs)).toBe(p);
    expect(focusCodes(p)).toEqual([]);
    store.addProgram(p.id);
    const key = Object.keys(progress(p, []).clauses)[0]!;
    store.toggleOverride(p.id, key);
    const saved = migrateDegreePlanState(useDegreePlanStore.getState());
    expect(saved.selectedPrograms).toEqual([p.id]);
    for (const item of programs) {
      const overrides = new Set(saved.manualOverrides[item.id]);
      expect(evaluateProgram(item, {}, overrides).metClauses).toBe(item === p ? 1 : 0);
    }
    store.removeProgram(p.id);
    store.clearOverrides(p.id);
  }
});

// Only the first two years change course weights between the ERSPE1880 entries.
function theatreYears(weight: "H" | "Y") {
  return `<p><strong><em>First Year:</em></strong></p>
    <ol><li>DRE121H5 or ENG121H5</li><li>DRE122H5 or ENG122H5</li><li>DRS121${weight}5</li><li>DRS122${weight}5</li></ol>
    <p><strong><em>Second Year:</em></strong></p>
    <ol><li>DRE200H5</li><li>DRE222H5</li><li>DRS221${weight}5</li><li>DRS222${weight}5</li></ol>
    <p><em><strong>Third Year:</strong></em></p>
    <ol><li>DRS321H5</li><li>DRS322H5</li><li>DRS325H5</li><li>DRS326H5</li></ol>
    <p><em><strong>Fourth Year:</strong></em></p>
    <ol><li>DRS421H5</li><li>DRS422H5</li><li>DRS425H5</li><li>DRS426H5</li></ol>
    <p><i><b>Additionally,</b></i></p><ol><li>2.5 DRE credits at the 300/400-level</li>
    <li>0.5 DRE credit at the 400-level</li>
    <li>1.0 additional credit of DRE courses or drama-related courses in English (ENG)</li></ol>`;
}

it("checks ERSPE1880 against the correct UTM and POSt start dates, totals and shared elective notes", () => {
  const [old, next] = pair(record("ERSPE1880", "Theatre and Drama Studies - Specialist (Arts)", `
    <p>For students who started at UTM in 2025-26 and enrolled in the Specialist Subject POSt with a start date of Fall 2026, 12.0 credits are required:</p>
    ${theatreYears("H")}<br />
    <p>For students who are starting at UTM in 2026-27 or later and enroll in the Specialist Subject POSt with a start date of Fall 2027 or later, 14.0 credits are required:</p>
    ${theatreYears("Y")}`, `<ol>
    <li>The following ENG courses count as DRE-related: ENG218H5 or ENG223H5 or ENG261H5.</li>
    <li>ENG100H5 does not count toward the TDS Specialist program.</li>
    <li>DRE201H5 and DRE202H5 are not intended for Specialists and do not count towards program requirements.</li></ol>`));
  expect(old.name).toContain("started at UTM in 2025-26, POSt started Fall 2026");
  expect(next.name).toContain("starting at UTM in 2026-27 or later, POSt starting Fall 2027 or later");
  const common = "DRE121H5 DRE122H5 DRE200H5 DRE222H5 DRS321H5 DRS322H5 DRS325H5 DRS326H5 DRS421H5 DRS422H5 DRS425H5 DRS426H5 DRE300H5 DRE305H5 DRE346H5 DRE358H5 DRE362H5 DRE420H5 DRE223H5".split(" ");
  const before = [...common, "DRS121H5", "DRS122H5", "DRS221H5", "DRS222H5"];
  const after = [...common, "DRS121Y5", "DRS122Y5", "DRS221Y5", "DRS222Y5"];
  for (const [p, own, other, total] of [[old, before, after, 12], [next, after, before, 14]] as const) {
    expect(progress(p, [...own, "ENG218H5"])).toMatchObject({
      metClauses: 19, totalClauses: 19, earnedCredits: total, totalCredits: total, percent: 100,
    });
    expect(progress(p, [...other, "ENG218H5"]).metClauses).toBe(15);
    expect(progress(p, [...own, "DRE201H5", "DRE202H5", "ENG100H5"]).metClauses).toBe(18);
  }
});
