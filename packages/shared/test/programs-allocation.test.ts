import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateProgram,
  parseCompletionRequirements,
  type DegreeProgram,
  type ProgramCatalog,
} from "../src/programs";

function catalog(path: string): DegreeProgram[] {
  const file = new URL(`../../../apps/web/public/${path}.json`, import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as ProgramCatalog).programs;
}

const arts = catalog("programs");
const engineering = catalog("programs/engineering");

function program(id: string): DegreeProgram {
  const source = [...arts, ...engineering].find((entry) => entry.id === id)!;
  return id.startsWith("AE") ? source : {
    ...source,
    completion: parseCompletionRequirements(source.completion!.rawHtml),
  };
}

const codes = (list: string) => list.split(" ");
function run(subject: DegreeProgram, courses: string[], checks: string[] = []) {
  return evaluateProgram(
    subject,
    Object.fromEntries(courses.map((code) => [code, null])),
    new Set(checks),
    { includeAssignments: true },
  );
}

/** Engineering rows move when its calendar is refreshed, so find them by wording. */
function rowKey(subject: DegreeProgram, text: string): string {
  const found = subject.completion!.sections.flatMap((section, i) =>
    section.clauses.flatMap((clause, j) => !clause.advisory && clause.text.includes(text) ? [`${i}.${j}`] : []));
  expect(found, text).toHaveLength(1);
  return found[0]!;
}

const minor = "CAS101H1 CAS203H1 CAS320H1 CAS370H1 EAS271H1 EAS251H1 EAS272H1 POL328H1";
const major = "CAS101H1 CAS203H1 CAS320H1 CAS370H1 CAS400H1 EAS315H1 HIS326H1 POL328H1 " +
  "EAS307H1 FAH363H1 RLG366H1 EAS271H1 EAS272H1 CAS450H1";
const celtic = "CLT240H1 CLT241H1 CLT141Y1 CLT242Y1 CLT331H1 CLT332H1 CLT243H1 CLT244H1 " +
  "CLT333H1 CLT334H1 CLT335H1 CLT337H1 CLT338H1 CLT339H1 CLT340H1 CLT345H1 CLT451Y1 CLT341H1";
const nearEast = "NMC101H1 NMC103H1 NMC241H1 NMC278H1 NMC355H1 NMC386H1 NMC447H1 NMC477H1 NML110Y1 NML210Y1";
const electives = [
  ["AEESCBASET", "APS360H1 ESC384H1 BME330H1 BME410H1 MAT389H1", "minimum of two technical electives from one focus area", "BME410H1"],
  ["AEMMSBASC", "MSE401H1 CHE353H1 MSE343H1 CHE354H1 MSE543H1 MSE459H1 MIE311H1", "A total of 5 Technical Electives", "MSE543H1"],
  ["AEESCBASEA", "AER407H1 AER506H1 AER515H1 AER406H1 AER503H1 ESC499Y1 ROB521H1", "half-year thesis in 4F or 4S", "ESC499Y1"],
];

describe("overlapping calendar requirements", () => {
  it.each([
    ["ASMIN0235", minor, "0.3"],
    ["ASMAJ0235", major, "0.5"],
  ])("leaves two CAS courses for the level requirement in %s", (id, transcript, group) => {
    const subject = program(id);
    const courses = codes(transcript);
    const { clauses } = run(subject, courses);
    expect(clauses["0.1"]!.matchedCourses).toEqual(["CAS320H1", "CAS370H1"]);
    expect(clauses[group]!.status).toBe("met");
    expect(run(subject, courses.filter((c) => c !== "CAS320H1")).clauses["0.1"]!.status).not.toBe("met");
  });

  it("keeps Group A and the 300-level pool ahead of the additional credit in ASMAJ0235", () => {
    const subject = program("ASMAJ0235");
    const courses = codes("CAS320H1 CAS370H1 EAS315H1 HIS326H1 POL328H1");
    const { clauses } = run(subject, courses);
    expect(clauses["0.1"]!.status).toBe("met");
    expect(clauses["0.3"]!.status).toBe("met");
    expect(clauses["0.5"]!.status).not.toBe("met");
  });

  it("reserves CLT341H1 for the final choice in ASSPE1682", () => {
    const subject = program("ASSPE1682");
    const courses = codes(celtic);
    const { clauses } = run(subject, courses);
    expect(clauses["0.2"]!.matchedCourses).toContain("CLT345H1");
    expect(clauses["0.4"]!.matchedCourses).toEqual(["CLT341H1"]);
    const short = run(subject, courses.filter((c) => c !== "CLT345H1"));
    expect(short.clauses["0.4"]!.status).toBe("met");
    expect(short.clauses["0.2"]!.status).not.toBe("met");
  });

  it("keeps both NMC and language rows when a second NML course is added in ASMAJ1019", () => {
    const subject = program("ASMAJ1019");
    const { clauses } = run(subject, codes(nearEast));
    expect(clauses["0.3"]!.status).toBe("met");
    expect(clauses["0.4"]!.status).toBe("met");
    expect(run(subject, codes(nearEast).slice(0, -2)).clauses["0.4"]!.status).not.toBe("met");
  });

  it("can finish three year lists instead of a single broad list in ERMAJ0797", () => {
    const subject = {
      id: "ERMAJ0797",
      completion: parseCompletionRequirements(
        "<ol><li>5.0 credits from CIN courses</li>" +
        "<li>1.5 credits from CIN courses at the 200- and/or 300-level</li>" +
        "<li>2.0 credits from CIN courses at the 200-level or above</li>" +
        "<li>1.5 credits from CIN courses at the 300-level or above, including at least 0.5 credit at the 400-level</li></ol>",
      ),
    } as DegreeProgram;
    const courses = codes("CIN205H5 CIN207H5 CIN210H5 CIN290H5 CIN301H5 CIN302H5 CIN303H5 CIN306H5 CIN401H5 CIN404H5");
    expect(run(subject, courses)).toMatchObject({ metClauses: 3, earnedCredits: 5 });
    expect(run(subject, courses.slice(0, -1)).metClauses).toBeLessThan(3);
  });

  it.each([
    ["ASMAJ2289", "STA130H1 CSC108H1 MAT135H1 MAT136H1"],
    ["ASSPE2290", "STA130H1 CSC108H1 MAT137Y1 MAT223H1"],
  ])("keeps room for calculus after adding the full-year CSC option in %s", (id, list) => {
    const subject = program(id);
    const courses = codes(list);
    const row = run(subject, [...courses, "CSC110Y1"]).clauses["1.0"]!;
    expect(row.status).toBe("met");
    expect(row.matchedCourses).toContain("CSC108H1");
    expect(run(subject, courses.slice(0, -1)).clauses["1.0"]!.status).not.toBe("met");
  });

  it.each([
    ["ASMIN1400", "GER100Y1 GER200Y1", "GER205H1", "0.1"],
    ["ASSPE1400", "GER100Y1 GER150H1 GER200Y1 GER205H1 GER300Y1 GER305H1 GER310H1 GER330H1", "GER336H1", "0.2"],
  ])("does not displace a year course from an already full pool in %s", (id, list, extra, key) => {
    const subject = program(id);
    const courses = codes(list);
    const before = run(subject, courses);
    const after = run(subject, [...courses, extra]);
    expect(before.clauses[key]!.status).toBe("met");
    expect(after.clauses[key]!.status).toBe("met");
    expect(after.earnedCredits).toBeGreaterThanOrEqual(before.earnedCredits);
    expect(run(subject, [extra]).clauses[key]!.status).not.toBe("met");
  });

  it("keeps the credit from LAS courses when PRT102H1 is added in ASMAJ0338", () => {
    const subject = program("ASMAJ0338");
    const courses = codes("LAS200H1 LAS302H1 PRT101H1");
    const before = run(subject, courses);
    const after = run(subject, [...courses, "PRT102H1"]);
    expect(after.earnedCredits).toBeGreaterThanOrEqual(before.earnedCredits);
    expect(after.clauses["0.2"]!.status).not.toBe("met");
  });

  // ERMAJ2015 and ERSPE2015 list courses that must be taken at UTM.
  // If supplied as separate rows, the listed pair is still just one credit.
  it.each([
    ["ERMAJ2015", "POL215H5", "POL216H5", "POL214Y5"],
    ["ERSPE2015", "POL209H5", "POL210H5", "POL208Y5"],
  ])("respects separate rows for the two halves of an alternative in %s", (id, a, b, year) => {
    const subject = {
      id,
      completion: parseCompletionRequirements(
        `<ol><li>(${a} and ${b}) or ${year}</li><li>${a}</li><li>${b}</li></ol>`,
      ),
    } as DegreeProgram;
    expect(run(subject, [a, b])).toMatchObject({ metClauses: 2, earnedCredits: 1 });
    expect(run(subject, [a])).toMatchObject({ metClauses: 1, earnedCredits: 0.5 });
  });
});

describe("Engineering electives", () => {
  it.each(electives)("keeps the minimum over the selected courses in %s", (id, transcript, text, required) => {
    const subject = program(id);
    const key = rowKey(subject, text);
    const courses = codes(transcript);
    const result = run(subject, courses);
    expect(result.clauses[key]).toMatchObject({ status: "met", earnedCredits: 0, matchedCourses: [] });
    expect(Object.values(result.clauses).flatMap((row) => row.matchedCourses)).toContain(required);
    expect(run(subject, courses.filter((c) => c !== required)).clauses[key]!.status).not.toBe("met");
  });

  it("frees ECE442H1 only with a confirmed thesis or capstone in AEMINNANO", () => {
    const subject = program("AEMINNANO");
    const [project, electives, fourth] = ["Thesis or Capstone Design course", "Three electives", "from a fourth elective"]
      .map((text) => rowKey(subject, text)) as [string, string, string];
    const courses = codes("MSE219H1 MIE498H1 ECE442H1 ECE335H1 ECE350H1 ECE427H1");
    const before = run(subject, courses);
    expect([before.clauses[electives]!.status, before.clauses[fourth]!.status]).not.toEqual(["met", "met"]);
    const checks = [before.clauses[project]!.overrideKey];
    const after = run(subject, courses, checks);
    expect(after.clauses[project]).toMatchObject({ manual: true, matchedCourses: [] });
    expect(after.clauses[electives]!.matchedCourses).toContain("ECE442H1");
    expect(after.earnedCredits).toBe(3);
    const short = run(subject, courses.slice(0, -1), checks);
    expect([short.clauses[electives]!.status, short.clauses[fourth]!.status]).not.toEqual(["met", "met"]);
  });

  it("does not release a required course when the student checks its row", () => {
    const subject = program("AEMMSBASC");
    const courses = ["MSE543H1"];
    const key = rowKey(subject, "One of: MSE401H1, MSE543H1");
    const check = run(subject, courses).clauses[key]!.overrideKey;
    const checked = run(subject, courses, [check]);
    expect(checked.clauses[key]!.matchedCourses).toEqual(courses);
    expect(checked.earnedCredits).toBe(0.5);
  });
});

describe("adding a course to a calendar transcript", () => {
  it.each([
    ["ASMIN0235", minor], ["ASMAJ0235", major], ["ASSPE1682", celtic], ["ASMAJ1019", nearEast],
    ...electives,
  ])("is order independent, preserves progress and uses each course once in %s", (id, transcript) => {
    const subject = program(id);
    const courses = codes(transcript);
    const full = run(subject, courses);
    for (const code of courses) {
      const rest = courses.filter((other) => other !== code);
      const before = run(subject, rest);
      expect(run(subject, [code, ...rest.reverse()])).toEqual(full);
      expect(full.earnedCredits).toBeGreaterThanOrEqual(before.earnedCredits);
      expect(full.metClauses).toBeGreaterThanOrEqual(before.metClauses);
      for (const [key, row] of Object.entries(before.clauses)) {
        if (row.status === "met") expect(full.clauses[key]!.status).toBe("met");
      }
      for (const result of [before, full]) {
        const used = Object.values(result.clauses).flatMap((row) => row.matchedCourses);
        expect(new Set(used).size).toBe(used.length);
      }
    }
  });
});
