import { readFile, writeFile } from "node:fs/promises";

const data = new URL("../apps/web/src/data/", import.meta.url);
const buildings = JSON.parse(await readFile(new URL("campus-buildings.json", data)));
const walks = {};
// Route each campus separately. There is no walking estimate between campuses.
for (const campus of ["UTM", "UTSC"]) {
  const points = buildings.filter(b => b.code.startsWith(campus + "-"));
  const coords = points.map(b => b.lng + "," + b.lat).join(";");
  const res = await fetch("https://routing.openstreetmap.de/routed-foot/table/v1/foot/" + coords, {
    headers: { "User-Agent": "BetterTTB/1.0 (https://ttb.evanyu.dev)" },
  });
  if (!res.ok) throw new Error("OSRM HTTP " + res.status);
  const { durations } = await res.json();
  for (const [i, from] of points.entries()) {
    walks[from.code] = {};
    for (const [j, to] of points.entries()) {
      const seconds = durations[i][j];
      if (Number.isFinite(seconds)) walks[from.code][to.code] = Math.round(seconds);
    }
  }
  await new Promise(resolve => setTimeout(resolve, 1100));
}
await writeFile(new URL("campus-walks.json", data), JSON.stringify(walks, null, 2) + "\n");
