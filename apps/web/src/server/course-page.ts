import type { ScraperDatabase } from "./scraper";

// Stay well below D1's 50 MB result limit even when JSON strings contain
// multibyte characters or need escaping. One D1 row is at most 2 MB.
const PAGE_BYTES = 8_000_000;
const PAGE_ROWS = 500;

interface CourseRow {
  id: string;
  code: string;
  section_code: string;
  updated_at: string;
  data_json: string;
}

type PageCursor =
  | { runId: number; code: string; term: string; id: string }
  | { updatedAt: string; id: string };

export async function readCoursePage(
  db: Pick<ScraperDatabase, "prepare">,
  session: string,
  cursor: PageCursor,
) {
  const run = "runId" in cursor;
  const order = run ? "code, section_code, id" : "updated_at, id";
  const condition = run
    ? "scrape_run_id = ? AND (code, section_code, id) > (?, ?, ?)"
    : "(updated_at, id) > (?, ?)";
  const values = run
    ? [cursor.runId, cursor.code, cursor.term, cursor.id]
    : [cursor.updatedAt, cursor.id];

  // Size just the next window. Return a prefix of it plus one lookahead
  // marker so a byte-limited page advances the same way as a row-limited one.
  const { results } = await db.prepare(`
    WITH candidates AS (
      SELECT id, code, section_code, updated_at, length(CAST(data_json AS BLOB)) AS bytes
      FROM courses WHERE session = ? AND ${condition}
      ORDER BY ${order} LIMIT ?
    ), sized AS (
      SELECT *, SUM(bytes) OVER (ORDER BY ${order}) AS used
      FROM candidates
    )
    SELECT id, code, section_code, updated_at,
           CASE WHEN used <= ? THEN (SELECT data_json FROM courses WHERE id = sized.id) END AS data_json
    FROM sized WHERE used - bytes <= ?
    ORDER BY ${order}
  `).bind(session, ...values, PAGE_ROWS + 1, PAGE_BYTES, PAGE_BYTES)
    .all<Omit<CourseRow, "data_json"> & { data_json: string | null }>();

  const rows: CourseRow[] = [];
  for (const row of results) {
    if (row.data_json === null || rows.length === PAGE_ROWS) break;
    rows.push({ ...row, data_json: row.data_json });
  }
  if (results.length && !rows.length) throw new Error("Catalog page made no progress");
  return { rows, hasMore: results.length > rows.length };
}
