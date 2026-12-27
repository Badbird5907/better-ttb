import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { createLocalD1 } from "../apps/web/src/server/local-d1";
import {
  archiveSeries, importArchive,
  type ArchiveCourse, type ArchiveSeries, type Deadlines,
} from "./enrolment-archive";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    remote: { type: "boolean", default: false },
    database: { type: "string" },
    account: { type: "string" },
    profile: { type: "string" },
  },
});
const root = positionals[0];
if (!root || positionals.length !== 1) {
  throw new Error("Provide the extracted Enrollment-Data directory");
}

async function writer() {
  if (!values.remote) {
    const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
    const db = createLocalD1(join(web, ".wrangler/local-catalog.sqlite"), join(web, "migrations"));
    return async (data: string) => {
      const result = await db.prepare(importArchive).bind(data).run();
      return result.meta.changes;
    };
  }

  const { account, database, profile } = values;
  if (!account || !database) throw new Error("--remote requires --database and --account");
  const { createCloudflareApi } = await import("alchemy/cloudflare");
  const api = await createCloudflareApi({ accountId: account, ...(profile && { profile }) });
  const path = `/accounts/${account}/d1/database/${database}`;
  const info = await (await api.get(path)).json() as { result?: { name: string } };
  if (info.result?.name !== "better-ttb-db") throw new Error("Expected the better-ttb catalog database");
  return async (data: string) => {
    // The Alchemy client retries transient network errors and throttling.
    const response = await api.post(`${path}/query`, { sql: importArchive, params: [data] });
    const body = await response.json() as {
      success: boolean;
      result?: { success: boolean; meta: { changes: number } }[];
      errors?: unknown[];
    };
    const result = body.result?.[0];
    if (!response.ok || !body.success || !result?.success) {
      throw new Error(`D1 import failed (${response.status}): ${JSON.stringify(body.errors)}`);
    }
    return result.meta.changes;
  };
}

const sessions = readdirSync(root).filter((name) => /^20\d\d[59]$/.test(name)).sort();
if (!sessions.length) throw new Error("No archive sessions found");
const write = await writer();
const artsci = new Set<string>();
const courses = new Map<string, ArchiveCourse[]>();
for (const session of sessions) {
  const entries: ArchiveCourse[] = [];
  for (const file of readdirSync(join(root, session)).sort()) {
    if (!/^[A-Z0-9]+[FSY]\.json$/.test(file)) continue;
    const course: ArchiveCourse = JSON.parse(readFileSync(join(root, session, file), "utf8"));
    if (file !== course.code + ".json") throw new Error(`Mismatched code in ${file}`);
    if (course.faculty === "ARTSC") artsci.add(course.code.slice(0, -1));
    if (course.faculty === "ARTSC" || course.faculty === "UNKNOWN") entries.push(course);
  }
  courses.set(session, entries);
}

let offerings = 0, observations = 0, written = 0;
for (const [session, entries] of courses) {
  const constants: { faculty: string; importantTimestamps: Deadlines }[] = JSON.parse(
    readFileSync(join(root, session, "AAtcconstants.json"), "utf8"),
  );
  const deadlines = constants.find((item) => item.faculty === "ARTSC")?.importantTimestamps;
  if (!deadlines) throw new Error(`Missing ARTSC dates for ${session}`);
  let skipped = 0, selected = 0, bytes = 0;
  const batch: string[] = [];
  async function flush() {
    if (!batch.length) return;
    written += await write("[" + batch.join(",") + "]");
    batch.length = 0;
    bytes = 0;
  }
  for (const course of entries) {
    // Older fall/winter archives often lost the faculty field. Only
    // recover UNKNOWN codes independently confirmed as ARTSC in another file.
    if (!artsci.has(course.code.slice(0, -1))) continue;
    const series: ArchiveSeries | null = archiveSeries(course, session, deadlines);
    if (!series) {
      skipped++;
      continue;
    }
    const row = JSON.stringify(series);
    if (bytes + Buffer.byteLength(row) > 750_000) await flush();
    batch.push(row);
    bytes += Buffer.byteLength(row) + 1;
    observations += Object.keys(series.days).length;
    selected++;
  }
  await flush();
  offerings += selected;
  console.log(session, { selected, skipped });
}
console.log({ offerings, observations, written });
