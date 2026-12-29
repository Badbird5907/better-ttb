import { readFileSync } from "node:fs";
import type { DegreeProgram, ProgramType } from "@better-ttb/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CALENDAR_YEARS, programKey, type CatalogKey } from "./calendar";
import { buildProgramIndex, countProgramsByType, filterPrograms } from "./filter";
import { loadProgramCatalog, resetProgramCatalogCache } from "./use-programs";

beforeEach(() => {
  vi.stubGlobal("fetch", async (path: string) =>
    new Response(readFileSync(new URL("../../../public" + path, import.meta.url), "utf8")));
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetProgramCatalogCache();
});

const CATALOGUES: readonly CatalogKey[] = [...CALENDAR_YEARS, "engineering"];

const published = async (edition: CatalogKey) => (await loadProgramCatalog(edition)).programs;

const found = (programs: readonly DegreeProgram[], query: string) =>
  filterPrograms(buildProgramIndex(programs), query, "all", 1000).matches.map((p) => programKey(p.id));

/** UTM and UTSC titles as their calendars print them. */
function campus(
  type: ProgramType,
  code: string | null,
  title: string,
  name: string,
  rest: Partial<DegreeProgram> = {},
): DegreeProgram {
  const id = (code ?? name).replaceAll(" ", "");
  return {
    id, code, title, name, type, slug: id.toLowerCase(), degree: null, sections: [],
    changed: "", url: "", enrolmentRawHtml: null, completion: null, courseCodes: [], ...rest,
  };
}

const UTSC = [
  campus("major", "SCMAJCIT", "MAJOR PROGRAM IN CITY STUDIES (ARTS) - SCMAJCIT", "CITY STUDIES",
    { degree: "arts", courseCodes: ["CITA01H3", "CITB01H3", "GGRA02H3"] }),
  campus("major", "SCMAJ1688", "MAJOR PROGRAM IN COMPUTER SCIENCE (SCIENCE) - SCMAJ1688", "COMPUTER SCIENCE",
    { degree: "science", courseCodes: ["CSCA08H3", "CSCB07H3", "MATA31H3"] }),
  campus("major", "SCMAJ1688C", "MAJOR (CO-OPERATIVE) PROGRAM IN COMPUTER SCIENCE (SCIENCE) - SCMAJ1688C",
    "COMPUTER SCIENCE (Co-op)", { degree: "science" }),
  campus("major", "SCMAJ1160M", "MAJOR PROGRAM IN MENTAL HEALTH STUDIES (SCIENCE) - SCMAJ1160M",
    "MENTAL HEALTH STUDIES", { degree: "science" }),
  campus("major", "SCMAJ1160", "MAJOR PROGRAM IN PSYCHOLOGY (SCIENCE) - SCMAJ1160", "PSYCHOLOGY", { degree: "science" }),
  campus("specialist", "SCSPE0652", "SPECIALIST PROGRAM IN HISTORY (ARTS) - SCSPE0652", "HISTORY", { degree: "arts" }),
  campus("certificate", "SC CEVAN", "CERTIFICATE IN EVOLUTIONARY ANATOMY - SC CEVAN",
    "CERTIFICATE IN EVOLUTIONARY ANATOMY"),
];

const UTM = [
  campus("major", "ERMAJ1666", "Geography - Major (Arts) - ERMAJ1666", "Geography", { degree: "arts" }),
  campus("major", "ERMAJ2070", "Geography - Major (Science) - ERMAJ2070", "Geography", { degree: "science" }),
  campus("focus", null, "Focus in Business Data Analytics", "Focus in Business Data Analytics", {
    enrolmentRawHtml: "<p>Commerce Specialist (Focus ERFOC2273A)<br>Accounting Specialist (Focus ERFOC1704A)</p>",
  }),
];

describe("ranking", () => {
  it.each(CALENDAR_YEARS)("puts Computer Science first for “cs major” in %s", async (year) => {
    const programs = await published(year);
    for (const query of ["cs major", "cs maj"]) {
      const results = found(programs, query);
      expect(results[0]).toBe("ASMAJ1689");
      // Canadian Studies has the same initials and stays in the list.
      expect(results).toContain("ASMAJ0728");
    }
  });

  it.each(CALENDAR_YEARS)("reads an acronym as the subject before counting the type in %s", async (year) => {
    // Drama Specialist, Forest Conservation Specialist and Economics Major share these letters.
    const programs = await published(year);
    const names = Object.fromEntries(programs.map((program) => [programKey(program.id), program.name]));
    for (const query of ["ds", "ds specialist"]) {
      expect(names[found(programs, query)[0]!]).toBe("Data Science Specialist");
    }
    expect(names[found(programs, "fcs specialist")[0]!]).toBe("Forest Conservation Science Specialist");
    expect(names[found(programs, "em")[0]!]).toMatch(/^Economics (?:&|and) Mathematics Specialist$/);
    // Counting the type still works.
    expect(found(programs, "csm")).toContain("ASMAJ1689");
    expect(found(programs, "ds")).toContain("ASSPE2148");
  });

  it("keeps an Engineering degree's acronym, which includes its type", async () => {
    expect(found(await published("engineering"), "ee")[0]).toBe("AEELEBASC");
  });

  it("puts an exact name before a longer one that shares its words", async () => {
    const programs = await published("2026-27");
    const results = found(programs, "history major");
    expect(results.slice(0, 2)).toEqual(["ASMAJ0652", "ASMAJ0667"]);
    const index = buildProgramIndex(programs);
    for (const program of programs) {
      const [first] = filterPrograms(index, program.name, "all", 1).matches;
      expect(first?.name).toBe(program.name);
    }
  });

  it("puts an exact code before the codes that extend it", () => {
    // SCMAJ1160 is Psychology. SCMAJ1160M is Mental Health Studies.
    expect(found(UTSC, "SCMAJ1160")).toEqual(["SCMAJ1160", "SCMAJ1160M"]);
    expect(found(UTSC, "SCMAJ1160M")).toEqual(["SCMAJ1160M"]);
  });

  it("finds a type that the name leaves out", () => {
    expect(found(UTSC, "cs major")[0]).toBe("SCMAJ1688");
    expect(found(UTM, "geography major")).toEqual(["ERMAJ1666", "ERMAJ2070"]);
    expect(found(UTM, "geography minor")).toEqual([]);
  });
});

describe("codes", () => {
  it("ignores the letters that every code of a type shares", async () => {
    // Every certificate code starts AECER, which contains "ece".
    expect(found(await published("engineering"), "ece")).toEqual(["AECPEBASC", "AEELEBASC"]);
    expect(found(UTSC, "cs")).not.toContain("SCSPE0652");
  });

  it("still matches a code typed from its start or by its number", async () => {
    const programs = await published("2026-27");
    expect(found(programs, "asmaj168")).toContain("ASMAJ1689");
    expect(found(programs, "maj1689")).toEqual(["ASMAJ1689"]);
    expect(found(programs, "1689").slice(0, 3)).toEqual(["ASMAJ1689", "ASMIN1689", "ASSPE1689"]);
    expect(found(await published("engineering"), "aien")).toEqual(["AECERAIEN", "AEMINAIEN"]);
  });

  it("finds a code printed with a space either way", () => {
    expect(found(UTSC, "SCCEVAN")).toEqual(["SCCEVAN"]);
    expect(found(UTSC, "SC CEVAN")).toEqual(["SCCEVAN"]);
  });

  it("finds a shared focus by each parent's code at every campus", () => {
    expect(found(UTM, "ERFOC2273A")).toEqual(["FocusinBusinessDataAnalytics"]);
    expect(found(UTM, "ERFOC1704A")).toEqual(["FocusinBusinessDataAnalytics"]);
    expect(found(UTM, "ERFOC9999A")).toEqual([]);
  });

  it.each(["2026-27", "2025-26"] as const)(
    "finds a focus that is only described inside its program in %s",
    async (year) => {
      // ASSPE2270 lists ASFOC2270A to ASFOC2270Q. None has its own entry.
      const programs = await published(year);
      for (const letter of "ABCDEFGHIJKLMNOPQ") {
        expect(found(programs, `ASFOC2270${letter}`)).toEqual(["ASSPE2270"]);
      }
      expect(countProgramsByType(buildProgramIndex(programs), "ASFOC2270A")).toMatchObject({ all: 1, specialist: 1 });
      expect(found(programs, "ASFOC1478B")).toEqual(["ASFOC1478B"]);
      expect(found(programs, "ASFOC9999Z")).toEqual([]);
    },
  );
});

describe("official wording", () => {
  it("finds a program by the degree shown beside it", () => {
    expect(found(UTM, "geography science")).toEqual(["ERMAJ2070"]);
    expect(found(UTM, "geography arts")).toEqual(["ERMAJ1666"]);
  });

  it("finds every Arts & Science program by its name and degree", async () => {
    const programs = await published("2026-27");
    const index = buildProgramIndex(programs);
    const missed = programs.filter((program) => program.degree &&
      !filterPrograms(index, `${program.name} ${program.degree}`, "all", 1000).matches.includes(program));
    expect(missed).toEqual([]);
  });

  it.each(CATALOGUES)("finds each program by its whole official title in %s", async (edition) => {
    const programs = await published(edition);
    const index = buildProgramIndex(programs);
    const missed = programs.filter((program) =>
      !filterPrograms(index, program.title, "all", 1000).matches.includes(program));
    expect(missed).toEqual([]);
    expect(found(UTSC, UTSC[2]!.title)).toEqual(["SCMAJ1688C"]);
  });

  it("isn't matched by a part of a word that most titles share", async () => {
    // Nearly every title says "Program", and most say "(Arts Program)" or "(Science Program)".
    const programs = await published("2026-27");
    for (const query of ["am", "gr", "pr", "prog", "ram", "art", "sci"]) {
      expect(found(programs, query).length, query).toBeLessThan(programs.length / 3);
    }
    expect(found(UTSC, "pro")).toEqual([]);
    expect(found(UTSC, "in")).not.toContain("SCMAJCIT");
    // "art" is a subject. The whole word names a degree.
    expect(found(UTM, "geography art")).toEqual([]);
  });

  it("accepts every spelling of co-op, and only for co-op programs", () => {
    for (const spelling of ["co-op", "coop", "co op", "cooperative", "co-operative", "coopera"]) {
      expect(found(UTSC, `computer science ${spelling}`)).toEqual(["SCMAJ1688C"]);
    }
  });
});
