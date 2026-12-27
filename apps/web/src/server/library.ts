/** Far more than anyone's plans need, and well under D1's 2 MB row limit. */
export const MAX_LIBRARY_BYTES = 512 * 1024;

export interface StoredLibrary {
  /** Goes up by one with every save. 0 means nothing is saved yet. */
  rev: number;
  /** `null` when nothing is saved, or when the caller already has this version. */
  data: unknown;
}

export interface LibraryWrite {
  userId: string;
  /** The version the change was made on top of. */
  rev: number;
  data: Record<string, unknown>;
}

export function parseLibraryWrite(
  body: string,
): LibraryWrite | { error: "too_large" | "invalid" } {
  if (new TextEncoder().encode(body).byteLength > MAX_LIBRARY_BYTES) {
    return { error: "too_large" };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(body);
  } catch {
    return { error: "invalid" };
  }

  if (
    !isRecord(parsed) ||
    typeof parsed.userId !== "string" ||
    !Number.isSafeInteger(parsed.rev) ||
    (parsed.rev as number) < 0 ||
    !isRecord(parsed.data) ||
    !Number.isSafeInteger(parsed.data.version) ||
    !Array.isArray(parsed.data.plans)
  ) {
    return { error: "invalid" };
  }

  return { userId: parsed.userId, rev: parsed.rev as number, data: parsed.data };
}

export async function readLibrary(
  db: D1Database,
  userId: string,
  knownRev = 0,
): Promise<StoredLibrary> {
  const row = await db
    .prepare(
      "SELECT rev, CASE WHEN rev = ?2 THEN NULL ELSE data END AS data FROM library WHERE user_id = ?1",
    )
    .bind(userId, knownRev)
    .first<{ rev: number; data: string | null }>();

  return {
    rev: row?.rev ?? 0,
    data: row?.data ? (JSON.parse(row.data) as unknown) : null,
  };
}

/**
 * Saves in one statement that only applies if nobody else has saved since
 * `rev`. Nothing is locked: when it doesn't apply, the caller gets the newer
 * version back to merge with.
 */
export async function writeLibrary(
  db: D1Database,
  userId: string,
  { rev, data }: Pick<LibraryWrite, "rev" | "data">,
): Promise<{ saved: boolean; library: StoredLibrary }> {
  const now = new Date().toISOString();
  const json = JSON.stringify(data);
  const statement =
    rev === 0
      ? db
          .prepare(
            "INSERT INTO library (user_id, rev, data, updated_at) VALUES (?1, 1, ?2, ?3) ON CONFLICT (user_id) DO NOTHING",
          )
          .bind(userId, json, now)
      : db
          .prepare(
            "UPDATE library SET rev = rev + 1, data = ?2, updated_at = ?3 WHERE user_id = ?1 AND rev = ?4",
          )
          .bind(userId, json, now, rev);
  const { meta } = await statement.run();

  return meta.changes > 0
    ? { saved: true, library: { rev: rev + 1, data: null } }
    : { saved: false, library: await readLibrary(db, userId) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
