import { evaluateProgram, type DegreeProgram, type ProgramClause } from "@better-ttb/shared";
import { expect, it } from "vitest";

import { EMPTY_LIBRARY, mergeLibraries, normalizeLibrary } from "@/lib/sync/library";
import { useDegreePlanStore } from "./degree";

const row = (text: string, checkKey?: string): ProgramClause => ({
  index: null, text, req: null, credits: 0.5, courses: [], advisory: false, ...(checkKey && { checkKey }),
});

// What a refresh publishes after adding a row above two that students had checked.
const refreshed = {
  id: "ASSPE1536",
  completion: {
    rawHtml: "", totalCredits: null, confidence: "none",
    sections: [{
      label: null, credits: null,
      clauses: [row("Added", "t:0123456789abcdef"), row("First", "0.0"), row("Second", "0.1")],
    }],
  },
} as unknown as DegreeProgram;

const manual = () => {
  const saved = new Set(useDegreePlanStore.getState().manualOverrides.ASSPE1536);
  return Object.values(evaluateProgram(refreshed, {}, saved).clauses).map((clause) => clause.manual);
};

it("reads checks saved by row and adds new ones without disturbing them", () => {
  useDegreePlanStore.setState({ manualOverrides: { ASSPE1536: ["0.1"] } });
  expect(manual()).toEqual([false, false, true]);

  const { overrideKey } = evaluateProgram(refreshed, {}, new Set()).clauses["0.0"]!;
  useDegreePlanStore.getState().toggleOverride("ASSPE1536", overrideKey);
  expect(manual()).toEqual([true, false, true]);

  // Accounts keep both kinds of key, also when a device that only knows rows
  // saves a change of its own.
  const { manualOverrides } = useDegreePlanStore.getState();
  const here = normalizeLibrary({ version: 1, overrides: manualOverrides });
  expect(here.overrides).toEqual({ ASSPE1536: ["0.1", "t:0123456789abcdef"] });
  const base = { ...EMPTY_LIBRARY, overrides: { ASSPE1536: ["0.1"] } };
  const merged = mergeLibraries(base, here, { ...base, overrides: { ASSPE1536: ["0.1", "0.0"] } });
  expect([...merged.overrides.ASSPE1536!].sort()).toEqual(["0.0", "0.1", "t:0123456789abcdef"]);
});
