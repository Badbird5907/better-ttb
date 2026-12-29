import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { mergeLibraries, EMPTY_LIBRARY } from "@/lib/sync/library";
import { migrateDegreePlanState } from "@/stores/degree";
import { CURRENT_CALENDAR, programCatalogKey, programInYear, programKey, programYear } from "./calendar";
import { loadProgramCatalog, resetProgramCatalogCache } from "./use-programs";

// Follow the README's steps for the next calendar: copy programs.json to
// programs/2026-27.json, then add the new year first.
vi.mock("./calendar-years", () => ({ CALENDAR_YEARS: ["2027-28", "2026-27", "2025-26"] }));

beforeEach(() => {
  vi.stubGlobal("fetch", async (path: string) => {
    const file = path === "/programs/2026-27.json" ? "/programs.json" : path;
    return new Response(readFileSync(new URL("../../../public" + file, import.meta.url), "utf8"));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetProgramCatalogCache();
});

const NEXT = "2027-28" as typeof CURRENT_CALENDAR;

it("keeps programs saved before the new calendar on 2026–27", async () => {
  expect(CURRENT_CALENDAR).toBe(NEXT);
  // Every way a program was saved up to 2026–27, including one without a code.
  for (const id of ["ASMAJ1165", "focus-data-science-business"]) {
    expect(programYear(id)).toBe("2026-27");
    expect(programCatalogKey(id)).toBe("2026-27");
    const { programs } = await loadProgramCatalog(programCatalogKey(id));
    expect(programs.some((program) => program.id === id)).toBe(true);
  }
  expect(programYear("ASMAJ1165@2025-26")).toBe("2025-26");
});

it("gives programs in the new calendar an id with their year", async () => {
  const { programs } = await loadProgramCatalog(NEXT);
  expect(programs.every((program) => program.id.endsWith("@2027-28"))).toBe(true);
  expect(programCatalogKey("ASMAJ1165@2027-28")).toBe(NEXT);
  // Switching there and back returns to the id the saved checks belong to.
  const moved = programInYear("ASMAJ1165", NEXT);
  expect(moved).toBe("ASMAJ1165@2027-28");
  expect(programInYear(moved, "2026-27")).toBe("ASMAJ1165");
  expect(programKey(moved)).toBe("ASMAJ1165");
});

it("leaves the single Engineering, UTM and UTSC catalogues without a year", async () => {
  for (const id of ["AEELEBASC", "ERMAJ2070", "SCMAJ1688C"]) {
    expect(programInYear(id, NEXT)).toBe(id);
    expect(programYear(id)).toBe(NEXT);
  }
  const { programs } = await loadProgramCatalog("engineering");
  expect(programs.some((program) => program.id === "AEELEBASC")).toBe(true);
});

it("reads and syncs both kinds of id, and still treats them as one program", () => {
  const saved = { selectedPrograms: ["ASMAJ1165"], manualOverrides: { ASMAJ1165: ["0.1"], "ASMAJ1165@2027-28": ["0.2"] } };
  expect(migrateDegreePlanState(saved)).toMatchObject(saved);

  const base = { ...EMPTY_LIBRARY, programs: ["ASMAJ1165"] };
  const merged = mergeLibraries(
    base,
    { ...base, programs: ["ASMAJ1165@2027-28"] },
    { ...base, programs: ["ASMAJ1165", "ASMIN1333"] },
  );
  expect(merged.programs).toEqual(["ASMAJ1165@2027-28", "ASMIN1333"]);
});
