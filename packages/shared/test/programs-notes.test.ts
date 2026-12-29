import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements, requirementAccepts } from "../src";
import type { DegreeProgram } from "../src";

function parse(...lines: string[]) {
  return parseCompletionRequirements("<p>(9.0 credits)</p><ol>" +
    lines.map((text) => `<li>${text}</li>`).join("") + "</ol>");
}

function clause(text: string) {
  return parse(text).sections[0]!.clauses[0]!;
}

function progress(text: string, codes: string) {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  const program = { id: "ASMAJ0000", completion: parse(text) } as DegreeProgram;
  return evaluateProgram(program, completed, new Set()).clauses["0.0"]!;
}

describe("deleted calendar wording", () => {
  it.each(["strike", "s", "del", 'span style="text-decoration: line-through"'])(
    "ignores %s for credit and suggestions while keeping the printed row (ASMIN2743)",
    (tag) => {
      const line = `1.0 credit from: STS248H1, <${tag}><a href="/course/VIC274H1">VIC274H1</a></${tag.split(" ")[0]}>, STS301H1`;
      expect(clause(line).text).toContain("VIC274H1");
      expect(clause(line).courses).toEqual(["STS248H1", "STS301H1"]);
      expect(progress(line, "STS248H1 VIC274H1").status).toBe("partial");
      expect(progress(line, "STS248H1 STS301H1").status).toBe("met");
    },
  );

  it("keeps the slot of a deleted rule", () => {
    const rows = parse("<del>VIC274H1</del>", "STS301H1").sections[0]!.clauses;
    expect(rows[0]).toMatchObject({ text: "VIC274H1", advisory: true, courses: [] });
    expect(rows[1]?.text).toBe("STS301H1");
  });
});
