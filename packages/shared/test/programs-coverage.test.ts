import { describe, expect, it } from "vitest";
import {
  evaluateProgram,
  requirementAccepts,
  type DegreeProgram,
  type ProgramClause,
  type ProgramReq,
} from "../src/programs";

const clause = (req: ProgramReq, credits: number | null = null): ProgramClause => ({
  index: null,
  text: "",
  req,
  credits,
  courses: [],
  advisory: false,
});

const atLeast: ProgramReq = {
  kind: "coverage",
  credits: 0.5,
  levels: [400],
  description: "at least 0.5 credit at the 400-level",
};

function program(...clauses: ProgramClause[]): DegreeProgram {
  return {
    id: "ASMAJ0000",
    completion: { rawHtml: "", totalCredits: 1.5, confidence: "full", sections: [{ label: null, credits: null, clauses }] },
  } as unknown as DegreeProgram;
}

const list = clause(
  {
    kind: "chooseCredits",
    credits: 1.5,
    from: ["CSC301H1", "CSC309H1", "CSC311H1", "CSC413H1"].map((code) => ({ kind: "course", code })),
  },
  1.5,
);

const evaluate = (subject: DegreeProgram, codes: string[], checks: string[] = []) =>
  evaluateProgram(subject, Object.fromEntries(codes.map((code) => [code, null])), new Set(checks));

describe("a minimum over the whole program", () => {
  it("is judged on the courses other clauses counted, without claiming any", () => {
    const major = program(list, clause(atLeast));
    const without = evaluate(major, ["CSC301H1", "CSC309H1", "CSC311H1"]);
    expect(without.clauses["0.0"]!.status).toBe("met");
    expect(without.clauses["0.1"]).toMatchObject({ status: "unmet", earnedCredits: 0, requiredCredits: null });

    const complete = evaluate(major, ["CSC301H1", "CSC309H1", "CSC413H1"]);
    expect(complete.clauses["0.1"]).toMatchObject({ status: "met", matchedCourses: [] });
    expect(complete).toMatchObject({ earnedCredits: 1.5, percent: 100, metClauses: 2 });
  });

  it("gives the same answer wherever the rule sits in the program", () => {
    const codes = ["CSC301H1", "CSC309H1", "CSC413H1"];
    expect(evaluate(program(clause(atLeast), list), codes).clauses["0.0"]!.status).toBe("met");
  });

  it("ignores a 400-level course from outside the program", () => {
    const major = program(list, clause(atLeast));
    const result = evaluate(major, ["CSC301H1", "CSC309H1", "CSC311H1", "HIS450H1"]);
    expect(result.clauses["0.1"]!.status).toBe("unmet");
  });

  it("stays unknown while an unreadable clause could be hiding the course", () => {
    const major = program(list, clause({ kind: "text", text: "approved research" }), clause(atLeast));
    const codes = ["CSC301H1", "CSC309H1", "CSC311H1"];
    expect(evaluate(major, [...codes, "CSC494H1"]).clauses["0.2"]!.status).toBe("unknown");
    expect(evaluate(major, codes).clauses["0.2"]!.status).toBe("unmet");
    expect(evaluate(major, codes, ["0.2"]).clauses["0.2"]).toMatchObject({ status: "met", manual: true });
  });

  it("checks several minimums together", () => {
    const both: ProgramReq = {
      kind: "allOf",
      items: [atLeast, { kind: "coverage", credits: 1, minLevel: 300, description: "1.0 at the 300+ level" }],
    };
    const major = program(list, clause(both));
    expect(evaluate(major, ["CSC301H1", "CSC309H1", "CSC413H1"]).clauses["0.1"]!.status).toBe("met");
    expect(evaluate(major, ["CSC301H1", "CSC309H1"]).clauses["0.1"]!.status).toBe("partial");
  });

  it("never offers a course of its own", () => {
    expect(requirementAccepts(atLeast, "CSC413H1")).toBe(false);
  });
});

describe("a list with a minimum that gives a course's former code", () => {
  it("counts the two codes once", () => {
    // AEMINENR: "GGR347H1 (formerly JGE347H1)", with at least one course from its own list.
    const course = (code: string): ProgramReq => ({ kind: "course", code });
    const renamed: ProgramReq = { kind: "oneOf", items: [course("GGR347H1"), course("JGE347H1")] };
    const minor = program(
      clause({
        kind: "chooseCredits",
        credits: 1.5,
        from: [renamed, course("FOR310H1"), course("APS510H1")],
        limit: { credits: 1, courses: ["GGR347H1", "JGE347H1", "FOR310H1"] },
      }),
    );
    const earned = (...codes: string[]) => evaluate(minor, codes).clauses["0.0"]!.earnedCredits;
    expect(earned("GGR347H1", "JGE347H1")).toBe(0.5);
    expect(earned("GGR347H1", "JGE347H1", "APS510H1")).toBe(1);
    expect(earned("GGR347H1", "FOR310H1", "APS510H1")).toBe(1.5);
    expect(earned("JGE347H1", "FOR310H1", "APS510H1")).toBe(1.5);
  });
});
