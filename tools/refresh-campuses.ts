import { writeFile } from "node:fs/promises";
import type { DegreeProgram, ProgramCatalog } from "../packages/shared/src/programs";
import { campusPrograms, type CampusRecord } from "./campus-calendar";
import { resolveUtscCoops } from "./campus-utsc";

for (const site of ["utm", "utsc"] as const) {
  const origin = `https://${site}.calendar.utoronto.ca`;
  const source = origin + "/jsonapi/node/programs";
  let next: string | undefined = source;
  const programs: DegreeProgram[] = [];
  const ids = new Set<string>();
  while (next) {
    if (new URL(next).origin !== origin) throw new Error("Unexpected calendar host");
    const response = await fetch(next, {
      headers: { "User-Agent": "better-ttb-degree-planner/1.0 (+https://github.com/Badbird5907/better-ttb)" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`${site} HTTP ${response.status}`);
    const page = await response.json() as {
      data: { attributes: CampusRecord }[];
      links: { next?: { href: string } };
    };
    for (const { attributes } of page.data) {
      for (const program of campusPrograms(site, attributes, console.warn)) {
        if (ids.has(program.id)) throw new Error(`Duplicate ${site} program ${program.id}`);
        ids.add(program.id);
        programs.push(program);
      }
    }
    next = page.links.next?.href;
    if (next) await new Promise(resolve => setTimeout(resolve, 350));
  }
  if (!programs.length) throw new Error("Empty program catalog");
  if (site === "utsc") resolveUtscCoops(programs);
  const catalog: ProgramCatalog = { version: 1, source, scrapedAt: new Date().toISOString(), programs };
  await writeFile(new URL(`../apps/web/public/programs/${site}.json`, import.meta.url), JSON.stringify(catalog) + "\n");
  console.log(site, programs.length, "programs,", programs.filter(p => p.completion?.confidence !== "full").length, "need manual review");
}
