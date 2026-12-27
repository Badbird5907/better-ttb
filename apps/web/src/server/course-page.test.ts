import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { readCatalogUpdates } from "./catalog-courses";
import { readCoursePage } from "./course-page";
import { createLocalD1 } from "./local-d1";

async function catalog(count: number, text: string) {
  const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
  const insert = db.prepare(`
    INSERT INTO courses (id, code, section_code, session, scrape_run_id, updated_at, data_json)
    VALUES (?, 'CSC108H1', 'F', '20269', 1, '2026-12-27T12:00:00.000Z', ?)
  `);
  await db.batch(Array.from({ length: count }, (_, i) => {
    const id = String(i + 1).padStart(4, "0");
    return insert.bind(id, JSON.stringify({ id, text }));
  }));
  return db;
}

describe("bounded catalog queries", () => {
  it("uses the id tiebreaker across full and partial pages", async () => {
    const db = await catalog(502, "sample");
    const page = await readCoursePage(db, "20269", { runId: 1, code: "", term: "", id: "" });
    expect(page.rows).toHaveLength(500);
    expect(page.hasMore).toBe(true);
    const last = page.rows.at(-1)!;
    const next = await readCoursePage(db, "20269", {
      runId: 1, code: last.code, term: last.section_code, id: last.id,
    });
    expect(next.rows.map((r) => r.id)).toEqual(["0501", "0502"]);
    expect(next.hasMore).toBe(false);
  });

  it("limits UTF-8 bytes before returning JSON and resumes deltas from the last included id", async () => {
    const db = await catalog(6, "文".repeat(500_000));
    const page = await readCoursePage(db, "20269", { runId: 1, code: "", term: "", id: "" });
    expect(page.rows).toHaveLength(5);
    expect(page.hasMore).toBe(true);
    const first = await readCatalogUpdates(db, ["20269"], { updatedAt: "", id: "" });
    expect(first.courses).toHaveLength(5);
    expect(first.nextCursor.id).toBe("0005");
    expect(first.hasMore).toBe(true);
    const next = await readCatalogUpdates(db, ["20269"], first.nextCursor);
    expect(next.courses.map((c) => c.id)).toEqual(["0006"]);
    expect(next.hasMore).toBe(false);
  });
});
