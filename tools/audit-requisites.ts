import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { auditCatalogue, compareReports } from "../apps/web/src/lib/requisites/catalog-audit";

function read(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { previous: { type: "string" }, output: { type: "string" } },
  });
  if (positionals.length !== 1) {
    throw new Error("Usage: pnpm audit:requisites catalogue.json [--previous old.json] [--output report.json]");
  }
  const input = positionals[0]!;
  if (values.output && resolve(values.output) === resolve(input)) {
    throw new Error("Choose an output file separate from the catalogue.");
  }
  const report = auditCatalogue(read(input));
  const changes = values.previous ? compareReports(report, read(values.previous)) : undefined;
  const json = JSON.stringify({ ...report, changes }, null, 2) + "\n";
  if (values.output) {
    writeFileSync(values.output, json);
    console.log(JSON.stringify({ ...report.summary, changes }, null, 2));
  } else {
    process.stdout.write(json);
  }
  if (report.summary.failed.length) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
