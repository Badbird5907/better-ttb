/**
 * pnpm programs:engineering:supplements [--audit]
 * Reads the pinned calendar. Never re-scrapes or writes engineering.json.
 * --audit also checks the explicitly labelled courses against current TTB
 * offerings. Missing offerings are distinct from missing elective tags.
 */
import { readFile, writeFile } from "node:fs/promises";
import { getCoursesByCode } from "../apps/web/src/server/ttb-client";
import type { ProgramCatalog } from "../packages/shared/src/programs";
import { electivesUrl, indexUrl, parseCredential, parseOverview, paths, sectionPolicy, sections } from "./engineering-supplements";

const calendar = new URL("../apps/web/public/programs/engineering.json", import.meta.url);
const output = new URL("../apps/web/src/lib/degree/engineering-supplements.json", import.meta.url);
const catalog: ProgramCatalog = JSON.parse(await readFile(calendar, "utf8"));

async function download(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "better-ttb-degree-planner/1.0 (+https://github.com/Badbird5907/better-ttb)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || response.url !== url) throw new Error(`GET ${url}: ${response.status} at ${response.url}`);
  return response.text();
}

const overview = {
  ...parseOverview(await download(indexUrl), await download(electivesUrl)),
  minor: sectionPolicy("minor", await download(sections.minor)),
  certificate: sectionPolicy("certificate", await download(sections.certificate)),
};
const programs: Record<string, ReturnType<typeof parseCredential>> = {};
for (const [id, path] of Object.entries(paths)) {
  const program = catalog.programs.find((p) => p.id === id);
  if (!program) throw new Error("Missing calendar program: " + id);
  const page = parseCredential(program, await download(indexUrl + path + "/"), overview.academicYear);
  programs[id] = page;
  if (page.additional.length || page.calendarOnly.length || page.review.length)
    console.log(id, { additional: page.additional, calendarOnly: page.calendarOnly, review: page.review });
}

const all = Object.values(programs);
const hss = new Set(all.flatMap((p) => p.hss));
const cs = new Set([...hss, ...all.flatMap((p) => p.cs)]);
console.log(`${all.length} Faculty pages, ${cs.size} CS including ${hss.size} HSS`);

if (process.argv.includes("--audit")) {
  const missing = new Set<string>();
  const extra = new Set<string>();
  const absent: string[] = [];
  for (const code of cs) {
    const result = await getCoursesByCode(code, undefined, { signal: AbortSignal.timeout(30_000) });
    if (!result) {
      absent.push(code);
      continue;
    }
    const { courses } = (result.payload as { pageableCourse: { courses: {
      code: string;
      breadths: { org: { code: string }; breadthTypes: { kind: string; code: string }[] }[];
    }[] } }).pageableCourse;
    if (!courses.length || courses.some((c) => c.code !== code)) throw new Error("Unexpected TTB response for " + code);
    for (const course of courses) {
      const tags = course.breadths.filter((b) => b.org.code === "APSC")
        .flatMap((b) => b.breadthTypes.filter((t) => t.kind === "ELECTIVE").map((t) => t.code));
      if (!tags.includes("CS") || (hss.has(code) && !tags.includes("HSS"))) missing.add(code);
      if (!hss.has(code) && tags.includes("HSS")) extra.add(code);
    }
  }
  console.log("No current offering:", absent.sort());
  console.log("Missing Faculty tags on current offerings:", [...missing].sort());
  console.log("Also HSS in the timetable:", [...extra].sort());
}

await writeFile(output, JSON.stringify({ overview, programs }, null, 2) + "\n");
