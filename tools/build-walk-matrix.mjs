/**
 * One-off: build a walking-duration matrix for all UTSG buildings using the
 * FOSSGIS OSRM instance (foot profile). Output: tools/walk-matrix.json
 *   { version, generatedAt, source, codes: string[], seconds: number[][] }
 * seconds[i][j] = walk seconds from codes[i] to codes[j] (-1 = unroutable),
 * using the quickest doors and counting the walk inside each building. See
 * apps/web/src/lib/walk-doors.ts.
 * Also writes tools/walk-doors.json, the doors each time was measured between,
 * so /api/walk-route draws the same walk:
 *   { version, codes: string[], doors: string[] }
 * doors[i] has two digits per destination: the door of codes[i], then the door
 * of codes[j]. 0 is the middle of the building, and 1 is its first door in
 * building-doors.json.
 * Chunked requests (sources x destinations <= ~95x95) to respect table limits,
 * 1s pause between requests to be polite to the public server.
 */
import { readFile, writeFile } from "node:fs/promises";

import { indoorSeconds, quickestWalk, walkCandidates } from "../apps/web/src/lib/walk-doors.ts";

const OSRM = "https://routing.openstreetmap.de/routed-foot/table/v1/foot/";
const CHUNK = 95;

const buildings = JSON.parse(
  await readFile(new URL("../apps/web/src/data/buildings.json", import.meta.url), "utf8"),
);
const doors = JSON.parse(
  await readFile(new URL("../apps/web/src/data/building-doors.json", import.meta.url), "utf8"),
);
const codes = buildings.map((b) => b.code);
const n = codes.length;

// Route between every candidate start: the middle of each building and its doors.
const points = [];
const candidates = buildings.map((b) =>
  walkCandidates(b, doors).map((point) => points.push(point) - 1),
);
const coords = points.map((point) => `${point.lng},${point.lat}`);
const routed = points.map(() => new Array(points.length).fill(null));
const starts = [];
console.log(`buildings: ${n}, starting points: ${points.length}`);

const chunks = [];
for (let i = 0; i < points.length; i += CHUNK) {
  chunks.push([i, Math.min(i + CHUNK, points.length)]);
}

for (const [srcStart, srcEnd] of chunks) {
  for (const [dstStart, dstEnd] of chunks) {
    const srcIdx = [];
    const dstIdx = [];
    for (let i = srcStart; i < srcEnd; i += 1) srcIdx.push(i);
    for (let j = dstStart; j < dstEnd; j += 1) dstIdx.push(j);
    const union = [...new Set([...srcIdx, ...dstIdx])];
    const local = new Map(union.map((globalIdx, localIdx) => [globalIdx, localIdx]));
    const url =
      OSRM +
      union.map((i) => coords[i]).join(";") +
      `?annotations=duration&sources=${srcIdx.map((i) => local.get(i)).join(";")}` +
      `&destinations=${dstIdx.map((j) => local.get(j)).join(";")}`;

    const res = await fetch(url);
    if (!res.ok) throw new Error(`OSRM ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    if (data.code !== "Ok") throw new Error(`OSRM code ${data.code}`);

    data.durations.forEach((row, si) => {
      row.forEach((value, dj) => {
        routed[srcIdx[si]][dstIdx[dj]] = value;
      });
    });
    // OSRM moves each point to the nearest path, which is where the walk starts.
    data.sources.forEach(({ location: [lng, lat] }, si) => {
      starts[srcIdx[si]] = { lat, lng };
    });
    console.log(`chunk src[${srcStart}-${srcEnd}) x dst[${dstStart}-${dstEnd}) done`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const indoor = candidates.map((indexes, i) =>
  indexes.map((index) => indoorSeconds(buildings[i], starts[index])),
);
const crowded = candidates.findIndex((indexes) => indexes.length > 10);
if (crowded >= 0) throw new Error(`${codes[crowded]} has too many doors for one digit`);

const walks = candidates.map((from, i) =>
  candidates.map((to, j) =>
    i === j
      ? { from: 0, to: 0, seconds: 0 }
      : quickestWalk(indoor[i], indoor[j], (a, b) => routed[from[a]][to[b]]),
  ),
);
const seconds = walks.map((row) => row.map((walk) => (walk ? Math.round(walk.seconds) : -1)));
const walkDoors = walks.map((row) =>
  row.map((walk) => (walk ? `${walk.from}${walk.to}` : "00")).join(""),
);

// sanity: BA -> MP should be a short walk (2-6 min)
const ba = codes.indexOf("BA");
const mp = codes.indexOf("MP");
console.log("BA->MP seconds:", seconds[ba][mp]);
if (seconds[ba][mp] < 30 || seconds[ba][mp] > 900) throw new Error("BA->MP sanity check failed");

const unroutable = [];
for (let i = 0; i < n; i += 1) {
  const bad = seconds[i].filter((v) => v === -1).length;
  if (bad > n / 2) unroutable.push(codes[i]);
}
console.log("mostly-unroutable buildings:", unroutable);

await writeFile(
  new URL("./walk-matrix.json", import.meta.url),
  JSON.stringify({
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "OSRM foot profile via routing.openstreetmap.de (FOSSGIS), OpenStreetMap data (ODbL)",
    codes,
    seconds,
  }),
);
await writeFile(
  new URL("./walk-doors.json", import.meta.url),
  `${JSON.stringify({ version: 1, codes, doors: walkDoors }, null, 1)}\n`,
);
console.log("wrote tools/walk-matrix.json and tools/walk-doors.json");
