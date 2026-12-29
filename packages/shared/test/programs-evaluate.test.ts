import { describe, expect, it } from "vitest";
import {
  courseCreditWeight,
  evaluateProgram,
  evaluateRequirement,
  parseCompletionRequirements,
  programClauseKey,
  requirementAccepts,
  type DegreeProgram,
  type ProgramClause,
  type ProgramReq,
} from "../src/programs";

// Requirements are built by hand, so these tests cover how courses are counted
// and not how the calendar is read. Clause texts are the calendar's, shortened.
type Item = ProgramReq | string;
type Pool = Extract<ProgramReq, { kind: "pool" }>;

const req = (item: Item): ProgramReq =>
  typeof item === "string" ? { kind: "course", code: item } : item;
const text = (value: string): ProgramReq => ({ kind: "text", text: value });
const all = (...items: Item[]): ProgramReq => ({ kind: "allOf", items: items.map(req) });
const either = (...items: Item[]): ProgramReq => ({ kind: "oneOf", items: items.map(req) });
const choose = (credits: number, ...from: Item[]): ProgramReq =>
  ({ kind: "chooseCredits", credits, from: from.map(req) });
const pool = (credits: number | null, spec: Partial<Pool>): ProgramReq =>
  ({ kind: "pool", credits, description: "", ...spec });

function clause(wording: string, item: Item | null, credits: number | null = null): ProgramClause {
  return {
    index: null,
    text: wording,
    req: item === null ? null : req(item),
    credits,
    courses: [],
    advisory: false,
  };
}

function program(totalCredits: number | null, ...clauses: ProgramClause[]): DegreeProgram {
  return {
    id: "ASMAJ0000",
    completion: {
      rawHtml: "",
      totalCredits,
      confidence: "full",
      sections: [{ label: null, credits: null, clauses }],
    },
  } as unknown as DegreeProgram;
}

/** "CSC108H1", or "BIOB90H3=0" for a course with a published weight. */
function done(codes: string): Record<string, number | null> {
  return Object.fromEntries(
    codes.split(" ").filter(Boolean).map((entry) => {
      const [code, weight] = entry.split("=");
      return [code!, weight === undefined ? null : Number(weight)];
    }),
  );
}

function evaluate(subject: DegreeProgram, codes: string) {
  const progress = evaluateProgram(subject, done(codes), new Set());
  const rows = subject.completion!.sections[0]!.clauses.map(
    (_, index) => progress.clauses[programClauseKey(0, index)]!,
  );
  return { ...progress, rows, statuses: rows.map((row) => row.status) };
}

/** Status of a clause on its own. */
const statusOf = (item: ProgramClause, codes: string) =>
  evaluate(program(null, item), codes).statuses[0];

describe("pools that name no subject", () => {
  // ASSPE1478 (Economics)
  const economics = clause(
    "4.5 credits from 300-level or higher ECO courses",
    pool(4.5, { minLevel: 300 }),
    4.5,
  );

  it("claims no course from another department (ASSPE1478)", () => {
    const { rows, earnedCredits } = evaluate(
      program(12, economics),
      "HIS301H1 HIS302H1 HIS303H1 HIS304H1 HIS305H1 HIS306H1 HIS307H1 HIS308H1 HIS309H1",
    );
    expect(rows[0]).toMatchObject({ status: "unknown", earnedCredits: 0, matchedCourses: [] });
    expect(earnedCredits).toBe(0);
  });

  it("leaves the course for the clause that names it (ERSPE1384)", () => {
    const { rows } = evaluate(
      program(
        null,
        clause(
          "14.5 credits are required, of which at least 1.0 must be at the 400 level",
          all(choose(14.5, text("are required")), pool(1, { levels: [400] })),
          14.5,
        ),
        clause("1.0 credit from: ECO400Y5, ECO411H5", choose(1, "ECO400Y5", "ECO411H5"), 1),
      ),
      "ECO400Y5",
    );
    expect(rows[0]).toMatchObject({ status: "unknown", earnedCredits: 0, matchedCourses: [] });
    expect(rows[1]).toMatchObject({ status: "met", matchedCourses: ["ECO400Y5"] });
  });

  it("doesn't call a choice unmet when it includes such a pool (ASMAJ2015)", () => {
    const politics = clause(
      "0.5 credit at the 200+ level in Canadian Politics",
      choose(0.5, "POL220H1", pool(null, { minLevel: 200 })),
      0.5,
    );
    expect(statusOf(politics, "IMM250H1")).toBe("unknown");
    expect(statusOf(politics, "POL220H1")).toBe("met");
  });

  it("still counts any subject for a prerequisite, and named subjects here", () => {
    const anySubject = pool(1, { minLevel: 300 });
    expect(requirementAccepts(anySubject, "HIS301H1")).toBe(true);
    expect(requirementAccepts(all("ECO101H1", anySubject), "HIS301H1")).toBe(false);
    expect(statusOf(
      clause("1.0 CLA credit at the 300+ level", pool(1, { subject: "CLA", minLevel: 300 }), 1),
      "CLA301H5 CLA302H5",
    )).toBe("met");
  });

  it("reports a choice with nothing we can match as unknown (ERMAJ1034)", () => {
    const required = clause("8.0 credits are required", choose(8, text("are required")), 8);
    expect(statusOf(required, "POL401H5")).toBe("unknown");
    expect(statusOf(clause("1.0 credit from HIS101H1", choose(1, "HIS101H1"), 1), "POL401H5"))
      .toBe("unmet");
  });
});

describe("options that need two courses", () => {
  // ASMIN2543 (Environmental Chemistry)
  const chemistry = clause(
    "1.0 credit from: CHM217H1, (CHM236H1, CHM237H1)/ CHM238Y1, CHM247H1",
    choose(1, "CHM217H1", all("CHM236H1", "CHM237H1"), "CHM238Y1", "CHM247H1"),
    1,
  );

  it("does not finish a choice with half of one (ASMIN2543)", () => {
    const { rows } = evaluate(program(4, chemistry), "CHM217H1 CHM236H1");
    // The half still counts as progress.
    expect(rows[0]).toMatchObject({ status: "partial", earnedCredits: 1 });
    expect(statusOf(chemistry, "CHM236H1 CHM237H1")).toBe("met");
    expect(statusOf(chemistry, "CHM217H1 CHM247H1")).toBe("met");
  });

  it("does not combine halves of different options (ERSPE2470)", () => {
    const calculus = clause(
      "1.0 credit from the following combinations: (MAT132H5 and MAT134H5), (MAT135H5 and MAT136H5)",
      choose(1, all("MAT132H5", "MAT134H5"), all("MAT135H5", "MAT136H5")),
      1,
    );
    expect(statusOf(calculus, "MAT132H5 MAT135H5")).toBe("partial");
    expect(statusOf(calculus, "MAT135H5 MAT136H5")).toBe("met");
  });

  it("asks for both courses even when one reaches the credits (SCSPE2431J)", () => {
    const calculus = clause(
      "0.5 credit in Calculus from: MATA34H3 or [MATA30H3 and MATA36H3]",
      choose(0.5, "MATA34H3", all("MATA30H3", "MATA36H3")),
      0.5,
    );
    expect(statusOf(calculus, "MATA30H3")).toBe("partial");
    expect(statusOf(calculus, "MATA34H3")).toBe("met");
    expect(statusOf(calculus, "MATA30H3 MATA36H3")).toBe("met");
  });

  it("prefers finished options and other courses over a half", () => {
    const { rows } = evaluate(program(4, chemistry), "CHM217H1 CHM236H1 CHM247H1");
    expect(rows[0]).toMatchObject({ status: "met", matchedCourses: ["CHM217H1", "CHM247H1"] });
  });

  // "BIOC10H3 Cell Biology or BIOC12H3 ..." can reach us as a pair.
  it("stays unsure when the half has unread prose in it (SCSPE1203)", () => {
    const cell = clause(
      "0.5 credit from: BIOC10H3 Cell Biology or BIOC12H3",
      choose(0.5, all("BIOC10H3", text("Cell Biology or"), "BIOC12H3")),
      0.5,
    );
    expect(statusOf(cell, "BIOC10H3")).toBe("unknown");
    // It is still a start on a clause that asks for more.
    expect(statusOf(clause("", all("BIOB10H3", cell.req!)), "BIOC10H3")).toBe("partial");
  });
});

describe("text at the start of a clause", () => {
  it("isn't skipped when it holds the amount (ASMIN1645, ASMAJ0338, ERMIN2364)", () => {
    const english = clause(
      "4.0 ENG credits, including 1.0 credit from 300+ level ENG courses",
      all(text("4.0 ENG credits"), pool(1, { subject: "ENG", minLevel: 300 })),
      1,
    );
    expect(statusOf(english, "ENG384Y1")).toBe("partial");

    const portuguese = clause(
      "6.5 additional PRT credits, of which up to 1.0 credit may be taken from: PRT100Y1, SPA100Y1",
      all(text("6.5 additional PRT credits"), choose(1, "PRT100Y1", "SPA100Y1")),
      1,
    );
    expect(statusOf(portuguese, "PRT100Y1")).toBe("partial");

    const biology = clause(
      "2.0 additional Biology credits, at least 1.0 credit at the 300/400 level",
      all(text("2.0 additional Biology credits"), pool(1, { levels: [300, 400] })),
    );
    expect(statusOf(biology, "POL405Y5")).toBe("unknown");
  });

  it("is skipped when it is only a label", () => {
    for (const label of ["Capstone Course", "Year 4 (one half course)", "Up to 1.0 credit"]) {
      expect(statusOf(clause(`${label}: ENV411H1`, all(text(label), "ENV411H1"), 0.5), "ENV411H1"))
        .toBe("met");
    }
  });

  it("is enough once the courses beside it reach the amount (ERMAJ0728)", () => {
    const literature = clause(
      "1.0 ENG credits from ENG215H5 or ENG252Y5 or ENG255H5",
      all(text("1.0 ENG credits from"), either("ENG215H5", "ENG252Y5", "ENG255H5")),
    );
    expect(statusOf(literature, "ENG215H5")).toBe("partial");
    expect(statusOf(literature, "ENG252Y5")).toBe("met");
  });
});

describe("courses worth something other than 0.5 or 1.0", () => {
  it("gives UTSC co-op courses no credit, offered or not", () => {
    expect(["COPB50H3", "COPC01H3", "COP30H3", "COPB10Y3"].map(courseCreditWeight))
      .toEqual([0, 0, 0, 0]);
    expect(["CSCB07H3", "CPSB01Y3", "COG200H1", "CSC110Y1"].map(courseCreditWeight))
      .toEqual([0.5, 1, 0.5, 1]);

    // SCSPE1166T: "These courses have no credit weight".
    const { rows, earnedCredits } = evaluate(
      program(null, clause("COPB50H3, COPC01H3, COPC03H3", all("COPB50H3", "COPC01H3", "COPC03H3"))),
      "COPB50H3=0 COPC01H3 COPC03H3",
    );
    expect(earnedCredits).toBe(0);
    expect(rows[0]!.status).toBe("met");
  });

  it("doesn't fill a credit choice with a 0.0-credit course (SCMAJ0215)", () => {
    const biology = clause(
      "1.5 credits from: BIOC10H3, BIOC14H3, BIOC90H3 (CR/NCR 0.0 credit), BIOC99H3",
      choose(1.5, "BIOC10H3", "BIOC14H3", "BIOC90H3", "BIOC99H3"),
      1.5,
    );
    const { rows } = evaluate(program(null, biology), "BIOC10H3 BIOC14H3 BIOC90H3=0");
    expect(rows[0]).toMatchObject({ status: "partial", earnedCredits: 1 });
    expect(statusOf(biology, "BIOC10H3 BIOC14H3 BIOC90H3=0 BIOC99H3")).toBe("met");
  });

  it("still wants a required 0.0-credit course, even in a full clause", () => {
    const core = clause("BIOB10H3 and BIOB90H3 (0.0 credit)", all("BIOB10H3", "BIOB90H3"), 0.5);
    expect(statusOf(core, "BIOB10H3")).toBe("partial");
    expect(statusOf(core, "BIOB10H3 BIOB90H3=0")).toBe("met");
    // The same as a row of its own, whether or not the row says 0.0 credits.
    for (const credits of [0, null]) {
      expect(evaluate(program(null, clause("BIOB90H3", "BIOB90H3", credits)), "BIOB90H3=0").rows[0])
        .toMatchObject({ status: "met", earnedCredits: 0 });
    }
  });
});

describe("percent", () => {
  // Focus in Practical Chemical Analysis
  const focus = program(
    2.5,
    clause("CHM217H1", "CHM217H1", 0.5),
    clause("CHM317H1", "CHM317H1", 0.5),
    clause(
      "Additional courses to a total of 2.5 credits from: CHM338H1, CHM410H1, CHM441H1, PHC489Y1",
      choose(2.5, "CHM338H1", "CHM410H1", "CHM441H1", "PHC489Y1"),
    ),
  );

  it("stays below 100 while a requirement is open (Practical Chemical Analysis)", () => {
    const open = evaluate(focus, "CHM338H1 CHM410H1 CHM441H1 PHC489Y1");
    expect(open.earnedCredits).toBe(2.5);
    expect(open.percent).toBe(99);
    const finished = evaluate(focus, "CHM338H1 CHM410H1 CHM441H1 PHC489Y1 CHM217H1 CHM317H1");
    expect(finished.percent).toBe(100);
  });

  it("counts a hand-ticked requirement as closed", () => {
    const progress = evaluateProgram(
      focus,
      done("CHM338H1 CHM410H1 CHM441H1 PHC489Y1"),
      new Set(["0.0", "0.1"]),
    );
    expect(progress.percent).toBe(100);
  });
});

describe("which clause a course counts towards", () => {
  // ASCER1500 (Sustainability certificate)
  const sustainability = [
    clause("Foundations Course (0.5 credit): ENV222H1", "ENV222H1", 0.5),
    clause(
      "1.5 credits, chosen from at least two of the four clusters below: INS240Y1, ENV463H1, MCS326H1",
      choose(1.5, text("chosen from at least two of the four clusters below"), "INS240Y1", "ENV463H1", "MCS326H1"),
      1.5,
    ),
    clause("Capstone Course: 0.5 credit from: ENV411H1, ENV463H1", choose(0.5, "ENV411H1", "ENV463H1"), 0.5),
  ];

  it("leaves a course to the clause that has no other (ASCER1500)", () => {
    const { rows, percent } = evaluate(
      program(2.5, ...sustainability),
      "ENV222H1 INS240Y1 MCS326H1 ENV463H1",
    );
    expect(rows.map((row) => row.matchedCourses)).toEqual([
      ["ENV222H1"],
      ["INS240Y1", "MCS326H1"],
      ["ENV463H1"],
    ]);
    expect(percent).toBe(100);
  });

  it("gives the course to the first clause while nothing can replace it", () => {
    const { statuses } = evaluate(program(2.5, ...sustainability), "INS240Y1 ENV463H1");
    expect(statuses).toEqual(["unmet", "met", "unmet"]);
  });

  it("takes a course from an unfinished clause to finish another", () => {
    const { rows } = evaluate(program(2.5, ...sustainability), "ENV463H1");
    expect(rows[1]).toMatchObject({ status: "unmet", matchedCourses: [] });
    expect(rows[2]).toMatchObject({ status: "met", matchedCourses: ["ENV463H1"] });
  });

  it("leaves a course where it is when moving it would cost credits", () => {
    const { statuses, earnedCredits } = evaluate(
      program(
        null,
        clause("AAA101Y1, AAA102H1", all("AAA101Y1", "AAA102H1"), 1.5),
        clause("0.5 credit from: AAA101Y1, AAA103H1", choose(0.5, "AAA101Y1", "AAA103H1"), 0.5),
      ),
      "AAA101Y1",
    );
    expect(statuses).toEqual(["partial", "unmet"]);
    expect(earnedCredits).toBe(1);
  });

  it("passes courses along a chain of clauses", () => {
    const chain = program(
      null,
      clause("AAA101H1/ AAA102H1", either("AAA101H1", "AAA102H1"), 0.5),
      clause("AAA102H1/ AAA103H1", either("AAA102H1", "AAA103H1"), 0.5),
      clause("AAA101H1", "AAA101H1", 0.5),
      clause("AAA102H1", "AAA102H1", 0.5),
    );
    expect(evaluate(chain, "AAA101H1 AAA102H1").statuses.filter((s) => s === "met")).toHaveLength(2);
    // Only the mandatory courses are left for the last two clauses.
    const two = program(null, ...chain.completion!.sections[0]!.clauses.slice(0, 3));
    expect(evaluate(two, "AAA101H1 AAA102H1 AAA103H1").statuses).toEqual(["met", "met", "met"]);
  });

  it("moves a full-year course where only it fits (ERMAJ0151)", () => {
    const religion = program(
      null,
      clause("1.5 RLG credits at the 300+ level", pool(1.5, { subject: "RLG", minLevel: 300 }), 1.5),
      clause("1.0 RLG credit at the 400 level", pool(1, { subject: "RLG", levels: [400] }), 1),
    );
    expect(evaluate(religion, "RLG301H5 RLG302H5 RLG303H5 RLG497Y5").statuses).toEqual(["met", "met"]);
  });

  it("lets a clause that needs one course give up a longer one (ASSPE1160)", () => {
    const statistics = program(
      10,
      clause("PSY201H1 (or one of ECO220Y1/ IRW220H1)", either("PSY201H1", "ECO220Y1", "IRW220H1")),
      clause("PSY202H1 (or one of ECO220Y1/ STA221H1)", either("PSY202H1", "ECO220Y1", "STA221H1")),
    );
    const { rows } = evaluate(statistics, "ECO220Y1 IRW220H1");
    expect(rows.map((row) => row.matchedCourses)).toEqual([["IRW220H1"], ["ECO220Y1"]]);
  });

  it("serves clauses that can be finished before those that can't (ERMIN2023)", () => {
    const { rows } = evaluate(
      program(
        null,
        clause(
          "4.0 credits are required, including 1.0 ENG credit at the 300/400 level",
          all(choose(4, text("are required")), pool(1, { subject: "ENG", levels: [300, 400] })),
          4,
        ),
        clause(
          "0.5 credit from ENG218H5 or ENG319H5 0.5 credit from CCT courses",
          all(choose(0.5, "ENG218H5", "ENG319H5"), pool(0.5, { subject: "CCT" })),
          1,
        ),
      ),
      "ENG319H5 CCT109H5",
    );
    expect(rows[1]).toMatchObject({ status: "met", matchedCourses: ["ENG319H5", "CCT109H5"] });
    expect(rows[0]!.matchedCourses).toEqual([]);
  });

  it("keeps a pool that has no size out of its neighbours' courses (ASMAJ1141)", () => {
    const core = clause(
      "1.0 credit from the core group: CAR215H1, CSE341H1, CSE345H1, CSE445H1, at least 0.5 of it at the 400-level",
      all(
        choose(1, "CAR215H1", "CSE341H1", "CSE345H1", "CSE445H1"),
        pool(null, { subject: "CSE", levels: [400] }),
      ),
      1,
    );
    const { rows } = evaluate(program(7, core), "CAR215H1 CSE341H1 CSE445H1 CSE446H1");
    // The part we can check is met. The level is left for the student.
    expect(rows[0]).toMatchObject({ status: "partial", earnedCredits: 1 });
    expect(rows[0]!.matchedCourses).not.toContain("CSE446H1");
    // On its own in a clause, the clause's credits are its size.
    expect(statusOf(clause("0.5 credit: CSE 400-level", pool(null, { subject: "CSE", levels: [400] }), 0.5), "CSE446H1"))
      .toBe("met");
  });
});

describe("a course that two clauses require", () => {
  // ASMAJ2148 (Drama) repeats its first-year courses in a later summary.
  const drama = program(
    8,
    clause("DRM101Y1", "DRM101Y1", 1),
    clause("DRM220Y1", "DRM220Y1", 1),
    clause("Foundations DRM101Y1, DRM220Y1", all(text("Foundations"), "DRM101Y1", "DRM220Y1")),
  );

  it("satisfies both and is credited once (ASMAJ2148, ERMAJ0727)", () => {
    const { rows, statuses, earnedCredits } = evaluate(drama, "DRM101Y1 DRM220Y1");
    expect(statuses).toEqual(["met", "met", "met"]);
    expect(earnedCredits).toBe(2);
    expect(rows.map((row) => row.matchedCourses)).toEqual([["DRM101Y1"], ["DRM220Y1"], []]);
    expect(evaluate(drama, "DRM101Y1").statuses).toEqual(["met", "unmet", "partial"]);
  });

  it("does not extend to a course that is only an option", () => {
    const { statuses } = evaluate(
      program(
        null,
        clause("0.5 credit from: STA237H1, STA257H1", choose(0.5, "STA237H1", "STA257H1"), 0.5),
        clause("STA257H1", "STA257H1", 0.5),
        clause("STA257H1/ STA259H1", either("STA257H1", "STA259H1"), 0.5),
      ),
      "STA257H1",
    );
    expect(statuses.filter((status) => status === "met")).toHaveLength(1);
  });
});

describe('"N credits, including X"', () => {
  // ASMIN1407 (Diaspora and Transnational Studies)
  const diaspora = clause(
    "1.0 DTS credit at the 300-level, including DTS300H1",
    all("DTS300H1", pool(1, { subject: "DTS", levels: [300] })),
    1,
  );

  it("counts X within the N credits (ASMIN1407)", () => {
    const { rows } = evaluate(program(4, diaspora), "DTS300H1 DTS314H1");
    expect(rows[0]).toMatchObject({
      status: "met",
      earnedCredits: 1,
      matchedCourses: ["DTS300H1", "DTS314H1"],
    });
    expect(statusOf(diaspora, "DTS300H1")).toBe("partial");
    expect(statusOf(diaspora, "DTS314H1 DTS315H1")).toBe("partial");
  });

  it("stays met when another course is added", () => {
    expect(statusOf(diaspora, "DTS300H1 DTS390Y1")).toBe("met");
    expect(statusOf(diaspora, "DTS300H1 DTS390Y1 DTS314H1")).toBe("met");
  });

  it("works for a list of named courses too", () => {
    const seminars = clause(
      "1.0 credit from: CAS310H1, CAS320H1, including CAS400H1",
      all("CAS400H1", choose(1, "CAS310H1", "CAS320H1", "CAS400H1")),
      1,
    );
    expect(statusOf(seminars, "CAS400H1 CAS310H1")).toBe("met");
    expect(statusOf(seminars, "CAS310H1 CAS320H1")).toBe("partial");
  });

  it("checks each level minimum on its own (ASMAJ1451)", () => {
    const latin = clause(
      "4.0 credits from LAT courses, of which 1.0 credit must be at the 300-level and 1.0 credit at the 400-level",
      {
        kind: "chooseCredits",
        credits: 4,
        from: [pool(null, { subject: "LAT" })],
        minimums: [
          { level: 300, credits: 1, exact: true },
          { level: 400, credits: 1, exact: true },
        ],
      },
      4,
    );
    const lower = "LAT201H1 LAT202H1 LAT203H1 LAT204H1";
    expect(statusOf(latin, `${lower} LAT341H1 LAT342H1 LAT430H1 LAT435H1`)).toBe("met");
    expect(statusOf(latin, `${lower} LAT430H1 LAT435H1 LAT440H1 LAT445H1`)).toBe("partial");
    expect(statusOf(latin, `${lower} LAT341H1 LAT342H1 LAT343H1 LAT430H1`)).toBe("partial");
  });

  it("adds X on top when the clause is worth more than N", () => {
    const plus = clause(
      "DTS300H1 and 1.0 DTS credit at the 300-level",
      all("DTS300H1", pool(1, { subject: "DTS", levels: [300] })),
      1.5,
    );
    expect(statusOf(plus, "DTS300H1 DTS314H1")).toBe("partial");
    expect(statusOf(plus, "DTS300H1 DTS314H1 DTS315H1")).toBe("met");
  });
});

describe("evaluateRequirement", () => {
  it("applies the same rules to one part of a clause", () => {
    const pairs = choose(1, all("MAT132H5", "MAT134H5"), all("MAT135H5", "MAT136H5"));
    expect(evaluateRequirement(pairs, ["MAT132H5", "MAT135H5"])).toBe("partial");
    expect(evaluateRequirement(pairs, ["MAT132H5", "MAT134H5"])).toBe("met");
  });
});

describe("any transcript", () => {
  // Overlapping choices, pools, pairs, a repeated course, Y courses and subsets.
  const subjects = ["AAA", "BBB"];
  const codes = subjects.flatMap((subject) => [
    ...[101, 102, 201, 202, 301, 302, 401, 402].map((number) => `${subject}${number}H1`),
    `${subject}250Y1`,
    `${subject}490Y1`,
  ]);
  const mixed = program(
    6,
    clause("", all("AAA101H1", either("AAA102H1", "BBB102H1")), 1),
    clause("", choose(1, "AAA201H1", "AAA202H1", "BBB201H1", "AAA250Y1"), 1),
    clause("", choose(1, all("AAA301H1", "AAA302H1"), "BBB301H1", "BBB302H1", "BBB490Y1"), 1),
    clause("", pool(1, { subject: "AAA", minLevel: 300 }), 1),
    clause("", pool(1, { subjects, levels: [400] }), 1),
    clause("", all("BBB201H1", pool(1, { subject: "BBB", levels: [200] })), 1),
    clause("", all(text("Summary"), "AAA101H1", "BBB201H1")),
    clause("", either("AAA250Y1", "BBB202H1", "AAA202H1"), null),
  );

  // Small seeded generator, so a failure can be repeated.
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const shuffled = (items: readonly string[]) =>
    items.map((item) => [random(), item] as const).sort(([a], [b]) => a - b).map(([, item]) => item);
  const transcripts = Array.from({ length: 400 }, () =>
    shuffled(codes).slice(0, 1 + Math.floor(random() * 14)));

  it("gives the same result in any order", () => {
    for (const transcript of transcripts) {
      expect(evaluate(mixed, shuffled(transcript).join(" "))).toEqual(evaluate(mixed, transcript.join(" ")));
    }
  });

  it("never credits a course twice", () => {
    for (const transcript of transcripts) {
      const { rows } = evaluate(mixed, transcript.join(" "));
      const counted = rows.flatMap((row) => row.matchedCourses);
      expect(new Set(counted).size).toBe(counted.length);
      const worth = counted.reduce((sum, code) => sum + courseCreditWeight(code)!, 0);
      expect(rows.reduce((sum, row) => sum + row.earnedCredits, 0)).toBeLessThanOrEqual(worth);
    }
  });

  it("never leaves the student worse off after one more course", () => {
    for (const transcript of transcripts) {
      const before = evaluate(mixed, transcript.join(" "));
      const extra = codes.find((code) => !transcript.includes(code))!;
      const after = evaluate(mixed, [...transcript, extra].join(" "));
      // Fewer finished clauses are fine only for more credits, and the reverse.
      const met = after.metClauses - before.metClauses;
      const credits = after.earnedCredits - before.earnedCredits;
      expect(met >= 0 || credits > 0).toBe(true);
      expect(credits >= 0 || met > 0).toBe(true);
    }
  });

  it("reads a calendar page the same way", () => {
    // ASMIN1407, through the parser.
    const completion = parseCompletionRequirements(
      "<p>(4.0 credits)</p><p>1. DTS200Y1<br />2. 1.0 DTS credit at the 300-level, including DTS300H1</p>",
    );
    const { statuses } = evaluate({ ...mixed, completion }, "DTS200Y1 DTS300H1 DTS314H1");
    expect(statuses).toEqual(["met", "met"]);
  });
});
