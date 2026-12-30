import { readFileSync } from "node:fs";
import { evaluateProgram } from "@better-ttb/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CALENDAR_YEARS, CURRENT_CALENDAR, programCatalogKey, programInYear } from "./calendar";
import { buildProgramIndex, filterPrograms } from "./filter";
import { loadProgramCatalog, resetProgramCatalogCache } from "./use-programs";

function publicFile(path: string) {
  return readFileSync(new URL("../../../public" + path, import.meta.url), "utf8");
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetProgramCatalogCache();
});

describe("calendar catalogues", () => {
  it("fetches only requested editions, once per year, and preserves the current catalogue", async () => {
    const get = vi.fn(async (path: string) => new Response(publicFile(path)));
    vi.stubGlobal("fetch", get);
    const [first, again] = await Promise.all([
      loadProgramCatalog("2025-26"),
      loadProgramCatalog("2025-26"),
    ]);
    expect(first).toBe(again);
    expect(get.mock.calls).toEqual([["/programs/2025-26.json"]]);
    const current = await loadProgramCatalog();
    expect(get).toHaveBeenLastCalledWith("/programs.json");
    const id = programInYear("ASMAJ1165", CURRENT_CALENDAR);
    expect(current.programs.some((program) => program.id === id)).toBe(true);
    expect(first.programs.some((program) => program.id === id)).toBe(false);
  });

  it("loads Engineering separately and finds programs by familiar abbreviations", async () => {
    const get = vi.fn(async (path: string) => new Response(publicFile(path)));
    vi.stubGlobal("fetch", get);
    const engineering = await loadProgramCatalog(programCatalogKey("AEELEBASC"));
    expect(get.mock.calls).toEqual([["/programs/engineering.json"]]);
    const index = buildProgramIndex(engineering.programs);
    expect(filterPrograms(index, "", "all", 10).matches.every((p) => p.type === "engineering")).toBe(true);
    expect(filterPrograms(index, "ece", "engineering", 5).matches.map((p) => p.id))
      .toEqual(["AECPEBASC", "AEELEBASC"]);
    expect(filterPrograms(index, "engsci", "all", 1).matches[0]?.id).toBe("AEESCBASE");
    const arts = await loadProgramCatalog(programCatalogKey("ASMAJ1165"));
    expect(arts.programs.some((p) => p.id === "ASMAJ1165")).toBe(true);
    expect(await loadProgramCatalog("engineering")).toBe(engineering);
    expect(programCatalogKey("ASMAJ1165@2025-26")).toBe("2025-26");
  });

  it("rejects the other faculty's catalogue", async () => {
    vi.stubGlobal("fetch", async () => new Response(publicFile("/programs.json")));
    await expect(loadProgramCatalog("engineering")).rejects.toThrow("edition");
  });

  it("retries failures and refuses an archive tagged with a different year", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(publicFile("/programs/2024-25.json")))
      .mockResolvedValueOnce(new Response(publicFile("/programs/2025-26.json")));
    vi.stubGlobal("fetch", get);
    await expect(loadProgramCatalog("2025-26")).rejects.toThrow("503");
    await expect(loadProgramCatalog("2025-26")).rejects.toThrow("edition");
    await expect(loadProgramCatalog("2025-26")).resolves.toBeDefined();
  });

  it.each(CALENDAR_YEARS.filter((year) => year !== CURRENT_CALENDAR))(
    "finds archived programs and their PDF source in %s",
    async (year) => {
      vi.stubGlobal("fetch", async (path: string) => new Response(publicFile(path)));
      const { programs, source } = await loadProgramCatalog(year);
      expect(programs.length).toBeGreaterThan(300);
      expect(new Set(programs.map((entry) => entry.id)).size).toBe(programs.length);
      const index = buildProgramIndex(programs);
      const [major] = filterPrograms(index, "asmaj1165", "major", 1).matches;
      expect(major?.id).toBe(programInYear("ASMAJ1165", year));
      expect(major?.name).toContain("Mathematics Major");
      expect(major?.url).toContain(source + "#page=");
      expect(major?.completion?.totalCredits).toBe(7.5);
      expect(major?.courseCodes).toContain("MAT301H1");
    },
  );

  it("evaluates the 2025–26 Mathematics Major using the older required courses and caps", async () => {
    vi.stubGlobal("fetch", async (path: string) => new Response(publicFile(path)));
    const { programs } = await loadProgramCatalog("2025-26");
    const major = programs.find((entry) => entry.code === "ASMAJ1165")!;
    expect(major.url).toMatch(/#page=975$/);
    const base = [
      "MAT135H1",
      "MAT136H1",
      "MAT246H1",
      "MAT237Y1",
      "MAT223H1",
      "MAT224H1",
      "MAT244H1",
      "CSC300H1",
      "MAT301H1",
      "MAT315H1",
      "MAT334H1",
    ];
    const run = (...codes: string[]) =>
      evaluateProgram(
        major,
        Object.fromEntries(codes.map((code) => [code, null])),
        new Set(),
      );
    expect(run(...base, "STA247H1", "MAT335H1", "MAT401H1")).toMatchObject({
      totalClauses: 9,
      metClauses: 9,
      earnedCredits: 7.5,
      percent: 100,
    });
    expect(run(...base, "HPS390H1", "MAT391H1", "MAT401H1").earnedCredits).toBe(7);
    expect(run(...base, "STA247H1", "MAT335H1", "MAT363H1").earnedCredits).toBe(7);
  });
});

it("finds shared focuses by each parent code in current and archived calendars", async () => {
  vi.stubGlobal("fetch", async (path: string) => new Response(publicFile(path)));
  for (const year of [CURRENT_CALENDAR, "2025-26"] as const) {
    const { programs } = await loadProgramCatalog(year);
    const index = buildProgramIndex(programs);
    const shared = programs.filter((p) => !p.code && p.type === "focus");
    expect(shared).toHaveLength(5);
    const codes = new Set<string>();
    for (const program of shared) {
      for (const code of program.enrolmentRawHtml?.match(/\bASFOC\d{4}[A-Z0-9]*\b/g) ?? []) {
        codes.add(code);
        expect(filterPrograms(index, code, "focus", 1).matches[0]?.id).toBe(program.id);
      }
    }
    expect(codes.size).toBe(25);
    expect(filterPrograms(index, "ASFOC2431G", "all", 1).matches[0]?.id)
      .toBe(programInYear("focus-data-science-business", year));
    if (year === CURRENT_CALENDAR) {
      const chrm = filterPrograms(index, "AS CHRM", "all", 1).matches[0];
      expect(chrm?.id).toBe(programInYear("chrm", year));
      expect(chrm?.enrolmentRawHtml).toContain("Admissions");
      expect(programs.find((p) => p.code === "ASMIN1244")?.courseCodes).toContain("ITA250Y1");
    }
  }
});

it("keeps campus calendars distinct, including co-op programs and uncoded focuses", async () => {
  vi.stubGlobal("fetch", async (path: string) => new Response(publicFile(path)));
  const [utm, utsc] = await Promise.all([loadProgramCatalog("utm"), loadProgramCatalog("utsc")]);
  const programs = [...utm.programs, ...utsc.programs];
  expect(new Set(programs.map(p => p.id)).size).toBe(programs.length);
  for (const program of programs) {
    const site = programCatalogKey(program.id);
    expect(program.url).toMatch(new RegExp("^https://" + site + "\\.calendar\\.utoronto\\.ca/"));
    expect(program.completion?.rawHtml).toBeTruthy();
    expect(program.completion?.sections.length).toBeGreaterThan(0);
    expect(() => evaluateProgram(program, {}, new Set())).not.toThrow();
  }
  const cs = filterPrograms(buildProgramIndex(utsc.programs), "cs major", "major", 20);
  expect(cs.matches.map(p => p.id)).toEqual(expect.arrayContaining(["SCMAJ1688", "SCMAJ1688C"]));
  const major = utsc.programs.find(p => p.id === "SCMAJ1688")!;
  const firstYear = major.completion!.sections.flatMap(s => s.clauses).find(c => c.index === "1")!;
  expect(firstYear.req).toMatchObject({ kind: "allOf", items: firstYear.courses.map(code => ({ kind: "course", code })) });
  const mississauga = utm.programs.find(p => p.id === "ERMAJ1688")!;
  expect(mississauga.completion!.sections.flatMap(s => s.clauses).filter(c => c.courses.includes("CSC108H5"))).toHaveLength(1);
});
