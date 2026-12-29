// Run with node tools/refresh-campus-credits.mjs. The web app only imports the JSON.
import { rename, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const fields = {
  utm: "title,field_distribution_requirements,field_credit",
  utsc: "title,field_breadth_requirements",
};

async function download(site) {
  const endpoint = new URL(`https://${site}.calendar.utoronto.ca/jsonapi/node/courses`);
  endpoint.searchParams.set("fields[node--courses]", fields[site]);
  endpoint.searchParams.set("page[limit]", "50");
  const records = [];
  const ids = new Set();
  let url = endpoint;
  while (url) {
    if (url.origin !== endpoint.origin || url.pathname !== endpoint.pathname ||
        Number(url.searchParams.get("page[offset]")) !== records.length) {
      throw new Error(`Unexpected pagination link: ${url}`);
    }
    await delay(400);
    const response = await fetch(url, {
      headers: { Accept: "application/vnd.api+json", "User-Agent": "Better-TTB calendar refresh" },
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    const { data, links } = await response.json();
    if (!Array.isArray(data) || !data.length || !links?.self?.href) {
      throw new Error(`Incomplete page: ${url}`);
    }
    for (const { id, attributes } of data) {
      if (!id || ids.has(id)) throw new Error(`Missing or duplicate ID: ${url}`);
      ids.add(id);
      records.push(attributes);
    }
    if (data.length === 50 && !links.next) {
      throw new Error(`Full page without a next link, check the end of the feed: ${url}`);
    }
    url = links.next ? new URL(links.next.href) : null;
  }
  return records;
}

// Exact timetable labels and codes in CAMPUS_CATEGORIES. The UTSC feed spells out "&".
const categories = {
  utm: new Map([
    ["Humanities", "Hum"],
    ["Science", "Sci"],
    ["Social Science", "SSc"],
  ]),
  utsc: new Map([
    ["Arts, Literature & Language", "Arts"],
    ["History, Philosophy & Cultural Studies", "HisPhil"],
    ["Social & Behavioural Sciences", "SocBeh"],
    ["Natural Sciences", "NatSci"],
    ["Quantitative Reasoning", "Quant"],
  ]),
};

// UTSC has no field_credit. These projects carry breadth labels but are explicitly
// 0.0 credits in the Human Biology Major (SCMAJ0215). Co-op is already
// excluded by courseCreditWeight in the app.
const zeroCreditProjects = new Set(["BIOB90H3", "BIOC90H3"]);

export function groupCourses(site, records) {
  const utm = site === "utm";
  const pattern = utm ? /^[A-Z]{3}\d{3}[HY]5$/ : /^[A-Z]{3}[A-D]\d{2}[HY]3$/;
  const groups = Object.fromEntries([...categories[site].values(), "None"].map(key => [key, []]));
  const seen = new Set();
  for (const record of records) {
    const code = record.title;
    if (!pattern.test(code)) continue;
    if (seen.has(code)) throw new Error(`Duplicate calendar course: ${code}`);
    seen.add(code);

    const names = utm ? record.field_distribution_requirements : record.field_breadth_requirements;
    if (!Array.isArray(names) || (utm && !("field_credit" in record))) {
      throw new Error(`Missing calendar fields for ${code}`);
    }
    if ((utm ? record.field_credit === "0.00" : zeroCreditProjects.has(code)) ||
        (names.length === 1 && names[0] === "None")) {
      groups.None.push(code);
      continue;
    }
    // Only use UTM categories when the explicit credit agrees with the H/Y weight.
    if (utm && record.field_credit !== (code.at(-2) === "H" ? "0.50" : "1.00")) continue;
    const keys = names.map(name => typeof name === "string"
      ? categories[site].get(name.replaceAll(" and ", " & ")) : undefined);
    // Never turn a partially recognized list into a single automatic category.
    if (keys.includes(undefined)) {
      console.warn("Unknown category, leaving for manual review", code, names);
      continue;
    }
    for (const key of new Set(keys)) groups[key].push(code);
  }
  for (const codes of Object.values(groups)) codes.sort();
  return groups;
}

export async function saveIndex(utm, utsc) {
  const index = { ERIN: groupCourses("utm", utm), SCAR: groupCourses("utsc", utsc) };
  for (const [campus, groups] of Object.entries(index)) {
    const count = new Set(Object.values(groups).flat()).size;
    // The 2026-27 feeds have over 2,400 and 1,900 categorized codes respectively.
    if (count < (campus === "ERIN" ? 2200 : 1800)) throw new Error(`Incomplete ${campus} index: ${count}`);
    console.log(campus, count, "indexed courses");
  }
  const file = new URL("../apps/web/src/lib/degree/campus-categories.json", import.meta.url);
  const temp = new URL(file.href + ".tmp");
  await writeFile(temp, JSON.stringify(index) + "\n");
  await rename(temp, file);
}

if (import.meta.main) await saveIndex(await download("utm"), await download("utsc"));
