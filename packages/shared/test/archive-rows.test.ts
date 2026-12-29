import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { parseCompletionRequirements } from "../src/programs";

/**
 * Past calendars are parsed in the browser and manual checks on them are saved
 * by row, such as "1.3". Their text never changes, so only a parser change can
 * move a row, and with it a student's saved check. If this fails, keep the rows
 * where they were: change a clause's `req`, or append a new last section. Don't
 * update the fixture for a calendar that students have already used.
 *
 * Fixture: year -> program -> number of sections, then a digest of their rows.
 */
const rows: Record<string, Record<string, string>> = JSON.parse(
  readFileSync(new URL("./fixtures/archive-rows.json", import.meta.url), "utf8"),
);

interface Archive {
  programs: { code: string | null; slug?: string; completionHtml: string }[];
}

function digest(html: string, sections: number): string {
  const text = parseCompletionRequirements(html).sections.slice(0, sections)
    .map((section) => section.clauses.map((clause) => clause.text.replace(/\s+/g, " ").slice(0, 60)));
  return `${text.length}${createHash("sha256").update(JSON.stringify(text)).digest("hex").slice(0, 6)}`;
}

it.each(Object.keys(rows))("keeps every requirement of the %s calendar in its row", (year) => {
  const { programs }: Archive = JSON.parse(
    readFileSync(new URL(`../../../apps/web/public/programs/${year}.json`, import.meta.url), "utf8"),
  );
  const html = new Map(programs.map((program) => [program.code ?? program.slug, program.completionHtml]));
  const moved = Object.entries(rows[year]!).filter(
    ([id, saved]) => digest(html.get(id) ?? "", Number(saved.slice(0, -6))) !== saved,
  );
  expect(moved.map(([id]) => id)).toEqual([]);
});
