import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateProgram,
  parseArtsScienceRequirements,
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
    completion: parseArtsScienceRequirements(source.completion!.rawHtml),
  };
}

function run(subject: DegreeProgram, list: string, checks: string[] = []) {
  const completed = Object.fromEntries(list.split(" ").filter(Boolean).map((code) => [code, null]));
  return evaluateProgram(subject, completed, new Set(checks), { includeAssignments: true });
}

describe("confirming alternatives", () => {
  it.each(["GGR372H1", "GGR493Y1"])("keeps the Applications courses reserved in ASMIN0305 with %s", (extra) => {
    const subject = program("ASMIN0305");
    const courses = `GGR270H1 GGR272H1 GGR273H1 GGR373H1 GGR315H1 ${extra}`;
    const checked = run(subject, courses, ["0.2"]);
    expect(checked).toMatchObject({ metClauses: 3, earnedCredits: 3 });
    expect(checked.clauses["0.2"]!.matchedCourses).toContain("GGR315H1");
    expect(run(subject, courses + " GGR101H1 GGR107H1", ["0.2"]).percent).toBe(100);
  });

  it("keeps a checked CS/HSS or Technical Elective in its slot in AEESCBASEZ", () => {
    const subject = program("AEESCBASEZ");
    const before = run(subject, "APS360H1");
    const slot = Object.values(before.clauses).find((row) => row.matchedCourses.includes("APS360H1"))!;
    expect(run(subject, "APS360H1", [slot.overrideKey])).toMatchObject({ metClauses: 1, earnedCredits: 0.5 });
  });
});

describe("Portuguese major credit", () => {
  it("retains verified LAS credit when the PRT pair is completed (ASMAJ0338)", () => {
    const subject = {
      id: "ASMAJ0338",
      completion: parseCompletionRequirements(
        "<ol><li>6.5 credits from PRT courses, LAS200H1, LAS302H1.</li>" +
        "<li>(PRT101H1 and PRT102H1) or PRT100Y1</li></ol>",
      ),
    } as DegreeProgram;
    const courses = "LAS200H1 LAS302H1 PRT101H1";
    expect(run(subject, courses).earnedCredits).toBe(1.5);
    const after = run(subject, courses + " PRT102H1");
    expect(after.earnedCredits).toBe(2);
    expect(after.clauses["0.0"]!.matchedCourses).toEqual(expect.arrayContaining(["LAS200H1", "LAS302H1"]));
  });

  it("leaves unverified cognates open on the real ASMAJ0338 row", () => {
    const subject = program("ASMAJ0338");
    const row = run(subject, "LAS200H1 LAS302H1 PRT101H1 PRT102H1").clauses["0.2"]!;
    expect(row.status).not.toBe("met");
    if (subject.completion!.sections[0]!.clauses[2]!.req?.kind === "text") {
      expect(row).toMatchObject({ status: "unknown", earnedCredits: 0 });
    }
  });
});

describe("major credit limits", () => {
  it("counts only projects used toward the 2.0-credit limit in ASMAJ1160", () => {
    const subject = program("ASMAJ1160");
    const list = "PSY100H1 PSY201H1 PSY210H1 PSY220H1 PSY260H1 PSY270H1 " +
      "PSY312H1 PSY320H1 PSY304Y1 PSY405H1 PSY299Y1 BIO120H1";
    const over = run(subject, list);
    expect(over).toMatchObject({ earnedCredits: 7, percent: 99 });
    expect(over.clauses["0.12"]!.status).toBe("unmet");
    expect(run(subject, list + " PSY410H1").percent).toBe(100);
  });

  const sociology = "SOC100H1 SOC150H1 SOC201H1 SOC202H1 SOC204H1 SOC251H1 SOC252H1 " +
    "SOC335H1 SOC348H1 SOC409H1 SOC205H1 SOC207H1 SOC212H1 SOC305H1";

  it("checks only local SOC 400-level credits against the ASMAJ1013 permission limit", () => {
    const subject = program("ASMAJ1013");
    expect(run(subject, sociology + " PSY410H1 SOC463H5").percent).toBe(100);
    const extra = sociology + " SOC412H1";
    expect(run(subject, extra)).toMatchObject({
      earnedCredits: 7, percent: 99, clauses: { "0.8": { status: "unknown" }, "0.9": { status: "met" } },
    });
    expect(run(subject, extra, ["0.8"]).percent).toBe(100);
  });

  it("requires permission above 1.0 program-only credit anywhere on the ASMAJ1013 transcript", () => {
    const subject = program("ASMAJ1013");
    expect(run(subject, sociology).percent).toBe(100);
    const extra = sociology.replace("SOC305H1", "SOC317H1");
    const over = run(subject, extra);
    expect(over).toMatchObject({ earnedCredits: 7, percent: 99 });
    expect(over.clauses["0.9"]!.status).toBe("unknown");
    expect(run(subject, extra + " SOC305H1").percent).toBe(99);
    expect(run(subject, extra, ["0.9"]).percent).toBe(100);
  });
});

describe("minimums over selected courses", () => {
  it("keeps both half courses for the ASMAJ0482 400-level minimum when PSL399Y1 is added", () => {
    const subject = program("ASMAJ0482");
    const list = "BIO120H1 BIO130H1 CHM135H1 CHM136H1 MAT135H1 MAT136H1 BCH210H1 BIO230H1 " +
      "PSL300H1 PSL301H1 PSL372H1 PSL350H1 STA220H1 JPM300H1 PSL304H1 PSL404H1";
    expect(run(subject, list).percent).toBe(100);
    const added = run(subject, list + " PSL399Y1");
    expect(added.percent).toBe(100);
    expect(added.clauses["2.2"]!.matchedCourses).toEqual(["PSL304H1", "PSL404H1"]);
    const short = run(subject, list.replace("PSL304H1", "PSL399Y1"));
    expect(short).toMatchObject({ earnedCredits: 8, percent: 99 });
    expect(short.clauses["2.2"]!.matchedCourses).toEqual(["PSL399Y1"]);
  });

  it("keeps the 300- and 400-level minimums within numbers 5 and 6 in ASSPE0115", () => {
    const subject = program("ASSPE0115");
    const list = "INS201Y1 INS210Y1 INS300Y1 INS303H1 INS304H1 INS390H1 INS460H1 INS340Y1 INS310Y1 " +
      "INS402H1 INS403H1 INS200H1 INS205H1 ANT204H1 HIS230H1 INS250H1 ANT348H1";
    expect(run(subject, list).percent).toBe(100);
    expect(run(subject, list + " INS372H1").percent).toBe(100);
    // The compulsory INS300 and INS390 are outside the scope of the rule.
    const short = list.replace("INS310Y1 ", "").replace("ANT348H1", "ANT200Y1");
    expect(run(subject, short).clauses["0.6"]!.status).not.toBe("met");
  });

  it("keeps JEG401Y5 when several eligible half courses would fit ERMIN1425", () => {
    const subject = {
      id: "ERMIN1425",
      completion: parseCompletionRequirements(
        "<ol><li>4.0 credits are required, of which at least 1.0 must be at the 300-400 level.</li>" +
        "<li>0.5 credit from: GGR376H5, GGR379H5, JEG401Y5</li></ol>",
      ),
    } as DegreeProgram;
    expect(run(subject, "GGR376H5 GGR379H5 JEG401Y5").metClauses).toBe(2);
    expect(run(subject, "GGR376H5 GGR379H5").metClauses).toBe(1);
  });

  it.each([
    ["ERMIN1425", 1, "JEG401Y5", "GGR376H5"],
    ["ERMAJ1425", 2, "ENV399Y5", "ENV450H5"],
  ] as const)("keeps the full weight for the 300-400 minimum in %s", (id, credits, year, half) => {
    const subject = {
      id,
      completion: parseCompletionRequirements(
        `<ol><li>${credits * 4}.0 credits are required, of which at least ${credits}.0 must be at the 300-400 level.</li>` +
        (credits === 2 ? "<li>ENV320H5 and GGR315H5</li>" : "") +
        `<li>Field, Project-based, Experiential, and Research Perspectives: 0.5 credit from: ${year}, ${half}</li></ol>`,
      ),
    } as DegreeProgram;
    const other = credits === 2 ? "ENV320H5 GGR315H5 " : "";
    const before = run(subject, other + year);
    expect(before.clauses["0.0"]!.status).toBe("met");
    expect(run(subject, other + year + " " + half)).toMatchObject({
      metClauses: before.totalClauses, earnedCredits: credits - 0.5,
    });
    expect(run(subject, other + half).clauses["0.0"]!.status).toBe("partial");
  });
});

describe("mandatory groups within credit ranges", () => {
  it.each([
    ["ASMAJ2289", "MAT135H1 MAT136H1", 2.5],
    ["ASSPE2290", "MAT137Y1 MAT223H1", 2.5],
  ] as const)("accepts the year option alone and still needs every part in %s", (id, maths, credits) => {
    const subject = program(id);
    const courses = "STA130H1 CSC110Y1 " + maths;
    const row = run(subject, courses).clauses["1.0"]!;
    expect(row).toMatchObject({ status: "met", requiredCredits: credits, earnedCredits: credits });
    expect([...row.matchedCourses].sort()).toEqual(courses.split(" ").sort());
    expect(run(subject, courses + " CSC108H1").clauses["1.0"]!.status).toBe("met");
    expect(run(subject, courses.split(" ").slice(0, -1).join(" ")).clauses["1.0"]!.status).toBe("partial");
  });
});

describe("old and new Mechanical Engineering curricula", () => {
  const subject = program("AEMECBASC");
  it("keeps a completed fifth elective when a stream course is added in AEMECBASC", () => {
    const list = "MIE438H1 MIE507H1";
    const before = run(subject, list);
    expect(before.metClauses).toBe(1);
    for (const extra of ["MIE458H1", "MIE402H1"]) {
      const after = run(subject, list + " " + extra);
      expect(after.metClauses).toBe(1);
      for (const [key, row] of Object.entries(before.clauses)) {
        if (row.status === "met") expect(after.clauses[key]!.status).toBe("met");
      }
    }
  });

  it("prefers more met rows, then more credits, and honours a confirmed row in AEMECBASC", () => {
    const list = "MIE410H1 MIE441H1 MIE402H1 MIE438H1 MIE491Y1";
    const before = run(subject, list);
    expect(before).toMatchObject({ metClauses: 2, earnedCredits: 3 });
    const extra = list + " MIE369H1";
    expect(run(subject, extra)).toMatchObject({ metClauses: 3, earnedCredits: 2.5 });
    const path = Object.values(before.clauses).find((row) => row.matchedCourses.includes("MIE491Y1"))!;
    expect(run(subject, extra, [path.overrideKey])).toMatchObject({ metClauses: 3, earnedCredits: 3 });
    expect(run(subject, extra + " MIE422H1 MIE458H1")).toMatchObject({ metClauses: 3, earnedCredits: 4 });
  });
});

describe("Aerospace Engineering term choices", () => {
  it.each([
    // Winter thesis with a Fall-only elective and a Winter-only elective.
    "AER407H1 AER506H1 ECE430H1 AER406H1 ESC499H1 ECE463H1",
    // APS470 can be in either term. Leave it for Winter.
    "BME455H1 AER407H1 AER506H1 APS470H1 AER406H1 ESC499H1",
    // Fall thesis and full-year thesis.
    "AER407H1 AER506H1 ESC499H1 AER406H1 AER503H1 ECE463H1",
    "AER407H1 AER506H1 AER406H1 AER503H1 ESC499Y1",
  ])("fits the thesis and the other electives into both terms in AEESCBASEA with %s", (list) => {
    const subject = program("AEESCBASEA");
    const result = run(subject, list);
    const used = Object.values(result.clauses).find((row) => row.requiredCredits === 3)!;
    expect(used).toMatchObject({ status: "met", earnedCredits: 3 });
    expect(used.matchedCourses.sort()).toEqual(list.split(" ").sort());
  });

  it("does not use two Fall-only extras to fill a Winter slot in AEESCBASEA", () => {
    const result = run(program("AEESCBASEA"), "AER407H1 AER506H1 ECE430H1 AER406H1 ESC499H1 BME455H1");
    expect(Object.values(result.clauses).find((row) => row.requiredCredits === 3)!.status).toBe("partial");
  });
});

describe("integrative, inquiry-based and/or experiential activity", () => {
  it.each([
    ["ASSPE0605", "3.3", "PCL474Y1"],
    ["ASSPE2082", "4.2", "PCL472Y1"],
    ["ASSPE2340", "4.2", "PCL472Y1"],
    ["ASSPE2573", "4.2", "PCL474Y1"],
  ])("checks the listed project without claiming another course in %s", (id, key, project) => {
    const subject = program(id);
    const row = run(subject, project);
    expect(row.clauses[key]).toMatchObject({ status: "met", earnedCredits: 0, matchedCourses: [] });
    expect(Object.values(row.clauses).flatMap((c) => c.matchedCourses)).toEqual([project]);
    expect(run(subject, "PCL201H1").clauses[key]!.status).toBe("unknown");
    expect(run(subject, "", [key]).clauses[key]).toMatchObject({ status: "met", manual: true, earnedCredits: 0 });
  });

  it("accepts an unused listed activity and keeps the ASIP alternative manual in ASSPE2082", () => {
    const subject = program("ASSPE2082");
    const result = run(subject, "PCL297H1");
    expect(result.clauses["4.2"]!.status).toBe("met");
    expect(result.earnedCredits).toBe(0);
    expect(subject.completion!.sections[4]!.clauses[2]!.req).toMatchObject({
      kind: "oneOf", items: expect.arrayContaining([{ kind: "text", text: expect.stringContaining("ASIP") }]),
    });
  });
});

describe("overall subject minimums", () => {
  it("checks five NMC or NML credits over the six credits of ASMAJ1019", () => {
    const subject = program("ASMAJ1019");
    const list = "NMC101H1 NMC103H1 NMC241H1 NMC278H1 NMC355H1 NMC386H1 NMC447H1 NMC477H1 NML110Y1 NML210Y1";
    const full = run(subject, list);
    expect(full).toMatchObject({ metClauses: 5, earnedCredits: 6, percent: 100 });
    expect(full.clauses["0.0"]).toMatchObject({ status: "met", earnedCredits: 0, matchedCourses: [] });
    expect(full.clauses["0.3"]!.earnedCredits).toBe(3.5);
    expect(full.clauses["0.4"]!.earnedCredits).toBe(2);
    const five = list.replace(" NML210Y1", "");
    expect(run(subject, five).clauses["0.0"]!.status).toBe("met");
    const short = five.replace("NMC103H1", "HIS200Y1");
    expect(run(subject, short).clauses["0.0"]!.status).toBe("partial");
    expect(run(subject, short, ["0.0"]).earnedCredits).toBe(4.5);
  });
});
