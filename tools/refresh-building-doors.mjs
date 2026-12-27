/**
 * Refresh the mapped doors of the vendored buildings from OpenStreetMap.
 *
 * Writes the review artifact tools/building-doors.refreshed.json and prints
 * what changed. It never changes the app dataset. The app never calls Overpass.
 */
import { readFile, writeFile } from "node:fs/promises";

import { matchBuildingDoors, overpassQuery } from "./building-doors-lib.mjs";

const OVERPASS_URL = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
const OVERPASS_USER_AGENT =
  process.env.OVERPASS_USER_AGENT ??
  "better-ttb-building-doors/1.0 (+https://github.com/Badbird5907/better-ttb)";

const buildings = await readJson("../apps/web/src/data/buildings.json");
const previous = await readJson("../apps/web/src/data/building-doors.json", {});

const response = await fetch(OVERPASS_URL, {
  method: "POST",
  headers: { Accept: "application/json", "User-Agent": OVERPASS_USER_AGENT },
  body: new URLSearchParams({ data: overpassQuery(buildings) }),
});
if (!response.ok) {
  throw new Error(`Overpass HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

const { elements, remark } = await response.json();
// A query that runs out of time still answers 200, with part of the data.
if (remark) throw new Error(`Overpass: ${remark}`);

const doors = matchBuildingDoors(buildings, elements);
const codes = Object.keys(doors);
if (codes.length === 0) throw new Error("Refusing to write an empty door list");

const count = (value) => value?.length ?? 0;
for (const { code } of buildings) {
  if (JSON.stringify(doors[code]) !== JSON.stringify(previous[code])) {
    console.log(`${code}: ${count(previous[code])} -> ${count(doors[code])} doors`);
  }
}

// One building per line keeps the diff readable.
const lines = codes.map((code) => `  ${JSON.stringify(code)}: ${JSON.stringify(doors[code])}`);
await writeFile(new URL("./building-doors.refreshed.json", import.meta.url), `{\n${lines.join(",\n")}\n}\n`);
console.log(
  `wrote tools/building-doors.refreshed.json (${codes.length} of ${buildings.length} buildings, ` +
    `${codes.reduce((total, code) => total + doors[code].length, 0)} doors)`,
);

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
  } catch (error) {
    if (fallback !== undefined && error.code === "ENOENT") return fallback;
    throw error;
  }
}
