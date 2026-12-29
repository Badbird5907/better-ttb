import { describe, expect, it } from "vitest";

import {
  courseCreditWeight,
  courseLevel,
  courseSubject,
  evaluateProgram,
  evaluateRequirement,
  inferProgramType,
  parseCompletionRequirements,
  parseProgramCode,
  parseProgramTitle,
  programClauseKey,
} from "../src";
import type {
  DegreeProgram,
  ProgramCompletion,
  ProgramReq,
} from "../src";

// ---------------------------------------------------------------------------
// Fixtures — abridged from the real calendar HTML.
// ---------------------------------------------------------------------------

const link = (code: string): string => `<a href='/course/${code}'>${code}</a>`;
/** The calendar separates OR alternatives with "/" + a zero-width space. */
const OR = "/&#8203; ";

const PHILOSOPHY_MINOR = [
  `<p>(4.0 credits, including ${link("PHL100Y1")}${OR}${link("PHL101Y1")} if taken)</p>`,
  `<p>1. 1.0 credit from the following: ${link("PHL200Y1")}${OR}${link("PHL205H1")}${OR}${link("PHL275H1")}`,
  `<br />2. Additional philosophy courses, to a total of 4.0 credits, including 1.0 credit at the 300+ level.</p>`,
].join(" ");

const CS_MAJOR_FIRST_YEAR = [
  `<p>(8.0 credits, including at least one 0.5 credit at the 400-level)</p>`,
  `<p><em>First year</em> (2.5 credits):<br />1. (${link("CSC108H1")}, ${link("CSC148H1")}, ${link("CSC165H1")}${OR}${link("CSC240H1")})/ (${link("CSC110Y1")}, ${link("CSC111H1")}); (${link("MAT148H1")}, ${link("MAT149H1")})/ ${link("MAT137Y1")}</p>`,
  `<p>Notes:</p>`,
  `<ol style="list-style-type: lower-alpha;"><li>Students with a strong background may omit ${link("CSC108H1")}.</li></ol>`,
  `<p><em>Second year</em> (2.5 credits):</p>`,
  `<p>2. ${link("CSC207H1")}, ${link("CSC236H1")}${OR}${link("CSC240H1")}</p>`,
].join(" ");

const GROUPED_CHOICE = [
  `<p>(3.0 credits)</p>`,
  `<p>1. 3.0 credits of courses in total selected from among the following groups:</p>`,
  `<ul><li><strong>Group A: </strong>Any 300-/ 400-level CSC course <em>except </em>${link("CSC369H1")}, and those listed in Group B</li></ul>`,
  `<ul><li><strong>Group B: </strong>${link("CSC299H1")}, ${link("CSC490H1")}</li></ul>`,
].join(" ");

const only = <T>(values: T[]): T => {
  expect(values).toHaveLength(1);
  return values[0]!;
};

const clausesOf = (completion: ProgramCompletion) =>
  completion.sections.flatMap((section) => section.clauses);

// ---------------------------------------------------------------------------
// Code / title helpers
// ---------------------------------------------------------------------------

describe("courseCreditWeight", () => {
  it("reads the session-length letter", () => {
    expect(courseCreditWeight("CSC108H1")).toBe(0.5);
    expect(courseCreditWeight("CSC110Y1")).toBe(1);
    expect(courseCreditWeight("CSC396Y0")).toBe(1);
  });

  it("handles four-letter UTSC codes", () => {
    expect(courseCreditWeight("CSCC69H3")).toBe(0.5);
  });

  it("returns null for non-course strings", () => {
    expect(courseCreditWeight("ASMAJ1689")).toBeNull();
    expect(courseCreditWeight("CSC108")).toBeNull();
    expect(courseCreditWeight("")).toBeNull();
  });
});

describe("courseSubject / courseLevel", () => {
  it("splits a code into subject and level", () => {
    expect(courseSubject("CSC373H1")).toBe("CSC");
    expect(courseLevel("CSC373H1")).toBe(300);
    expect(courseLevel("CSC108H1")).toBe(100);
    expect(courseLevel("CSC490H1")).toBe(400);
  });

  it("reads the fourth letter as the level on UTSC/UTM codes", () => {
    expect(courseLevel("CSCA08H3")).toBe(100);
    expect(courseLevel("CSCB36H3")).toBe(200);
    expect(courseLevel("CSCC69H3")).toBe(300);
    expect(courseLevel("CSCD01H3")).toBe(400);
  });

  it("returns null for malformed codes", () => {
    expect(courseSubject("nope")).toBeNull();
    expect(courseLevel("nope")).toBeNull();
    expect(courseLevel("CSCE01H3")).toBeNull();
  });

  it("reads the fourth letter of a UTSC code as its level, not its subject", () => {
    expect(["CSCA08H3", "CSCC24H3", "MGED50H3", "COPB50H3"].map(courseSubject)).toEqual([
      "CSC",
      "CSC",
      "MGE",
      "COP",
    ]);
  });
});

describe("parseProgramCode", () => {
  it("parses standard post codes", () => {
    expect(parseProgramCode("ASMAJ1689")).toMatchObject({
      code: "ASMAJ1689",
      prefix: "MAJ",
      number: "1689",
      stream: null,
      type: "major",
    });
  });

  it("trims trailing whitespace from the calendar value", () => {
    expect(parseProgramCode("ASSPE1053 ")?.code).toBe("ASSPE1053");
  });

  it("keeps stream suffix letters", () => {
    expect(parseProgramCode("ASMAJ1445C")).toMatchObject({
      code: "ASMAJ1445C",
      stream: "C",
      type: "major",
    });
  });

  it("accepts an internal space after AS", () => {
    expect(parseProgramCode("AS FOC1689")?.type).toBe("focus");
  });

  it("rejects values that are really program names", () => {
    expect(parseProgramCode("Focus in Green Chemistry")).toBeNull();
    expect(parseProgramCode("AS CHRM")).toBeNull();
    expect(parseProgramCode(null)).toBeNull();
  });

  it("maps every known prefix", () => {
    expect(parseProgramCode("ASSPE1689")?.type).toBe("specialist");
    expect(parseProgramCode("ASMIN0231")?.type).toBe("minor");
    expect(parseProgramCode("ASFOC1689G")?.type).toBe("focus");
    expect(parseProgramCode("ASCER1000")?.type).toBe("certificate");
  });
});

describe("inferProgramType", () => {
  it("reads the type out of a title or slug", () => {
    expect(inferProgramType("Biological Physics Specialist")).toBe("specialist");
    expect(inferProgramType("focus in green chemistry")).toBe("focus");
    expect(inferProgramType("Certificate in Human Resource Management")).toBe(
      "certificate",
    );
    expect(inferProgramType("Nothing useful here")).toBeNull();
  });

  it("prefers the most specific match", () => {
    // "Specialist" wins over the "Major" mentioned in a stream name.
    expect(inferProgramType("Data Science Specialist (Major stream)")).toBe(
      "specialist",
    );
  });
});

describe("parseProgramTitle", () => {
  it("strips the trailing code and lifts the degree parenthetical", () => {
    expect(
      parseProgramTitle("Computer Science Major (Science Program) - ASMAJ1689"),
    ).toEqual({ name: "Computer Science Major", degree: "science" });
  });

  it("recognises arts programs", () => {
    expect(parseProgramTitle("Greek Minor (Arts Program) - ASMIN2123")).toEqual({
      name: "Greek Minor",
      degree: "arts",
    });
  });

  it("keeps non-degree parentheticals", () => {
    expect(
      parseProgramTitle(
        "Certificate in Human Resource Management (Category 1) - AS CHRM",
      ),
    ).toEqual({
      name: "Certificate in Human Resource Management (Category 1)",
      degree: null,
    });
  });

  it("handles uncoded programs whose suffix repeats the name", () => {
    expect(
      parseProgramTitle("Focus in Green Chemistry - Focus in Green Chemistry"),
    ).toEqual({ name: "Focus in Green Chemistry", degree: null });
  });
});

// ---------------------------------------------------------------------------
// Completion parser
// ---------------------------------------------------------------------------

describe("parseCompletionRequirements", () => {
  it("always keeps the raw html", () => {
    const completion = parseCompletionRequirements(PHILOSOPHY_MINOR);
    expect(completion.rawHtml).toBe(PHILOSOPHY_MINOR);
  });

  it("reads the total from the leading parenthetical and drops that line", () => {
    const completion = parseCompletionRequirements(PHILOSOPHY_MINOR);
    expect(completion.totalCredits).toBe(4);
    expect(clausesOf(completion)).toHaveLength(2);
  });

  it("falls back to a credit figure elsewhere in the text", () => {
    const completion = parseCompletionRequirements(
      `<p>Students complete 7.0 credits as follows.</p> <p>1. ${link("PHL200Y1")}</p>`,
    );
    expect(completion.totalCredits).toBe(7);
  });

  it("leaves the total null when no credit figure is present", () => {
    const completion = parseCompletionRequirements(
      `<p>1. ${link("PHL200Y1")}</p>`,
    );
    expect(completion.totalCredits).toBeNull();
  });

  it("splits numbered clauses that share a paragraph via <br>", () => {
    const clauses = clausesOf(parseCompletionRequirements(PHILOSOPHY_MINOR));
    expect(clauses.map((clause) => clause.index)).toEqual(["1", "2"]);
  });

  it("parses a credit-quantified choice list", () => {
    const clause = clausesOf(parseCompletionRequirements(PHILOSOPHY_MINOR))[0]!;
    expect(clause.req).toEqual({
      kind: "chooseCredits",
      credits: 1,
      from: [
        { kind: "course", code: "PHL200Y1" },
        { kind: "course", code: "PHL205H1" },
        { kind: "course", code: "PHL275H1" },
      ],
    });
    expect(clause.credits).toBe(1);
    expect(clause.advisory).toBe(false);
  });

  it("treats 'including' as a subset rather than an additional requirement", () => {
    const clause = clausesOf(parseCompletionRequirements(PHILOSOPHY_MINOR))[1]!;
    // "to a total of 4.0 credits, including 1.0 credit at the 300+ level"
    expect(clause.credits).toBe(4);
    const req = clause.req as Extract<ProgramReq, { kind: "allOf" }>;
    expect(req.kind).toBe("allOf");
    // The calendar names no subject code, so the level minimum stays as text.
    // As a pool it would take 1.0 credit of any department's courses.
    expect(req.items).toEqual([
      expect.objectContaining({ kind: "pool", credits: 4 }),
      { kind: "text", text: "including 1.0 credit at the 300+ level" },
    ]);
  });

  it("strips zero-width spaces from clause text", () => {
    const clause = clausesOf(parseCompletionRequirements(PHILOSOPHY_MINOR))[0]!;
    expect(clause.text).not.toContain("​");
    expect(clause.text).toContain("PHL200Y1");
  });

  it("collects course codes per clause", () => {
    const clause = clausesOf(parseCompletionRequirements(PHILOSOPHY_MINOR))[0]!;
    expect(clause.courses).toEqual(["PHL200Y1", "PHL205H1", "PHL275H1"]);
  });

  it("also catches course codes that are not hyperlinked", () => {
    const completion = parseCompletionRequirements(
      `<p>1. ${link("CSC108H1")} or the UTM equivalent HIN211H5</p>`,
    );
    expect(clausesOf(completion)[0]!.courses).toEqual(["CSC108H1", "HIN211H5"]);
  });

  it("opens sections on <em> year headers and records their subtotals", () => {
    const completion = parseCompletionRequirements(CS_MAJOR_FIRST_YEAR);
    expect(
      completion.sections.map((section) => [section.label, section.credits]),
    ).toEqual([
      ["First year", 2.5],
      ["Second year", 2.5],
      ["Program minimums", null],
    ]);
  });

  it("parses grouped AND-pairs acting as one OR alternative", () => {
    const completion = parseCompletionRequirements(CS_MAJOR_FIRST_YEAR);
    const clause = completion.sections[0]!.clauses[0]!;
    const req = clause.req as Extract<ProgramReq, { kind: "allOf" }>;

    expect(req.kind).toBe("allOf");
    // (MAT148H1, MAT149H1)/MAT137Y1 -> OR of [AND-pair, MAT137Y1]
    const mat = req.items[1] as Extract<ProgramReq, { kind: "oneOf" }>;
    expect(mat.kind).toBe("oneOf");
    expect(mat.items).toContainEqual({ kind: "course", code: "MAT137Y1" });
    expect(mat.items[0]).toEqual({
      kind: "allOf",
      items: [
        { kind: "course", code: "MAT148H1" },
        { kind: "course", code: "MAT149H1" },
      ],
    });
  });

  it("sums course weights for an unambiguous AND clause", () => {
    const completion = parseCompletionRequirements(CS_MAJOR_FIRST_YEAR);
    // CSC207H1 (0.5) + (CSC236H1|CSC240H1) (0.5) = 1.0
    expect(completion.sections[1]!.clauses[0]!.credits).toBe(1);
  });

  it("marks lower-alpha list items as advisory", () => {
    const completion = parseCompletionRequirements(CS_MAJOR_FIRST_YEAR);
    const advisory = clausesOf(completion).filter((clause) => clause.advisory);
    expect(advisory.map((clause) => clause.text)).toContain(
      "Students with a strong background may omit CSC108H1 .",
    );
    expect(advisory.every((clause) => clause.req === null)).toBe(true);
  });

  it("marks Note paragraphs and consult-the-department prose as advisory", () => {
    const completion = parseCompletionRequirements(
      `<p>1. ${link("PHL200Y1")}</p> <p>Note: consult the department.</p> <p>Students are advised to take ${link("PHL205H1")}.</p>`,
    );
    const clauses = clausesOf(completion);
    expect(clauses.map((clause) => clause.advisory)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("merges <ul> group bullets into the clause they follow", () => {
    const completion = parseCompletionRequirements(GROUPED_CHOICE);
    const clause = only(clausesOf(completion));

    expect(clause.index).toBe("1");
    expect(clause.credits).toBe(3);
    const req = clause.req as Extract<ProgramReq, { kind: "chooseCredits" }>;
    expect(req.kind).toBe("chooseCredits");
    expect(req.credits).toBe(3);
    expect(req.from).toContainEqual({ kind: "course", code: "CSC299H1" });
    expect(req.from).toContainEqual({ kind: "course", code: "CSC490H1" });
  });

  it("treats bullets after an 'either' lead-in as whole alternatives", () => {
    const completion = parseCompletionRequirements(
      [
        `<p>(4.0 credits)</p>`,
        `<p>1. Completion of either</p>`,
        `<ul style="list-style-type: circle;">`,
        `<li>${link("CSC108H1")}, ${link("CSC148H1")}, ${link("CSC165H1")} or </li>`,
        `<li>${link("CSC110Y1")}, ${link("CSC111H1")}</li>`,
        `</ul>`,
      ].join(" "),
    );
    const clause = only(clausesOf(completion));

    // The lead-in has no courses of its own; it must not stay advisory.
    expect(clause.advisory).toBe(false);
    expect(clause.req).toEqual({
      kind: "oneOf",
      items: [
        {
          kind: "allOf",
          items: [
            { kind: "course", code: "CSC108H1" },
            { kind: "course", code: "CSC148H1" },
            { kind: "course", code: "CSC165H1" },
          ],
        },
        {
          kind: "allOf",
          items: [
            { kind: "course", code: "CSC110Y1" },
            { kind: "course", code: "CSC111H1" },
          ],
        },
      ],
    });
  });

  it("keeps both the subject and the level of a qualified pool", () => {
    const completion = parseCompletionRequirements(
      `<p>1. 2.0 credits from CSC courses at the 200-/300-/400 level</p>`,
    );
    expect(only(clausesOf(completion)).req).toMatchObject({
      kind: "pool",
      credits: 2,
      subject: "CSC",
      levels: [200, 300, 400],
    });
  });

  it("parses a level pool with exclusions", () => {
    const completion = parseCompletionRequirements(GROUPED_CHOICE);
    const req = only(clausesOf(completion)).req as Extract<
      ProgramReq,
      { kind: "chooseCredits" }
    >;
    expect(req.from).toContainEqual(
      expect.objectContaining({
        kind: "pool",
        subject: "CSC",
        levels: [300, 400],
        excludes: ["CSC369H1"],
      }),
    );
  });

  it("understands 300+ level as an open-ended minimum", () => {
    const completion = parseCompletionRequirements(
      `<p>1. 1.0 credit at the 300+ level ECO</p>`,
    );
    expect(only(clausesOf(completion)).req).toEqual({
      kind: "pool",
      credits: 1,
      subject: "ECO",
      minLevel: 300,
      description: "at the 300+ level ECO",
    });
  });

  it("reports full confidence when every clause is structured", () => {
    expect(parseCompletionRequirements(PHILOSOPHY_MINOR).confidence).toBe(
      "full",
    );
    expect(parseCompletionRequirements(GROUPED_CHOICE).confidence).toBe("full");
  });

  it("reports partial confidence when some clauses stay as text", () => {
    const completion = parseCompletionRequirements(
      `<p>1. ${link("PHL200Y1")}</p> <p>2. 1.0 credit arranged with the graduate coordinator</p>`,
    );
    expect(completion.confidence).toBe("partial");
  });

  it("reports no confidence when nothing structured is found", () => {
    const completion = parseCompletionRequirements(
      `<p>1. 2.0 credits arranged individually with the program coordinator</p>`,
    );
    expect(completion.confidence).toBe("none");
  });

  it("does not throw on empty or junk input", () => {
    expect(parseCompletionRequirements("").sections).toEqual([]);
    expect(() => parseCompletionRequirements("<p>((( unbalanced</p>")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

describe("notes inside a clause", () => {
  const only = (html: string) => clausesOf(parseCompletionRequirements(html))[0]!;

  it("keeps an either-or together around a grade or a recommendation", () => {
    expect(only("<p>1. MAT133Y1 (70%)/ MAT137Y1</p>").req).toEqual({
      kind: "oneOf",
      items: [
        {
          kind: "allOf",
          items: [{ kind: "course", code: "MAT133Y1" }, { kind: "text", text: "70%" }],
        },
        { kind: "course", code: "MAT137Y1" },
      ],
    });
    expect(only("<p>1. CHM135H1 (recommended)/ CHM151Y1</p>").req?.kind).toBe("oneOf");
  });

  it("reads a recommendation as advice", () => {
    expect(only("<p>STA130H1 is also strongly recommended.</p>").advisory).toBe(true);
    expect(only("<p>(AST121H1 recommended but not required)</p>").advisory).toBe(true);
    expect(
      only("<p>PHY131H1/ PHY151H1, PHY132H1/ PHY152H1 (PHY151H1, PHY152H1 recommended)</p>")
        .advisory,
    ).toBe(false);
  });

  it("keeps back-to-back quantities separate, unless one replaces the other", () => {
    const both = only(
      "<p>1. 0.5 credit from MUN200H1/ MUN201H1 0.5 credit from MUN220H1/ MUN221H1</p>",
    ).req;
    expect(both).toMatchObject({
      kind: "allOf",
      items: [{ kind: "chooseCredits" }, { kind: "chooseCredits" }],
    });
    expect(evaluateRequirement(both!, ["MUN220H1"])).toBe("partial");
    expect(evaluateRequirement(both!, ["MUN200H1", "MUN220H1"])).toBe("met");
  });

  it("finds a quantity in brackets", () => {
    expect(only("<p>1. Any 2 courses (1.0 credit) from GGR101H1, GGR107H1, GGR112H1</p>").req)
      .toMatchObject({ kind: "chooseCredits", credits: 1, from: { length: 3 } });
  });
});

function programFrom(html: string): DegreeProgram {
  return {
    id: "TEST0001",
    code: "TEST0001",
    slug: "test",
    title: "Test Program",
    name: "Test Program",
    degree: null,
    type: "major",
    sections: [],
    changed: "2026-01-01T00:00:00+00:00",
    url: "https://example.invalid/program/test",
    enrolmentRawHtml: null,
    completion: parseCompletionRequirements(html),
    courseCodes: [],
  };
}

const completedSet = (...codes: string[]): Record<string, number | null> =>
  Object.fromEntries(codes.map((code) => [code, null]));

describe("evaluateProgram", () => {
  const program = programFrom(PHILOSOPHY_MINOR);

  it("marks a choose-credits clause met once the target is reached", () => {
    const progress = evaluateProgram(
      program,
      completedSet("PHL200Y1"), // Y = 1.0 credit
      new Set(),
    );
    const clause = progress.clauses[programClauseKey(0, 0)]!;
    expect(clause.status).toBe("met");
    expect(clause.earnedCredits).toBe(1);
    expect(clause.matchedCourses).toEqual(["PHL200Y1"]);
  });

  it("marks it partial when only some of the target is earned", () => {
    const progress = evaluateProgram(
      program,
      completedSet("PHL205H1"), // H = 0.5 of the required 1.0
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 0)]!.status).toBe("partial");
  });

  it("marks it unmet when nothing matches", () => {
    const progress = evaluateProgram(program, completedSet("AST101H1"), new Set());
    expect(progress.clauses[programClauseKey(0, 0)]!.status).toBe("unmet");
  });

  it("never counts one course toward two clauses", () => {
    const progress = evaluateProgram(
      program,
      completedSet("PHL200Y1", "PHL301H1"),
      new Set(),
    );
    const first = progress.clauses[programClauseKey(0, 0)]!;
    const second = progress.clauses[programClauseKey(0, 1)]!;
    expect(first.matchedCourses).toEqual(["PHL200Y1"]);
    // "Additional philosophy courses" names no subject code to match against.
    expect(second.matchedCourses).toEqual([]);
    expect(second.status).toBe("unknown");
    expect(progress.earnedCredits).toBe(1);
  });

  it("caps a clause's contribution at its stated credits", () => {
    const html = `<p>(4.0 credits)</p> <p>1. 1.0 credit from the following: ${link("PHL200Y1")}${OR}${link("PHL210Y1")}</p>`;
    const progress = evaluateProgram(
      programFrom(html),
      completedSet("PHL200Y1", "PHL210Y1"), // 2.0 credits offered, 1.0 required
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 0)]!.earnedCredits).toBe(1);
    expect(progress.earnedCredits).toBe(1);
  });

  it("computes percent against the program total", () => {
    const progress = evaluateProgram(program, completedSet("PHL200Y1"), new Set());
    expect(progress.totalCredits).toBe(4);
    expect(progress.percent).toBe(25);
  });

  it("clamps percent to 100", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.0 credit)</p> <p>1. 2.0 credits from the following: ${link("PHL200Y1")}${OR}${link("PHL210Y1")}</p>`,
      ),
      completedSet("PHL200Y1", "PHL210Y1"),
      new Set(),
    );
    expect(progress.percent).toBe(100);
  });

  it("clamps program credits when a clause over-claims", () => {
    // Two clauses that together account for more than the program is worth.
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.0 credit)</p> <p>1. 1.0 credit at the 300+ level CSC<br />2. 1.0 credit at the 400+ level MAT</p>`,
      ),
      completedSet("CSC369H1", "CSC373H1", "MAT401H1", "MAT402H1"),
      new Set(),
    );
    expect(progress.earnedCredits).toBe(1);
    expect(progress.percent).toBe(100);
    // The clauses keep their exact figures.
    expect(progress.clauses[programClauseKey(0, 0)]!.earnedCredits).toBe(1);
    expect(progress.clauses[programClauseKey(0, 1)]!.earnedCredits).toBe(1);
  });

  it("returns a null percent when the total is unknown", () => {
    const progress = evaluateProgram(
      programFrom(`<p>1. ${link("PHL200Y1")}</p>`),
      completedSet("PHL200Y1"),
      new Set(),
    );
    expect(progress.totalCredits).toBeNull();
    expect(progress.percent).toBeNull();
  });

  it("honours explicit credit weights in the completed map", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(4.0 credits)</p> <p>1. 1.0 credit from the following: ${link("PHL205H1")}${OR}${link("PHL275H1")}</p>`,
      ),
      { PHL205H1: 1 }, // an H course transferred in as a full credit
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 0)]!.status).toBe("met");
  });

  it("respects manual overrides", () => {
    const key = programClauseKey(0, 0);
    const progress = evaluateProgram(program, {}, new Set([key]));
    expect(progress.clauses[key]).toMatchObject({ status: "met", manual: true });
    expect(progress.metClauses).toBe(1);
  });

  it("excludes advisory clauses from the clause counts", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>1. ${link("PHL200Y1")}</p> <p>Note: consult the department.</p>`,
      ),
      completedSet("PHL200Y1"),
      new Set(),
    );
    expect(progress.totalClauses).toBe(1);
    expect(progress.metClauses).toBe(1);
  });

  it("requires every item of an allOf clause", () => {
    const html = `<p>(1.0 credit)</p> <p>1. ${link("CSC207H1")}, ${link("CSC236H1")}</p>`;
    const partial = evaluateProgram(
      programFrom(html),
      completedSet("CSC207H1"),
      new Set(),
    );
    expect(partial.clauses[programClauseKey(0, 0)]!.status).toBe("partial");

    const met = evaluateProgram(
      programFrom(html),
      completedSet("CSC207H1", "CSC236H1"),
      new Set(),
    );
    expect(met.clauses[programClauseKey(0, 0)]!.status).toBe("met");
  });

  it("accepts any alternative of a oneOf clause", () => {
    const html = `<p>(0.5 credit)</p> <p>1. ${link("CSC236H1")}${OR}${link("CSC240H1")}</p>`;
    const progress = evaluateProgram(
      programFrom(html),
      completedSet("CSC240H1"),
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 0)]!.status).toBe("met");
  });

  it("matches pool clauses by subject and level", () => {
    const progress = evaluateProgram(
      programFrom(`<p>(1.0 credit)</p> <p>1. 1.0 credit at the 300+ level ECO</p>`),
      completedSet("ECO320H1", "ECO420H1", "ECO101H1", "CSC373H1"),
      new Set(),
    );
    const clause = progress.clauses[programClauseKey(0, 0)]!;
    expect(clause.status).toBe("met");
    // ECO101H1 is below the level; CSC373H1 is the wrong subject.
    expect(clause.matchedCourses.sort()).toEqual(["ECO320H1", "ECO420H1"]);
  });

  it("honours pool exclusions", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.0 credit)</p> <p>1. 1.0 credit from any 300-level CSC course except ${link("CSC373H1")}</p>`,
      ),
      completedSet("CSC373H1", "CSC369H1"),
      new Set(),
    );
    expect(
      progress.clauses[programClauseKey(0, 0)]!.matchedCourses,
    ).toEqual(["CSC369H1"]);
  });

  it("reports unknown rather than guessing for an unconstrained pool", () => {
    // "Additional philosophy courses" — a lowercase subject word we cannot map
    // to a course prefix, so the evaluator declines to match anything.
    const progress = evaluateProgram(
      programFrom(
        `<p>(4.0 credits)</p> <p>1. Additional philosophy courses, to a total of 4.0 credits.</p>`,
      ),
      completedSet("PHL200Y1"),
      new Set(),
    );
    const clause = progress.clauses[programClauseKey(0, 0)]!;
    expect(clause.status).toBe("unknown");
    expect(clause.matchedCourses).toEqual([]);
  });

  it("reports unknown for an unparseable text clause", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(2.0 credits)</p> <p>1. 2.0 credits arranged with the program coordinator</p>`,
      ),
      completedSet("PHL200Y1"),
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 0)]!.status).toBe("unknown");
  });

  it("serves explicit course lists before open-ended pools", () => {
    // CSC373H1 satisfies clause 1 exactly; the pool must take CSC369H1 instead.
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.5 credits)</p> <p>1. 1.0 credit at the 300+ level CSC<br />2. ${link("CSC373H1")}</p>`,
      ),
      completedSet("CSC373H1", "CSC369H1", "CSC301H1"),
      new Set(),
    );
    expect(progress.clauses[programClauseKey(0, 1)]!.matchedCourses).toEqual([
      "CSC373H1",
    ]);
    expect(
      progress.clauses[programClauseKey(0, 0)]!.matchedCourses,
    ).not.toContain("CSC373H1");
  });

  it("is deterministic across repeated evaluations", () => {
    const completed = completedSet("CSC301H1", "CSC369H1", "CSC373H1");
    const target = programFrom(
      `<p>(1.0 credit)</p> <p>1. 1.0 credit at the 300+ level CSC</p>`,
    );
    const first = evaluateProgram(target, completed, new Set());
    const second = evaluateProgram(target, completed, new Set());
    expect(first).toEqual(second);
  });

  it("returns an empty result for a program with no completion data", () => {
    const target = { ...programFrom(""), completion: null };
    const progress = evaluateProgram(target, completedSet("CSC108H1"), new Set());
    expect(progress).toEqual({
      totalCredits: null,
      earnedCredits: 0,
      percent: null,
      clauses: {},
      metClauses: 0,
      totalClauses: 0,
    });
  });

  it("handles an empty completed map", () => {
    const progress = evaluateProgram(program, {}, new Set());
    expect(progress.earnedCredits).toBe(0);
    expect(progress.metClauses).toBe(0);
    expect(progress.totalClauses).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Evaluator — how a clause claims courses
// ---------------------------------------------------------------------------

describe("evaluateProgram: oneOf claims one alternative", () => {
  it("takes only the best branch when the alternatives differ in weight", () => {
    // MAT135H1 (0.5) / MAT137Y1 (1.0). Having both must not earn 1.5 on a
    // clause worth at most 1.0, and the loser stays free for clause 2.
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.5 credits)</p> <p>1. ${link("MAT135H1")}${OR}${link("MAT137Y1")}<br />2. ${link("MAT135H1")}</p>`,
      ),
      completedSet("MAT135H1", "MAT137Y1"),
      new Set(),
    );

    const first = progress.clauses[programClauseKey(0, 0)]!;
    expect(first.matchedCourses).toEqual(["MAT137Y1"]);
    expect(first.earnedCredits).toBe(1);
    expect(first.status).toBe("met");
    expect(progress.clauses[programClauseKey(0, 1)]!.matchedCourses).toEqual([
      "MAT135H1",
    ]);
    expect(progress.earnedCredits).toBe(1.5);
  });

  it("prefers a fully-met branch over a partially-met one", () => {
    // (MAT135H1, MAT136H1)/MAT137Y1 with MAT136H1 missing: the complete branch
    // wins even though the incomplete one comes first.
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.5 credits)</p> <p>1. (${link("MAT135H1")}, ${link("MAT136H1")})${OR}${link("MAT137Y1")}<br />2. ${link("MAT135H1")}</p>`,
      ),
      completedSet("MAT135H1", "MAT137Y1"),
      new Set(),
    );

    const first = progress.clauses[programClauseKey(0, 0)]!;
    expect(first.status).toBe("met");
    expect(first.matchedCourses).toEqual(["MAT137Y1"]);
    expect(progress.clauses[programClauseKey(0, 1)]!.matchedCourses).toEqual([
      "MAT135H1",
    ]);
  });

  it("applies branch selection to a oneOf nested inside an allOf", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(2.0 credits)</p> <p>1. ${link("CSC207H1")}, ${link("MAT135H1")}${OR}${link("MAT137Y1")}<br />2. ${link("MAT135H1")}</p>`,
      ),
      completedSet("CSC207H1", "MAT135H1", "MAT137Y1"),
      new Set(),
    );

    expect(progress.clauses[programClauseKey(0, 0)]!.matchedCourses).toEqual([
      "CSC207H1",
      "MAT137Y1",
    ]);
    expect(progress.clauses[programClauseKey(0, 1)]!.matchedCourses).toEqual([
      "MAT135H1",
    ]);
  });
});

describe("evaluateProgram: pools that cannot be scored", () => {
  it("claims nothing so later clauses are not starved", () => {
    // The "additional CSC courses" pool has no credit target of its own and
    // its clause has no cap, so it can never report those credits — it must
    // not swallow the 400-level courses clause 2 needs.
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.5 credits)</p> <p>1. ${link("CSC301H1")}, and additional CSC courses at the 300+ level<br />2. 1.0 credit at the 400+ level CSC</p>`,
      ),
      completedSet("CSC301H1", "CSC413H1", "CSC420H1"),
      new Set(),
    );

    const open = progress.clauses[programClauseKey(0, 0)]!;
    expect(open.status).toBe("partial");
    // Only the course it names: the open pool claims nothing.
    expect(open.matchedCourses).toEqual(["CSC301H1"]);
    expect(open.earnedCredits).toBe(0.5);

    const scoreable = progress.clauses[programClauseKey(0, 1)]!;
    expect(scoreable.status).toBe("met");
    expect(scoreable.matchedCourses).toEqual(["CSC413H1", "CSC420H1"]);
  });

  it("still claims up to the target when the pool has one", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(1.0 credit)</p> <p>1. 0.5 credits at the 300+ level CSC</p>`,
      ),
      completedSet("CSC369H1", "CSC373H1"),
      new Set(),
    );

    const clause = progress.clauses[programClauseKey(0, 0)]!;
    expect(clause.status).toBe("met");
    expect(clause.matchedCourses).toEqual(["CSC369H1"]);
  });
});

describe("evaluateProgram: manual overrides", () => {
  const html = `<p>(4.0 credits)</p> <p>1. 2.0 credits from CSC courses at the 200-/300-/400 level</p>`;
  const key = programClauseKey(0, 0);

  it("counts a hand-ticked clause for what it is worth", () => {
    const progress = evaluateProgram(programFrom(html), {}, new Set([key]));

    expect(progress.clauses[key]).toMatchObject({
      status: "met",
      manual: true,
      earnedCredits: 2,
      requiredCredits: 2,
    });
    expect(progress.earnedCredits).toBe(2);
    expect(progress.percent).toBe(50);
  });

  it("does not double count courses the clause already claimed", () => {
    const progress = evaluateProgram(
      programFrom(html),
      completedSet("CSC207H1"),
      new Set([key]),
    );

    // 0.5 claimed + a 2.0 clause is still 2.0, not 2.5.
    expect(progress.clauses[key]!.earnedCredits).toBe(2);
    expect(progress.earnedCredits).toBe(2);
  });

  it("keeps the claimed figure when the clause's worth is unknown", () => {
    const progress = evaluateProgram(
      programFrom(
        `<p>(2.0 credits)</p> <p>1. ${link("CSC207H1")}, and additional CSC courses at the 300+ level</p>`,
      ),
      completedSet("CSC207H1"),
      new Set([key]),
    );

    expect(progress.clauses[key]).toMatchObject({
      status: "met",
      requiredCredits: null,
      earnedCredits: 0.5,
    });
  });
});

describe("evaluateProgram: claiming under a cap", () => {
  const html = `<p>(1.5 credits)</p> <p>1. 0.5 credits from the following: ${link("PHL200Y1")}${OR}${link("PHL205H1")}<br />2. ${link("PHL200Y1")}</p>`;

  it("prefers the alternative that fits the cap exactly", () => {
    const progress = evaluateProgram(
      programFrom(html),
      completedSet("PHL200Y1", "PHL205H1"),
      new Set(),
    );

    const first = progress.clauses[programClauseKey(0, 0)]!;
    expect(first.matchedCourses).toEqual(["PHL205H1"]);
    expect(first.earnedCredits).toBe(0.5);
    // The 1.0-credit Y course is left for the clause that needs it.
    expect(progress.clauses[programClauseKey(0, 1)]!.matchedCourses).toEqual([
      "PHL200Y1",
    ]);
  });

  it("counts an oversized course when nothing smaller is available", () => {
    const progress = evaluateProgram(
      programFrom(html),
      completedSet("PHL200Y1"),
      new Set(),
    );

    const first = progress.clauses[programClauseKey(0, 0)]!;
    expect(first.status).toBe("met");
    expect(first.matchedCourses).toEqual(["PHL200Y1"]);
    // Reported as 0.5 / 0.5: the clause is not worth more than it asks for.
    expect(first.earnedCredits).toBe(0.5);
  });
});

describe("evaluateRequirement", () => {
  it("distinguishes course completion from the credits earned", () => {
    const course = { kind: "course", code: "CIV382Y1" } as const;
    const weights = { CIV382Y1: 0 };
    expect(evaluateRequirement(course, [course.code], weights)).toBe("met");
    expect(evaluateRequirement(course, [], weights)).toBe("unmet");
    expect(evaluateRequirement(
      { kind: "chooseCredits", credits: 0.5, from: [course] },
      [course.code],
      weights,
    )).toBe("unmet");
  });

  it("is not held back by a label, nor met by a list that asks for nothing", () => {
    const algebra: ProgramReq = {
      kind: "allOf",
      items: [
        { kind: "text", text: "Algebra" },
        { kind: "course", code: "MAT223H1" },
      ],
    };
    const optional: ProgramReq = {
      kind: "chooseCredits",
      credits: 0,
      from: [{ kind: "course", code: "SLA117H1" }],
    };

    expect(evaluateRequirement(algebra, ["MAT223H1"])).toBe("met");
    expect(evaluateRequirement(algebra, [])).toBe("unmet");
    expect(evaluateRequirement(optional, [])).toBe("unknown");
    expect(
      evaluateRequirement({ kind: "allOf", items: [optional, algebra] }, ["MAT223H1"]),
    ).toBe("met");
  });

  const course = (code: string): ProgramReq => ({ kind: "course", code });
  // (MAT130H1 or MAT135H1) + MAT136H1 + MAT246H1
  const either: ProgramReq = {
    kind: "oneOf",
    items: [course("MAT130H1"), course("MAT135H1")],
  };
  const sequence: ProgramReq = {
    kind: "allOf",
    items: [either, course("MAT136H1"), course("MAT246H1")],
  };

  it("judges a nested group apart from the group around it", () => {
    const done = ["MAT135H1", "MAT136H1"];

    expect(evaluateRequirement(either, done)).toBe("met");
    expect(evaluateRequirement(sequence, done)).toBe("partial");
    expect(evaluateRequirement(sequence, [...done, "MAT246H1"])).toBe("met");
    expect(evaluateRequirement(either, [])).toBe("unmet");
  });

  it("counts one course per either/or towards a credit target", () => {
    const credit: ProgramReq = {
      kind: "chooseCredits",
      credits: 1,
      from: [either, course("MAT223H1")],
    };

    expect(evaluateRequirement(credit, ["MAT130H1", "MAT135H1"])).toBe("partial");
    expect(evaluateRequirement(credit, ["MAT130H1", "MAT223H1"])).toBe("met");
  });
});

describe("calendar credit groups", () => {
  it("recognizes archival full-course and FCE quantities without rewriting the source", () => {
    const program = programFrom(
      "<p>For students interested in the life sciences.</p>" +
        "<p>(2 full courses or their equivalent, including 1.0 FCE at the 300+ level).</p>" +
        "<p>First Year (1.0 FCE): BIO100Y1</p>" +
        "<p>Higher Years (1.0 FCE):</p>" +
        "<p>1. Additional 0.5 FCE at the 300+level from: CHM425H1, BIO301H1, CHM302H1</p>" +
        "<p>2. BIO401H1/ BIO402H1 or any other BIO/CHM 400-level course</p>",
    );
    const completion = program.completion!;
    expect(completion.totalCredits).toBe(2);
    expect(completion.sections[1]).toMatchObject({ label: "First Year", credits: 1 });
    expect(completion.sections[2]?.clauses[0]?.text).toContain("0.5 FCE");
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set());
    expect(run("BIO100Y1", "BIO301H1", "CHM425H1")).toMatchObject({
      metClauses: 4,
      totalClauses: 4,
      earnedCredits: 2,
    });
    expect(run("BIO100Y1", "BIO333H1", "PHL425H1").earnedCredits).toBe(1);
  });

  it("checks a punctuated minimum without charging extra for it or an approved alternative", () => {
    const program = programFrom(
      "<p>(0.5 credits, including 0.5 credit at the 300+ level).</p>" +
        "<p>Year 2 and Higher Years: 0.5 credit with an emphasis on writing: " +
        "WRR300H1/ ENG300H1 or another 0.5 credit course approved by the Department.</p>",
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set());
    expect(run("WRR300H1")).toMatchObject({
      totalClauses: 2,
      metClauses: 2,
      earnedCredits: 0.5,
    });
    expect(run("BIO300H1").earnedCredits).toBe(0);
  });

  it("resolves quoted credit caps with sentence punctuation inside the quotes", () => {
    const program = programFrom(
      "<p>1. Further studies: 1.0 credit from BIO301H1/BIO302H1/BIO303H1</p>" +
        "<p>Notes:</p><ul><li>Only 0.5 credit of BIO301H1/BIO302H1 may count toward " +
        "the major completion requirement of &quot;further studies.&quot;</li></ul>",
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set());
    expect(run("BIO301H1", "BIO302H1").earnedCredits).toBe(0.5);
    expect(run("BIO301H1", "BIO303H1").metClauses).toBe(1);
  });

  it("keeps decimal quantities intact without shifting saved clause keys", () => {
    const program = programFrom(
      "<p>2.5 credits, including 0.5 credit at the 300+ level</p>" +
        "<p>1.0 credit from BIO200H1, BIO201H1, BIO202H1</p>" +
        "<p>2. History, Culture, Society: 0.5 credit from HIS300H1/HIS301H1</p>",
    );
    const clauses = clausesOf(program.completion!);
    expect(clauses[0]).toMatchObject({ index: null, advisory: true, req: null });
    expect(clauses[1]).toMatchObject({ index: null, credits: 1 });
    const result = evaluateProgram(
      program,
      completedSet("HIS300H1", "ECO401H1"),
      new Set(),
    );
    expect(result).toMatchObject({
      totalClauses: 3,
      totalCredits: 2.5,
      earnedCredits: 0.5,
    });
    expect(result.clauses["0.2"]).toMatchObject({ status: "met", requiredCredits: 0.5 });
  });

  it("requires one alternative per group only when the group weights exhaust the target", () => {
    const groups = "BIO200H1/BIO201H1, BIO202H1/BIO203H1";
    const choice = (credits: number) =>
      clausesOf(
        parseCompletionRequirements(
          "<p>1. " + credits + " credits from " + groups + "</p>",
        ),
      )[0]!.req!;
    expect(evaluateRequirement(choice(1), ["BIO200H1", "BIO201H1"])).toBe("partial");
    expect(evaluateRequirement(choice(1), ["BIO200H1", "BIO203H1"])).toBe("met");
    expect(evaluateRequirement(choice(0.5), ["BIO203H1"])).toBe("met");
  });

  it("reserves named courses before a nested multi-subject pool", () => {
    const program = programFrom(
      "<p>1. 2.5 credits from (BIO100Y1, BIO200H1)/[(BIO101H1, BIO102H1)/BIO103Y1, " +
        "0.5 credit from BIO/CHM 200+ courses], (BIO210H1, BIO211H1)/BIO212Y1</p>",
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set()).clauses["0.0"]!;
    expect(run("BIO100Y1", "BIO103Y1", "BIO200H1").status).toBe("partial");
    expect(run("BIO103Y1", "BIO212Y1", "PHY300H1", "CHM100H1")).toMatchObject({
      status: "partial",
      earnedCredits: 2,
    });
    expect(run("BIO101H1", "BIO102H1", "BIO210H1", "BIO211H1", "CHM201H1").status).toBe(
      "met",
    );
    expect(run("BIO103Y1", "BIO212Y1", "BIO330H1").status).toBe("met");
    expect(run("BIO103Y1", "BIO330H1", "BIO340H1")).toMatchObject({
      status: "partial",
      earnedCredits: 1.5,
    });
  });

  it("links a later accepted list once and allows manual substitutions", () => {
    const program = programFrom(
      "<p>1. 0.5 credit with an emphasis on writing (list below)</p>" +
        "<p>Courses accepted towards this program’s writing requirement:<br/>" +
        "ENG200H1/ any WRR200+/ another course with permission from the chair</p>",
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set());
    expect(run("ENG200H1")).toMatchObject({
      totalClauses: 1,
      metClauses: 1,
      earnedCredits: 0.5,
    });
    expect(run("WRR310H1").metClauses).toBe(1);
    expect(run("WRR100H1", "ENG300H1").earnedCredits).toBe(0);
    expect(evaluateProgram(program, {}, new Set(["0.0"])).earnedCredits).toBe(0.5);
  });

  it("allocates a level minimum within its subject pool, never on top of it", () => {
    const program = programFrom(
      "<p>1. 1.0 credit from BIO courses at the 300+ level, including 0.5 credit at the 400-level</p>",
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set()).clauses["0.0"]!;
    expect(run("BIO301H1", "BIO302H1", "CHM410H1")).toMatchObject({
      status: "partial",
      earnedCredits: 0.5,
    });
    expect(run("BIO301H1", "BIO302H1", "BIO410H1")).toMatchObject({
      status: "met",
      earnedCredits: 1,
      matchedCourses: ["BIO410H1", "BIO301H1"],
    });
  });

  it("handles nested level minimums and a shared maximum across listed and pooled courses", () => {
    const program = programFrom(
      "<p>1. Electives: 1.5 credits including 1.0 credit at the 300+ level including " +
        "0.5 credit at the 400-level: BIO200H1/BIO201H1/BIO300H1/any BIO400-level course</p>" +
        "<p>Notes: Only 0.5 credit of BIO300H1/BIO400H1/BIO401Y1 may count toward the " +
        'program requirement of "electives".</p>',
    );
    const run = (...codes: string[]) =>
      evaluateProgram(program, completedSet(...codes), new Set()).clauses["0.0"]!;
    expect(run("BIO200H1", "BIO201H1", "BIO300H1").earnedCredits).toBe(1);
    expect(run("BIO200H1", "BIO300H1", "BIO400H1").earnedCredits).toBe(1);
    expect(run("BIO200H1", "BIO401Y1").earnedCredits).toBe(1);
    expect(run("BIO200H1", "BIO300H1", "BIO410H1").status).toBe("met");
  });
});

describe("current calendar requirements and reference lists", () => {
  it("prefers a labelled total to year subtotals and stops a note list at the next list", () => {
    const completion = parseCompletionRequirements(
      "<p>Program Course Requirements: 7.0 credits</p>" +
      "<p>First Year (2.0 credits):</p><ol><li>ECO101H1</li></ol>" +
      "<p>Notes :</p><ol><li>STA220H1 and STA255H1 are not accepted for the major.</li></ol>" +
      "<ol><li>ECO200Y1</li></ol>",
    );
    expect(completion.totalCredits).toBe(7);
    expect(clausesOf(completion).map((c) => c.credits)).toEqual([null, 0.5, null, null, 1]);
    const geography = parseCompletionRequirements(
      "<p>Methods Courses: All (1.0 credit) of GGR270H1, GGR271H1</p><p>Total credits: 7.0</p>",
    );
    expect(geography.totalCredits).toBe(7);
    expect(clausesOf(geography)[0]?.credits).toBe(1);
  });

  it("keeps the Creative Writing minor's level minimum checkable within its four credits", () => {
    const program = programFrom(
      "<p>4.0 ENG credits as follows, including at least 1.5 credits at the 300 level or above</p>" +
      "<ol><li>1.5 credits from the following: ENG110Y1; ENG210H1</li>" +
      "<li>0.5 credit from ENG289H1</li>" +
      "<li>2.0 credits from the following: CRE275H1; CRE276H1; CRE279H1; CRE280H1; ENG386H1</li></ol>",
    );
    const lower = completedSet(
      "ENG110Y1", "ENG210H1", "ENG289H1", "CRE275H1", "CRE276H1", "CRE279H1", "CRE280H1",
    );
    expect(evaluateProgram(program, lower, new Set())).toMatchObject({
      totalCredits: 4, earnedCredits: 4, totalClauses: 4, metClauses: 3,
      clauses: { "0.0": { status: "unknown", matchedCourses: [] }, "0.3": { status: "met" } },
    });
    expect(evaluateProgram(program, completedSet("ENG386H1"), new Set(["0.0"]))).toMatchObject({
      earnedCredits: 0.5,
      clauses: {
        "0.0": { status: "met", manual: true, earnedCredits: 0 },
        "0.3": { matchedCourses: ["ENG386H1"] },
      },
    });
    const plain = parseCompletionRequirements("<p>(4.0 GER credits)</p><p>GER370H1</p>");
    expect(clausesOf(plain)[0]).toMatchObject({ advisory: true, req: null });
  });

  it("keeps mandatory Notes checkable without charging the Geology level minimum twice", () => {
    const program = programFrom(
      "<p>ESS331H1</p><p>Notes:</p><ol>" +
      "<li>You may choose more than 2.5 credits from the list.</li>" +
      "<li>Students taking only PCL367H1 must take 1.5 credits from the electives list.</li>" +
      "<li>You need a minimum of 4.0 credits of 300/400-level courses.</li>" +
      "<li>Students must take 1.0 credit at the 400 level if pursuing this option.</li>" +
      "<li>At least 0.5 credit from PCL367H1 or PCL368H1 is required for the program, " +
      "however if desired the alternative course can be taken as a program elective.</li>" +
      "<li>At least 1.0 credit in mathematics is recommended.</li></ol>",
    );
    const courses = completedSet("ESS331H1", "PCL368H1", "BIO401Y1");
    expect(evaluateProgram(program, courses, new Set())).toMatchObject({
      totalClauses: 3, metClauses: 2, earnedCredits: 1,
      clauses: {
        "0.4": { status: "unknown", matchedCourses: [] },
        "0.6": { status: "met", matchedCourses: ["PCL368H1"] },
      },
    });
    expect(evaluateProgram(program, courses, new Set(["0.4"]))).toMatchObject({
      metClauses: 3, earnedCredits: 1,
      clauses: { "0.4": { status: "met", manual: true, earnedCredits: 0 } },
    });
  });

  it("keeps subject-qualified targets and resolves named lists without counting them twice", () => {
    const program = programFrom(
      "<p>7.0 ENG credits including 2.0 credits from 300+ level courses.</p>" +
      "<p>Courses must fulfill the following requirements:</p>" +
      "<p>1. 0.5 ENG/JWE credit from Theory, Language courses from list below</p>" +
      "<p>2. 0.5 ENG credit at the 400-level</p>" +
      "<p>Theory, Language : ENG201H1 ; JWE206H1 ; ENG280H1</p>",
    );
    expect(evaluateProgram(program, completedSet("JWE206H1", "ENG410H1"), new Set()))
      .toMatchObject({ totalCredits: 7, totalClauses: 3, metClauses: 2, earnedCredits: 1 });
    expect(clausesOf(program.completion!)[4]).toMatchObject({ advisory: true, req: null });
  });

  it("unions repeated group headings and keeps the level minimum of a group reference", () => {
    const clauses = clausesOf(parseCompletionRequirements(
      "<p>1. 1.0 credit from: Group A</p>" +
      "<p>2. 2.0 credits from Group B (including at least 1.0 credit at the 300+ level)</p>" +
      "<p>Group A: Methods 1</p><p>ANT210H1, ANT215H1</p>" +
      "<p>Group A: Methods 2</p><p>CHM317H1, ANT210H1</p>" +
      "<p>Group B: Advanced courses ANT320H1, ANT321H1</p>",
    ));
    expect(clauses[0]!.courses).toEqual(["ANT210H1", "ANT215H1", "CHM317H1"]);
    expect(evaluateRequirement(clauses[0]!.req!, ["ANT210H1", "CHM317H1"])).toBe("met");
    expect(clauses[1]!.req).toMatchObject({ credits: 2, minimums: [{ level: 300, credits: 1 }] });
    expect(clauses[1]!.courses).toEqual(["ANT320H1", "ANT321H1"]);
    expect(clauses.slice(2).every((c) => c.advisory)).toBe(true);
  });

  it("applies cluster exclusions and levels before matching courses", () => {
    const clauses = clausesOf(parseCompletionRequirements(
      "<p>1. 1.0 credit in PSY at the 300/400-level from Group 1 (any Cluster, excluding PSY304Y1)</p>" +
      "<p>2. 0.5 credit in PSY at the 400-level from Group 1 in Cluster A</p>" +
      "<p>Cluster A - Development</p><p>PSY210H1, PSY311H1, PSY410H1</p>" +
      "<p>Cluster B - Learning</p><p>PSY420H1</p>" +
      "<p>Cluster C - Methods</p><p>PSY304Y1, PSY316H1</p>",
    ));
    expect(evaluateRequirement(clauses[0]!.req!, ["PSY210H1", "PSY304Y1"])).toBe("unmet");
    expect(evaluateRequirement(clauses[0]!.req!, ["PSY311H1", "PSY420H1"])).toBe("met");
    expect(clauses[1]!.courses).toEqual(["PSY410H1"]);
  });

  it("distinguishes a substitution from a mandatory pair and honours explicit credit caps", () => {
    const [first, stats, capped] = clausesOf(parseCompletionRequirements(
      "<p>PSY100H1 (NOTE: We will also accept PSY100Y5 from UTM, or both of PSYA01H3 and PSYA02H3 together from UTSC)</p>" +
      "<p>PSY201H1 (or one of ECO220Y1 / STA220H1)</p>" +
      "<p>POL222H1 (or one of ECO220Y1, SOC202H1). Please note only 0.5 of ECO220Y1 will be accepted towards the program.</p>",
    ));
    expect(evaluateRequirement(first!.req!, ["PSYA01H3"])).toBe("partial");
    expect(evaluateRequirement(first!.req!, ["PSYA01H3", "PSYA02H3"])).toBe("met");
    expect(evaluateRequirement(stats!.req!, ["STA220H1"])).toBe("met");
    expect(capped).toMatchObject({ credits: 0.5, req: { kind: "chooseCredits" } });
  });

  it("keeps a level minimum within a mixed basket and excludes parenthesized exceptions", () => {
    const [biology, linguistics] = clausesOf(parseCompletionRequirements(
      "<p>1. 1.5 credits (1.0 credit must be at the 300+ level) from: BIO; CJH332H1; CSB (excluding CSB301H1, CSB302H1)</p>" +
      "<p>2. An additional 1.5 credits in LIN/JAL/JFL (excluding LIN200H1, LIN203H1, and LIN204H1)</p>",
    ));
    expect(biology!.credits).toBe(1.5);
    expect(evaluateRequirement(biology!.req!, ["BIO200H1", "BIO201H1", "CJH332H1"])).toBe("partial");
    expect(evaluateRequirement(biology!.req!, ["BIO200H1", "CSB301H1", "CJH332H1"])).toBe("partial");
    expect(evaluateRequirement(biology!.req!, ["BIO200H1", "CSB310H1", "CJH332H1"])).toBe("met");
    expect(evaluateRequirement(linguistics!.req!, ["LIN200H1", "LIN203H1", "LIN204H1"])).toBe("unmet");
    expect(evaluateRequirement(linguistics!.req!, ["JAL301H1", "LIN301H1", "JFL301H1"])).toBe("met");
  });

  it("counts a semicolon subtotal once and retains unresolved additional credits", () => {
    const [core, extra, unknown] = clausesOf(parseCompletionRequirements(
      "<p>1. 1.5 credits: BIO220H1; BIO230H1 / BIO255H1; BIO260H1 / HMB265H1</p>" +
      "<p>2. 4.5 additional credits from 300+ level ECO courses</p>" +
      "<p>3. 1.0 additional credit from a Group other than that used for requirement 2</p>",
    ));
    expect(core!.credits).toBe(1.5);
    expect(evaluateRequirement(core!.req!, ["BIO220H1", "BIO230H1", "BIO255H1"])).toBe("partial");
    expect(evaluateRequirement(core!.req!, ["BIO220H1", "BIO255H1", "HMB265H1"])).toBe("met");
    expect(extra).toMatchObject({ credits: 4.5, req: { kind: "pool", subject: "ECO", minLevel: 300 } });
    expect(unknown).toMatchObject({ credits: 1, advisory: false, req: { kind: "text" } });
  });

  it("keeps the elective target but does not require every example", () => {
    const [target, list] = clausesOf(parseCompletionRequirements(
      "<p>3. Other Electives (2.0 credits): Remaining credits from the SDS Electives Group.</p>" +
      "<p>ANT441H1, ANT456H1, CIN213H1</p>",
    ));
    expect(target).toMatchObject({ advisory: false, credits: 2 });
    expect(list).toMatchObject({ advisory: true, req: null, credits: null });
  });

  it("canonicalizes linked codes, ignores suggestions and resumes at a required section", () => {
    const clauses = clausesOf(parseCompletionRequirements(
      "<p>0.5 credit from <a href='/course/tmu130h1'>TMU130H1</a> / JMU210H1</p>" +
      "<p>Suggested Related Courses:</p><ol><li>CSC324H1, COG250Y1</li></ol>" +
      "<p>Required Courses:</p><p>CSC301H1</p>",
    ));
    expect(evaluateRequirement(clauses[0]!.req!, ["TMU130H1"])).toBe("met");
    expect(clauses.filter((c) => !c.advisory).map((c) => c.credits)).toEqual([0.5, 0.5]);
  });
});

describe("calendar totals and subtotals", () => {
  it("does not use a focus elective basket or a note about the parent program as its total", () => {
    const c = parseCompletionRequirements(
      "<p>Note: This may require extra 0.5 credits in addition to the 7.5 credits required for the Major.</p>" +
      "<p>Required Courses:</p><p>CSC318H1</p><p>1.5 credits from: CSC309H1, CSC413H1, CSC311H1</p>",
    );
    expect(c.totalCredits).toBeNull();
  });

  it("does not count the first year or an upper-level minimum as a variable program total", () => {
    const c = parseCompletionRequirements(
      "<p>(13.0-13.5 credits, including at least 1.5 credits at the 400-level)</p>" +
      "<p>First year (3.5 credits)</p><p>MAT137Y1</p>",
    );
    expect(c.totalCredits).toBeNull();
    expect(clausesOf(c)[0]?.advisory).toBe(true);
    expect(c.confidence).toBe("partial");
  });

  it("counts the common core and stream once each, retaining heading positions", () => {
    const c = parseCompletionRequirements(
      "<p>Core Biological Physics Courses (12.0 credits):</p><p>MAT137Y1</p>" +
      "<p>Additional Courses for the Immunology Stream (2.5 credits):</p><p>BIO230H1</p>",
    );
    expect(c.totalCredits).toBe(14.5);
    expect(clausesOf(c).map((x) => x.advisory)).toEqual([true, false, true, false]);
  });
});

it("keeps an initial basket separate from a second requirement", () => {
  const c = parseCompletionRequirements("<p>1.5 credits from: CSC309H1, CSC413H1, CSC311H1</p><p>CSC318H1</p>");
  expect(c.totalCredits).toBeNull();
});

it("keeps the History pathway decision manual without requiring both alternatives", () => {
  const c = parseCompletionRequirements(
    "<p>1.0 credit from one of the following pathways below:</p>" +
    "<p>a) Thesis Option: HIS475H1 and HIS476H1 taken in that order.</p>" +
    "<p>b) Coursework option: 1.0 credit of Senior Methodology courses</p>",
  );
  expect(clausesOf(c).map((x) => x.advisory)).toEqual([false, true, true]);
});
