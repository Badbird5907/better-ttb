import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

/**
 * Real prerequisites, corequisites and recommended preparation from the 2026-27
 * calendars. Each has transcripts with the answer a person gave after reading
 * the text: "CSC148H1:63" is a course with its mark.
 */
interface RequisiteCase {
  /** The first course with this text. */
  course: string;
  text: string;
  cases: Record<string, "met" | "unmet" | "unknown">;
}

const entries: RequisiteCase[] = JSON.parse(
  readFileSync(new URL("./__fixtures__/requisite-cases.json", import.meta.url), "utf8"),
);

describe("requisites as the calendars word them", () => {
  it.each(entries)("$course", ({ text, cases }) => {
    const { root } = parseRequisite(text);
    const answers = Object.keys(cases).map((transcript) => {
      const completed = transcript.split(" ").filter(Boolean).map((entry) => {
        const [code, grade] = entry.split(":") as [string, string | undefined];
        return [code, grade ? Number(grade) : null] as const;
      });
      return [transcript, evaluateReq(root, Object.fromEntries(completed))];
    });
    expect(Object.fromEntries(answers), text).toEqual(cases);
  });
});
