import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * Enough of D1 on Node's SQLite to run accounts in local development and tests,
 * with the real migrations applied. Never bundled for Workers.
 */
export function createLocalD1(file: string, migrationsDir: string): D1Database {
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }

  const sqlite = new DatabaseSync(file);

  sqlite.exec("PRAGMA foreign_keys = ON");
  applyMigrations(sqlite, migrationsDir);

  const prepare = (sql: string, values: SQLInputValue[] = []) => {
    const execute = () => {
      const statement = sqlite.prepare(sql);

      if (statement.columns().length > 0) {
        return { results: statement.all(...values), changes: 0, lastRowId: 0 };
      }

      const { changes, lastInsertRowid } = statement.run(...values);

      return { results: [], changes: Number(changes), lastRowId: Number(lastInsertRowid) };
    };
    const run = async () => {
      const { results, changes, lastRowId } = execute();

      return {
        success: true,
        results,
        meta: { changes, last_row_id: lastRowId, changed_db: changes > 0 },
      };
    };

    return {
      bind: (...next: SQLInputValue[]) => prepare(sql, next),
      run,
      all: run,
      first: async (column?: string) => {
        const row = execute().results[0] as Record<string, unknown> | undefined;

        return (column ? row?.[column] : row) ?? null;
      },
    };
  };

  return {
    prepare: (sql: string) => prepare(sql),
    batch: async (statements: Array<{ run: () => Promise<unknown> }>) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await statement.run());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;
}

function applyMigrations(sqlite: DatabaseSync, directory: string): void {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const { user_version: applied } = sqlite.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };

  files.slice(applied).forEach((name) => sqlite.exec(readFileSync(join(directory, name), "utf8")));
  sqlite.exec(`PRAGMA user_version = ${files.length}`);
}
