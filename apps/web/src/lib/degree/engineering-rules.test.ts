import { readFileSync } from "node:fs";
import {
  evaluateProgram,
  type Course,
  type ProgramCatalog,
  type ProgramProgress,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, type RequisiteGraph } from "@/lib/requisites/graph";

import { engineeringCourseWeight } from "./projection";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const found = catalog.programs.find((p) => p.id === id);
  if (!found?.completion) throw new Error(`Missing curriculum for ${id}`);
  return found;
}

/** Courses weighed the way the program card weighs them. None is offered unless the graph has it. */
function progress(id: string, courses: string[], graph: RequisiteGraph | null = null) {
  const weight = engineeringCourseWeight(program(id), graph);
  return evaluateProgram(
    program(id),
    Object.fromEntries(courses.map((code) => [code, weight(code)])),
    new Set(),
  );
}

/** The clause whose text starts with `start`, and how far along it is. */
function clause(id: string, start: string, evaluated: ProgramProgress = progress(id, [])) {
  for (const [s, { label, clauses }] of program(id).completion!.sections.entries()) {
    const c = clauses.findIndex((entry) => entry.text.startsWith(start));
    if (c >= 0) return { ...clauses[c]!, label, progress: evaluated.clauses[`${s}.${c}`] };
  }
  throw new Error(`No clause in ${id} starts with ${start}`);
}

describe("Engineering credit weights", () => {
  // AECERCOM: "minimum of 3 courses from the list outlined below"; TEP320H1 and
  // TEP449H1 are listed at 0.50 but don't run in 2026-27.
  it.each([
    ["AECERCOM", ["TEP320H1", "TEP324H1", "TEP449H1"], 1.5],
    ["AECERLEAD", ["TEP448H1", "TEP449H1", "TEP322H1"], 1.5],
    ["AECERFORE", ["APS441H1", "MIE304H1"], 1],
    ["AECERNUC", ["CHE568H1", "AER507H1"], 1],
    ["AECERPHEN", ["APS470H1", "HST209H1", "CIV577H1"], 1.5],
  ])("counts %s options that have no current offering", (id, courses, credits) => {
    expect(progress(id, courses).earnedCredits).toBe(credits);
  });

  it("uses the clause for a choice that has no weight of its own", () => {
    // "Students are able to substitute MAT186H1 with the online calculus course APS162H1."
    expect(clause("AEINDBASC", "MAT186H1", progress("AEINDBASC", ["APS162H1"])).progress).toMatchObject({
      status: "met",
      earnedCredits: 0.5,
    });
    // AEMINADVM lists CHE488H1 in prose only.
    expect(progress("AEMINADVM", ["CHE488H1"]).earnedCredits).toBe(0.5);
  });

  it("prefers this year's offering and never guesses a weight for an unlisted course", () => {
    const graph = buildRequisiteGraph([
      { code: "TEP320H1", maxCredit: 0.25, sectionCode: "F" } as Course,
    ]);
    expect(engineeringCourseWeight(program("AECERCOM"), graph)("TEP320H1")).toBe(0.25);
    expect(engineeringCourseWeight(program("AECERCOM"), null)("CSC108H1")).toBe(0);
    // A required row still outranks its offering.
    expect(engineeringCourseWeight(program("AECIVBASC"), null)("CIV201H1")).toBe(0.2);
  });
});
