import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  courseCreditWeight,
  evaluateProgram,
  parseArtsScienceRequirements,
  programCheckKeys,
  type ProgramCompletion,
  type DegreeProgram,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { CALENDAR_YEARS } from "./calendar-years";

/**
 * Checks every shipped program at once, so a parser change that helps one page
 * and hurts others shows up here. `transcripts.json` has a set of courses for
 * each program, picked by hand from the calendar to complete it.
 */

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const PUBLIC = "../../../public";

const transcripts: Record<string, string> = readJson("./__fixtures__/transcripts.json");
const current: DegreeProgram[] = readJson(`${PUBLIC}/programs.json`).programs;
const engineering: DegreeProgram[] = readJson(`${PUBLIC}/programs/engineering.json`).programs;

interface Program {
  id: string;
  completion: ProgramCompletion;
}

const archives = CALENDAR_YEARS.slice(1).map((year) => ({
  year,
  programs: readJson(`${PUBLIC}/programs/${year}.json`).programs.map(
    ({ code, slug, completionHtml }: { code: string | null; slug?: string; completionHtml: string }): Program => ({
      id: `${code ?? slug}@${year}`,
      completion: parseArtsScienceRequirements(completionHtml),
    }),
  ) as Program[],
}));

const withRules = (programs: DegreeProgram[]) => programs.flatMap(({ id, completion }) => (completion ? [{ id, completion }] : []));

const groups: Record<string, Program[]> = {
  "Arts & Science": withRules(current),
  Engineering: withRules(engineering),
  "past calendars": archives.flatMap(({ programs }) => programs),
};

function progressWith(program: Program, codes: string[]) {
  const completed = codes.map((entry) => {
    const [code, weight] = entry.split("=") as [string, string | undefined];
    return [code, weight ? Number(weight) : courseCreditWeight(code)] as const;
  });
  return evaluateProgram(program as DegreeProgram, Object.fromEntries(completed), new Set());
}

describe.each(Object.entries(groups))("every program in %s", (group, programs) => {
  const checked = programs.flatMap((program) =>
    transcripts[program.id] ? [{ id: program.id, progress: progressWith(program, transcripts[program.id]!.split(" ")) }] : [],
  );

  it("keeps recognising the students who finished it", () => {
    const met = checked.reduce((sum, { progress }) => sum + progress.metClauses, 0);
    const total = checked.reduce((sum, { progress }) => sum + progress.totalClauses, 0);
    const least = { "Arts & Science": 0.76, Engineering: 0.76, "past calendars": 0.73 }[group]!;
    // What is left needs a person, such as "approved by the department". Raise
    // the bar when more rules can be read, and find out why before lowering it.
    expect(met / total).toBeGreaterThan(least);
  });

  it("never shows a program as finished while a rule is not", () => {
    expect(
      checked.filter(({ progress }) => (progress.percent ?? 0) >= 100 && progress.metClauses < progress.totalClauses).map(({ id }) => id),
    ).toEqual([]);
  });

  it("counts nothing for courses in a subject no program names", () => {
    const courses = [100, 200, 300, 400].flatMap((level) =>
      Array.from({ length: 24 }, (_, index) => `QQQ${level + 10 + index}H1`),
    );
    expect(programs.filter((program) => progressWith(program, courses).metClauses > 0).map(({ id }) => id)).toEqual([]);
  });
});

describe("shipped Arts & Science data", () => {
  it("is what the parser reads today (run `pnpm programs:refresh` after changing it)", () => {
    const stale = current.filter(({ completion }) => completion &&
      JSON.stringify(strip(completion)) !== JSON.stringify(strip(parseArtsScienceRequirements(completion.rawHtml))));
    expect(stale.map(({ id }) => id)).toEqual([]);
  });
});

describe("Arts & Science subject pools", () => {
  it.each([
    ["ASMIN0506", "LIN101H1 LIN102H1 LIN228H5 LIN229H5 LIN231H5 LIN232H5 LIN310H5 LIN328H5", 1],
    ["ASCER0623", "SPA219H5 SPA221H5 SPA319H5 SPA321H5", 0],
    ["ASMIN2015", "POL111H5 POL112H5 POL200Y5 POL210H5 POL215H5 POL303H5 POL305H5", 0],
  ] as const)("requires confirmation before applying outside courses to %s", (id, transcript, earnedCredits) => {
    for (const key of [id, id + "@2025-26"]) {
      const program = [...groups["Arts & Science"]!, ...archives[0]!.programs].find((p) => p.id === key)!;
      expect(progressWith(program, transcript.split(" ")).earnedCredits).toBe(earnedCredits);
    }
  });

  it("uses the local MAT or APM replacement for MAT246H1 only after MAT157Y1", () => {
    const program = groups["Arts & Science"]!.find((p) => p.id === "ASSPE2599")!;
    const row = (...codes: string[]) => progressWith(program, codes).clauses["1.5"]!;
    expect(row("MAT137Y1", "MAT301H1").effectiveReq).toBeUndefined();
    expect(row("MAT157Y1", "MAT301H1").effectiveReq).toMatchObject({
      kind: "allOf",
      items: expect.arrayContaining([expect.objectContaining({ kind: "pool", campus: "1", subjects: ["MAT", "APM"] })]),
    });
    expect(row("MAT157Y1", "MAT301H5").matchedCourses).not.toContain("MAT301H5");
  });

  it("uses the archived History list without counting conditional offerings in the next paragraph", () => {
    const program = archives[0]!.programs.find((p) => p.id === "ASFOC0652A@2025-26")!;
    const base = ["HIS268H1", "HIS101Y1", "HIS221H1", "HIS310H1"];
    expect(progressWith(program, [...base, "HIS324H1"]).percent).toBe(100);
    expect(progressWith(program, [...base, "HIS389H1"]).percent).toBeLessThan(100);
    expect(progressWith(program, [...base, "HIS230H1"]).percent).toBeLessThan(100);
  });

  it("keeps named Mississauga options in Financial Economics", () => {
    const program = groups["Arts & Science"]!.find((p) => p.id === "ASSPE2722")!;
    expect(progressWith(program, ["ECO440H5", "ECO460H5"]).earnedCredits).toBe(1);
  });
});

/** The importer adds these to keep saved checks on their row. */
function strip(completion: ProgramCompletion) {
  return JSON.parse(JSON.stringify(completion, (key, value) => (key === "checkKey" ? undefined : value)));
}

describe("saved checks", () => {
  // `saved-checks.json` has the key and a hash of the wording of every rule a
  // student could tick when these catalogues first shipped. A refresh can retire
  // a key, but a tick must never end up on a different rule.
  const shipped: Record<string, string> = readJson("./__fixtures__/saved-checks.json");
  const rules = [...current, ...engineering].map((program) => {
    const keys = programCheckKeys(program);
    const now = program.completion?.sections.flatMap((section, i) =>
      section.clauses.flatMap((clause, j) => clause.advisory ? [] : [{
        key: keys.get(`${i}.${j}`)!,
        hash: createHash("sha256").update(clause.text).digest("hex").slice(0, 6),
      }])) ?? [];
    const was = (shipped[program.id]?.split(" ") ?? []).map((saved) => {
      const [key, hash] = saved.split("=") as [string, string];
      return { key, hash };
    });
    return { id: program.id, now, was };
  });

  it("never move to another rule in the current calendars", () => {
    const moved = rules.flatMap(({ id, now, was }) => was
      .filter(({ key, hash }) => now.some((rule) => rule.key === key && rule.hash !== hash))
      .map(({ key }) => `${id} ${key}`));
    expect(moved).toEqual([]);
    const shared = rules.filter(({ now }) => new Set(now.map(({ key }) => key)).size < now.length);
    expect(shared.map(({ id }) => id)).toEqual([]);
  });

  it("are not lost in the current calendars while the rule reads the same", () => {
    const count = (list: { hash: string }[], hash: string) => list.filter((rule) => rule.hash === hash).length;
    const lost = rules.flatMap(({ id, now, was }) => {
      const kept = now.filter(({ key }) => was.some((rule) => rule.key === key));
      return [...new Set(was.map(({ hash }) => hash))]
        .filter((hash) => count(kept, hash) < Math.min(count(was, hash), count(now, hash)))
        .map((hash) => `${id} ${hash}`);
    });
    expect(lost).toEqual([]);
  });

  // Students' manual checks in past calendars are saved by the position of the
  // rule. If a hash changes, find the rows that moved: they lose their checks.
  it.each(archives)("stay on the same rules in $year", ({ year, programs }) => {
    const rows = programs.flatMap(({ id, completion }) =>
      completion.sections.flatMap((section, i) => section.clauses.map((clause, j) => `${id} ${i}.${j} ${clause.text}`)),
    );
    const hash = createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 12);
    expect({ year, rows: rows.length, hash }).toMatchSnapshot();
  });
});
