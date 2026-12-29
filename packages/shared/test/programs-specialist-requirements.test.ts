import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src/programs";

function page(...rows: string[]) {
  const completion = parseCompletionRequirements(rows.map((row) => `<p>${row}</p>`).join(""));
  const program = { id: "ASSPE0000", completion } as DegreeProgram;
  return (codes: string, ticks: string[] = []) =>
    evaluateProgram(program, Object.fromEntries(codes.split(" ").filter(Boolean).map((code) => [code, null])), new Set(ticks));
}

describe("limits on the courses selected across several rows", () => {
  const lab = "10. One lab course (0.5 credit), and no more, taken from the following: PSY319H1, PSY329H1";

  it("ASSPE1958 shares a project ceiling between the two elective lists", () => {
    const run = page(
      "9. 1.0 credit from PSY304Y1, PSY305H1, PSY405H1", lab,
      "14. 1.5 credits from PSY399Y1, PSY405H1, PSY330H1",
      "Notes: No more than 2.0 credits from PSY304Y1, PSY399Y1, and PSY405H1 can be used for program requirements. These are all individual requirements and cannot overlap or be used twice within the Research Specialist.",
    );
    const codes = "PSY304Y1 PSY319H1 PSY399Y1 PSY405H1";
    expect(run(codes).clauses["0.3"]?.status).toBe("unmet");
    expect(run(codes + " PSY330H1")).toMatchObject({ metClauses: 4, totalClauses: 4, earnedCredits: 3 });
  });

  it("ASSPE1160 keeps a second lab or third seminar out of general cluster slots", () => {
    const run = page(
      "9. 0.5 credit from PSY319H1, PSY410H1, PSY311H1", lab,
      "11. Two seminar courses (1.0 credit), and no more, taken from the following: PSY410H1, PSY420H1, PSY460H1",
    );
    const core = "PSY329H1 PSY420H1 PSY460H1";
    expect(run(core + " PSY319H1")).toMatchObject({ metClauses: 2, earnedCredits: 1.5 });
    expect(run(core + " PSY410H1")).toMatchObject({ metClauses: 2, earnedCredits: 1.5 });
    expect(run(core + " PSY319H1 PSY410H1 PSY311H1")).toMatchObject({ metClauses: 3, totalClauses: 3, earnedCredits: 2 });
  });

  it("ASSPE1958 leaves a cluster A course free when it can displace an extra lab", () => {
    const run = page(
      "7. 0.5 credit from PSY319H1, PSY329H1, PSY331H1",
      "9. 0.5 credit from PSY331H1, PSY493H1", lab,
    );
    const codes = "PSY319H1 PSY329H1 PSY493H1";
    expect(run(codes).metClauses).toBe(2);
    expect(run(codes + " PSY331H1")).toMatchObject({ metClauses: 3, earnedCredits: 1.5 });
  });

  it("ASSPE1003 applies one BCH maximum to 5 and 6 together, excluding compulsory BCH210", () => {
    const run = page(
      "2. BIO220H1, BCH210H1",
      "5. 1.0 credit from: BCH422H1, CSB427H1, CSB428H1",
      "6. 0.5 credit from: BCH440H1, CSB430H1",
      "NOTE: No more than 0.5 FCE in BCH can be used towards requirements 5. and 6.",
    );
    const codes = "BIO220H1 BCH210H1 BCH422H1 CSB427H1 BCH440H1";
    expect(run(codes).clauses["0.3"]?.status).toBe("unmet");
    expect(run(codes + " CSB430H1")).toMatchObject({ metClauses: 4, totalClauses: 4, earnedCredits: 2.5 });
  });

  it("ASSPE2082 counts the fourth-year project against the earlier elective ceiling", () => {
    const run = page(
      "Third or Fourth Year:", "1.5 credits from PCL298H1/ PCL498Y1/ PCL477H1",
      "Fourth Year:", "PCL472Y1/ JPM400Y1",
      "NOTES: Any PHY/MAT courses should be completed during the first year. Students may not use more than 2.0 credits towards their program from JPM400Y1/ PCL298H1/ PCL472Y1/ PCL497H1/ PCL498Y1.",
    );
    const codes = "PCL298H1 PCL498Y1 PCL472Y1";
    expect(run(codes).clauses["1.1"]?.status).toBe("unmet");
    expect(run(codes + " PCL477H1")).toMatchObject({ metClauses: 3, totalClauses: 3, earnedCredits: 2.5 });
  });
});

describe("admission routes and inquiry activities", () => {
  it("ASSPE1689 2022–23 accepts either complete first year with its own math options", () => {
    const run = page(
      "First year (2.5 credits):",
      "For students admitted to Arts &amp; Science in the Year 1 Computer Science (CMP1) admission category for Fall/Winter 2021-2022 session:",
      "1. (CSC110Y1, CSC111H1), MAT137Y1/ MAT157Y1",
      "Note: CSC110Y1 and CSC111H1 must be completed in order to complete the Specialist program.",
      "For students who were admitted to the Faculty of Arts &amp; Science (began their studies) in the Fall/Winter 2021-2022 session or earlier:",
      "1. (CSC108H1, CSC148H1, CSC165H1/ CSC240H1), MAT137Y1/ MAT157Y1/ (MAT135H1, MAT136H1)",
    );
    for (const route of ["CSC110Y1 CSC111H1 MAT137Y1", "CSC108H1 CSC148H1 CSC165H1 MAT135H1 MAT136H1"]) {
      expect(run(route)).toMatchObject({ totalClauses: 1, metClauses: 1, earnedCredits: 2.5 });
    }
    expect(run("CSC110Y1 CSC111H1 MAT135H1 MAT136H1").metClauses).toBe(0);
    for (const key of ["0.1", "0.4"]) {
      expect(run("", [key]).clauses["0.1"]).toMatchObject({ manual: true, overrideKey: key, earnedCredits: 2.5 });
    }
  });

  it("ASSPE1689 checks the choices in 4, with an independent ASIP confirmation", () => {
    const run = page(
      "3. CSC369H1, CSC373H1",
      "4. 1.0 credit from CSC309H1, CSC311H1, CSC413H1",
      "The choices in 4 must satisfy the requirement for an integrative, inquiry-based activity by including one of the following courses: CSC301H1, CSC413H1. Students who complete the Arts &amp; Science Internship Program (ASIP) stream will also meet this requirement.",
    );
    const ordinary = "CSC369H1 CSC373H1 CSC309H1 CSC311H1";
    expect(run(ordinary + " CSC301H1").clauses["0.2"]?.status).toBe("unknown");
    expect(run(ordinary, ["0.2"])).toMatchObject({ metClauses: 3, earnedCredits: 2 });
    const listed = run(ordinary + " CSC413H1");
    expect(listed).toMatchObject({ metClauses: 3, earnedCredits: 2 });
    expect(listed.clauses["0.1"]!.matchedCourses).toContain("CSC413H1");
  });

  it("ASSPE1689 2019–20 keeps PEY as a manual route and reads the slash between half-courses", () => {
    const run = page(
      "4. 0.5 credit from CSC311H1, CSC309H1",
      "The choices in 4 must satisfy the requirement for an integrative, inquiry-based activity by including one of the following half-courses: CSC311H1/ CSC411H1, CSC418H1. This requirement may also be met by participating in the PEY (Professional Experience Year) program. Transfer credits cannot comprise more than 1.0 FCE at the 300-/400-level.",
    );
    expect(run("CSC309H1").clauses["0.1"]?.status).toBe("unknown");
    expect(run("CSC311H1").metClauses).toBe(2);
    expect(run("CSC309H1", ["0.1"]).metClauses).toBe(2);
  });

  it("ASSPE2737 requires a listed activity even with a 400-level physics course", () => {
    const run = page(
      "3. 0.5 credit from PHY454H1, PHY407H1",
      "Integrative, Inquiry-Based Activity Requirement",
      "The choices in the program must satisfy the requirement for an integrative, inquiry-based activity by including at least one of the following courses: PHY371Y1, PHY407H1, BCH472Y1 and BCH473Y1.",
      "Students in this program have the option to complete the Arts &amp; Science Internship Program (ASIP) stream.",
    );
    expect(run("PHY454H1 BCH473Y1").clauses["0.2"]?.status).toBe("unmet");
    expect(run("PHY454H1 PHY407H1")).toMatchObject({ metClauses: 2, totalClauses: 2, earnedCredits: 0.5 });
  });
});

describe("requirements outside the course allocation", () => {
  it("ASSPE2038 checks both transcript totals and counts MGT100 only as RSM100", () => {
    const run = page(
      "1. RSM100H1 / MGT100H1",
      "Notes: Students may enrol in only one Rotman Commerce Specialist. Students must take a minimum of 8.0 credits in RSM and 8.0 credits in non-RSM courses. MGT100H1 is considered equivalent to RSM100H1 and counts as 0.5 credit in RSM courses towards this requirement.",
    );
    const inside = "MGT100H1 RSM219H1 RSM222H1 RSM230H1 RSM250H1 RSM260H1 RSM270H1 RSM336H1 RSM332H1 RSM333H1 RSM392H1 RSM430H1 RSM432H1 RSM433H1 RSM434H1";
    const outside = "ECO101H1 ECO102H1 MAT133Y1 ECO204Y1 ECO208Y1 ECO220Y1 BIO120H1 BIO130H1 PHY131H1 PHY132H1 STA237H1";
    expect(run(inside + " RSM100H1 " + outside + " STA238H1").clauses["0.1"]?.status).toBe("unknown");
    expect(run(inside + " RSM435H1 " + outside).clauses["0.1"]?.status).toBe("unknown");
    expect(run(inside + " RSM435H1 " + outside + " STA238H1")).toMatchObject({ metClauses: 2, earnedCredits: 0.5 });
  });

  it("ASSPE1013 needs permission for a fifth program-only half even in another slot", () => {
    const run = page(
      '4. 2.0 SOC credits from 300-level "Program-Only" courses (SOC317H1 – SOC354H1; Offerings will vary from year to year.).',
      "6. 0.5 credit from SOC305H1, SOC338H1",
      "NOTES: Students cannot take more than 2.0 credits of the program-only courses without written permission from the Undergraduate Program Administrator.",
    );
    const core = "SOC332H1 SOC335H1 SOC348H1 SOC350H1";
    expect(run(core + " SOC338H1").clauses["0.2"]?.status).toBe("unknown");
    expect(run(core + " SOC338H1 SOC305H1").metClauses).toBe(2);
    expect(run(core + " SOC338H1", ["0.2"])).toMatchObject({ metClauses: 3, earnedCredits: 2.5 });
    expect(run(core + " SOC305H1")).toMatchObject({ metClauses: 3, earnedCredits: 2.5 });
  });

  it("ASSPE1003A leaves the parent requirements and annual community participation to confirm", () => {
    const run = page(
      "This Focus is part of the Cell and Molecular Biology Specialist and begins with the requirements of First Year and of lines 1-3 of Higher Years of the Cell and Molecular Biology Specialist Program.",
      "4. 1.0 credit from: CJH332H1, CSB327H1, CSB331H1",
      "7. Molecular Network Learning Community (each year of focus enrolment)",
    );
    const codes = "CJH332H1 CSB327H1";
    expect(run(codes)).toMatchObject({ metClauses: 1, totalClauses: 3 });
    expect(run(codes, ["0.0"]).clauses["0.2"]?.status).toBe("unknown");
    expect(run(codes, ["0.0", "0.2"])).toMatchObject({ metClauses: 3, earnedCredits: 1 });
  });
});

describe("archived wording", () => {
  it("ASSPE1160 2018–19 restores a split lab code in both the choice and the maximum", () => {
    const run = page(
      "7. 0.5 credit from PSY319H1, PSY311H1",
      "8. One lab course (0.5 FCE), and no more, taken from PSY319H1, PSY35 9H1, or PSY389H1",
    );
    expect(run("PSY359H1 PSY319H1").earnedCredits).toBe(0.5);
    expect(run("PSY359H1 PSY311H1")).toMatchObject({ totalClauses: 2, metClauses: 2 });
  });

  it("checks both ASSPE1013 limits when the archive prints them in one note", () => {
    const run = page(
      '4. 2.0 SOC credits from 300-level "Program-Only" courses (SOC317H1 – SOC354H1; Offerings will vary from year to year.).',
      "5. 1.0 SOC credit at the 400-level",
      "NOTES: Students cannot take more than 1.0 credit at the 400-level without written permission from the Undergraduate Program Administrator. Students cannot take more than 2.0 credits of the program-only courses without written permission from the Undergraduate Program Administrator.",
    );
    const core = "SOC332H1 SOC335H1 SOC348H1 SOC350H1 SOC409H1 SOC412H1";
    expect(run(core)).toMatchObject({ totalClauses: 3, metClauses: 3, earnedCredits: 3 });
    expect(run(core + " SOC338H1").clauses["0.2"]?.status).toBe("unknown");
    expect(run(core + " SOC410H1").clauses["0.2"]?.status).toBe("unknown");
    expect(run(core + " SOC410H1", ["0.2"]).metClauses).toBe(3);
  });

  it("ASSPE1013 2019–20 does not infer a rotating program-only list from the current range", () => {
    const run = page(
      '4. 2.0 SOC FCEs from 300 level "Program-Only" courses (rotating list every year)',
      "NOTES: Students cannot take more than 2.0 FCE of the program-only courses without written permission from the Undergraduate Program Administrator.",
    );
    const codes = "SOC332H1 SOC335H1 SOC348H1 SOC350H1";
    expect(run(codes, ["0.0"]).clauses["0.1"]?.status).toBe("unknown");
    expect(run(codes, ["0.0", "0.1"]).metClauses).toBe(2);
  });

  it("ASSPE2038 2018–19 leaves the older transfer-dependent course count for confirmation", () => {
    const run = page(
      "1. RSM100H1 / MGT100H1",
      "Note: Students must take a minimum of 10.0 RSM and 10.0 non-RSM courses. MGT100H1 will be considered equivalent to RSM100H1 and count as 0.5 RSM courses towards the program requirement for Arts and Science transfer students.",
    );
    expect(run("MGT100H1").clauses["0.1"]?.status).toBe("unknown");
    expect(run("MGT100H1", ["0.1"])).toMatchObject({ metClauses: 2, earnedCredits: 0.5 });
  });
});
