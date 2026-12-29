import { describe, expect, it } from "vitest";

import {
  EMPTY_LIBRARY,
  LIBRARY_VERSION,
  NewerLibraryError,
  addToAccount,
  changesSince,
  mergeLibraries,
  normalizeLibrary,
  type Library,
} from "@/lib/sync/library";
import { createPlan, pinCourse, chooseSection, type Plan } from "@/stores/plan";

function plan(id: string, name: string, ...codes: string[]): Plan {
  return codes.reduce((next, code) => pinCourse(next, code, "F"), createPlan(name, undefined, id));
}

function library(parts: Partial<Library>): Library {
  return { ...EMPTY_LIBRARY, ...parts };
}

const names = ({ plans }: Library) => plans.map(({ name }) => name);
const codes = ({ pinned }: Plan) => pinned.map(({ courseCode }) => courseCode);

describe("mergeLibraries", () => {
  const base = library({
    plans: [plan("a", "Good", "CSC207H1", "MAT224H1"), plan("b", "Backup", "CSC236H1")],
    completed: { CSC148H1: 80, MAT137Y1: null },
    programs: ["ASMAJ1689"],
    overrides: { ASMAJ1689: ["0:1"] },
  });

  it("keeps changes to different courses in the same plan", () => {
    const here = library({ ...base, plans: [plan("a", "Good", "CSC207H1", "MAT224H1", "STA247H1"), base.plans[1]!] });
    const there = library({ ...base, plans: [plan("a", "Good", "CSC207H1"), base.plans[1]!] });
    const merged = mergeLibraries(base, here, there);

    expect(codes(merged.plans[0]!)).toEqual(["CSC207H1", "STA247H1"]);
  });

  it("keeps section choices made on each side", () => {
    const start = base.plans[0]!;
    const merged = mergeLibraries(
      base,
      library({ ...base, plans: [chooseSection(start, "CSC207H1", "F", "LEC", "LEC0101"), base.plans[1]!] }),
      library({ ...base, plans: [chooseSection(start, "CSC207H1", "F", "TUT", "TUT0201"), base.plans[1]!] }),
    );

    expect(merged.plans[0]!.pinned[0]!.chosen).toEqual({ LEC: "LEC0101", TUT: "TUT0201" });
  });

  it("takes the edit made here when both changed the same thing", () => {
    const rename = (name: string) => library({ ...base, plans: [{ ...base.plans[0]!, name }, base.plans[1]!] });

    expect(names(mergeLibraries(base, rename("Here"), rename("There")))[0]).toBe("Here");
  });

  it("deletes what one side deleted and the other left alone", () => {
    const here = library({ ...base, plans: [base.plans[0]!], completed: { CSC148H1: 80 }, programs: [] });
    const merged = mergeLibraries(base, here, library({ ...base, breadth: { XYZ100H1: 2 } }));

    expect(names(merged)).toEqual(["Good"]);
    expect(merged.completed).toEqual({ CSC148H1: 80 });
    expect(merged.programs).toEqual([]);
    expect(merged.breadth).toEqual({ XYZ100H1: 2 });
  });

  it("keeps a plan that was edited on one side and deleted on the other", () => {
    const edited = library({ ...base, plans: [base.plans[0]!, plan("b", "Backup", "CSC236H1", "EAS100Y1")] });
    const deleted = library({ ...base, plans: [base.plans[0]!] });

    expect(names(mergeLibraries(base, edited, deleted))).toEqual(["Good", "Backup"]);
    expect(names(mergeLibraries(base, deleted, edited))).toEqual(["Good", "Backup"]);
  });

  it("unlinks a new variation when its main plan was deleted elsewhere", () => {
    const here = library({ ...base, plans: [...base.plans, { ...plan("v", "Variation 1", "CSC236H1"), variantOf: "b" }] });
    const merged = mergeLibraries(base, here, library({ ...base, plans: [base.plans[0]!] }));

    expect(merged.plans.find(({ id }) => id === "v")).not.toHaveProperty("variantOf");
  });

  it("gives the same answer when run again on its own result", () => {
    const here = library({ ...base, plans: [plan("a", "Good", "STA247H1")] });
    const there = library({ ...base, plans: [...base.plans, plan("c", "New", "PSY100H1")] });
    const merged = mergeLibraries(base, here, there);

    expect(mergeLibraries(base, merged, there)).toEqual(merged);
  });
});

describe("addToAccount", () => {
  it("adds a browser's plans to what the account has", () => {
    const { library: merged } = addToAccount(
      library({ plans: [plan("x", "Dream", "CSC207H1")], completed: { CSC108H1: 90 }, programs: ["ASMAJ1165"] }),
      library({ plans: [plan("y", "Good", "MAT224H1")], completed: { MAT137Y1: 70 }, programs: ["ASMAJ1689"] }),
    );

    expect(names(merged)).toEqual(["Good", "Dream"]);
    expect(merged.completed).toEqual({ CSC108H1: 90, MAT137Y1: 70 });
    expect(merged.programs).toEqual(["ASMAJ1689", "ASMAJ1165"]);
  });

  it("keeps both when two browsers' first plans share an id and name", () => {
    const local = [
      plan("initial-plan", "Plan 1", "CSC207H1"),
      { ...plan("v", "Variation 1", "CSC236H1"), variantOf: "initial-plan" },
    ];
    const { library: merged, planIds } = addToAccount(
      library({ plans: local }),
      library({ plans: [plan("initial-plan", "Plan 1", "MAT224H1")] }),
    );
    const newId = planIds.get("initial-plan");

    expect(names(merged)).toEqual(["Plan 1", "Plan 1 (2)", "Variation 1"]);
    expect(new Set(merged.plans.map(({ id }) => id)).size).toBe(3);
    expect(merged.plans[1]!.id).toBe(newId);
    expect(merged.plans[2]!.variantOf).toBe(newId);
  });

  it("leaves out the empty plan a new browser starts with", () => {
    const fresh = library({ plans: [createPlan("Plan 1", undefined, "initial-plan")] });
    const real = library({ plans: [plan("y", "Good", "MAT224H1")] });

    expect(names(addToAccount(fresh, real).library)).toEqual(["Good"]);
    expect(names(addToAccount(real, fresh).library)).toEqual(["Good"]);
  });

  it("doesn't add the same plans twice", () => {
    const local = library({ plans: [plan("x", "Dream", "CSC207H1")] });
    const once = addToAccount(local, library({ plans: [plan("y", "Good", "MAT224H1")] })).library;

    expect(addToAccount(once, once).library).toEqual(once);
    expect(names(addToAccount(local, once).library)).toEqual(["Good", "Dream"]);
  });

  it("prefers the account's grade, unless it has none", () => {
    const { library: merged } = addToAccount(
      library({ completed: { CSC108H1: 90, MAT137Y1: 60 } }),
      library({ completed: { CSC108H1: null, MAT137Y1: 70 } }),
    );

    expect(merged.completed).toEqual({ CSC108H1: 90, MAT137Y1: 70 });
  });
});

describe("changesSince", () => {
  it("keeps only what was added or edited", () => {
    const base = library({ plans: [plan("a", "Good", "CSC207H1")], completed: { CSC148H1: 80 }, programs: ["P1"] });
    const now = library({
      plans: [...base.plans, plan("b", "New", "MAT224H1")],
      completed: { CSC148H1: 80, STA247H1: null },
      programs: ["P1", "P2"],
    });

    expect(changesSince(base, now)).toMatchObject({
      plans: [{ id: "b" }],
      completed: { STA247H1: null },
      programs: ["P2"],
    });
  });
});

describe("normalizeLibrary", () => {
  it("survives junk", () => {
    expect(normalizeLibrary({ version: 1, plans: "no", completed: 4, breadth: { A: 9 } })).toEqual(EMPTY_LIBRARY);
    expect(normalizeLibrary(null)).toEqual(EMPTY_LIBRARY);
  });

  it("refuses data from a newer version of the app", () => {
    expect(() => normalizeLibrary({ version: LIBRARY_VERSION + 1, plans: [] })).toThrow(NewerLibraryError);
  });
});

describe("calendar selections across devices", () => {
  it("merges by program code while keeping each edition's checks separate", () => {
    const base = library({ programs: ["ASMAJ1165", "ASMIN1333"] });
    const local = library({
      programs: ["ASMAJ1165@2025-26", "ASMIN1333"],
      overrides: { "ASMAJ1165@2025-26": ["0.2"] },
    });
    const remote = library({
      programs: ["ASMAJ1165@2024-25", "ASMIN1333@2023-24"],
      overrides: { "ASMAJ1165@2024-25": ["0.3"] },
    });
    const merged = mergeLibraries(base, local, remote);
    expect(merged.programs).toEqual(["ASMAJ1165@2025-26", "ASMIN1333@2023-24"]);
    expect(merged.overrides).toEqual({ ...local.overrides, ...remote.overrides });
    expect(addToAccount(local, remote).library.programs).toEqual(remote.programs);
  });
});

it("bounds the synced size of long Engineering requirements and retains unrelated edits", () => {
  const old = `ae:0:${JSON.stringify(["Year 1", { text: "Elective ".repeat(1_000) }])}`;
  const data = normalizeLibrary(library({
    completed: { CSC108H1: null },
    overrides: { AECIVBASC: [old] },
  }));
  expect(JSON.stringify(data.overrides).length).toBeLessThan(64);
  expect(data.overrides.AECIVBASC).toHaveLength(1);
  expect(data.completed).toEqual({ CSC108H1: null });
  expect(normalizeLibrary(data)).toEqual(data);
});
