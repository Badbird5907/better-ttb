import assert from "node:assert/strict";
import test from "node:test";

import { matchBuildingDoors, overpassQuery } from "./building-doors-lib.mjs";

const at = (lat, lon) => ({ lat, lon });
// About 80 m by 110 m, with a second building sharing its east wall.
const WEST = [at(43.66, -79.4), at(43.661, -79.4), at(43.661, -79.399), at(43.66, -79.399), at(43.66, -79.4)];
const EAST = [at(43.66, -79.399), at(43.661, -79.399), at(43.661, -79.398), at(43.66, -79.398), at(43.66, -79.399)];
const way = (id, geometry) => ({ type: "way", id, tags: { building: "university" }, geometry });
const door = (id, lat, lon, tags = {}) => ({ type: "node", id, lat, lon, tags: { entrance: "yes", ...tags } });
const building = (code, lat, lng) => ({ code, lat, lng });

test("gives each building the doors on its own outline", () => {
  const doors = matchBuildingDoors(
    [building("W", 43.6605, -79.3995), building("E", 43.6605, -79.3985), building("FAR", 43.67, -79.41)],
    [way(1, WEST), way(2, EAST), door(12, 43.661, -79.3995, { entrance: "main" }), door(11, 43.6605, -79.4), door(13, 43.66, -79.3985)],
  );

  assert.deepEqual(doors, {
    W: [[43.6605, -79.4], [43.661, -79.3995]],
    E: [[43.66, -79.3985]],
  });
});

test("ignores doors students cannot use", () => {
  const doors = matchBuildingDoors(
    [building("W", 43.6605, -79.3995)],
    [
      way(1, WEST),
      door(1, 43.6602, -79.4, { entrance: "emergency" }),
      door(2, 43.6603, -79.4, { entrance: "garage" }),
      door(3, 43.6604, -79.4, { access: "private" }),
      door(4, 43.6605, -79.4, { access: "yes" }),
    ],
  );

  assert.deepEqual(doors, { W: [[43.6605, -79.4]] });
});

test("reads outlines split across a relation and prefers the smallest one", () => {
  const campus = {
    type: "relation",
    id: 9,
    tags: { building: "yes" },
    members: [
      { type: "way", role: "outer", geometry: [at(43.65, -79.41), at(43.67, -79.41), at(43.67, -79.39)] },
      { type: "way", role: "outer", geometry: [at(43.67, -79.39), at(43.65, -79.39), at(43.65, -79.41)] },
    ],
  };
  const elements = [campus, way(1, WEST), door(1, 43.6605, -79.4), door(2, 43.665, -79.41)];

  assert.deepEqual(matchBuildingDoors([building("W", 43.6605, -79.3995)], elements), { W: [[43.6605, -79.4]] });
  assert.deepEqual(matchBuildingDoors([building("C", 43.655, -79.395)], elements), { C: [[43.665, -79.41]] });
});

test("accepts a point just outside its building, but not one across the street", () => {
  const elements = [way(1, WEST), door(1, 43.6605, -79.4)];

  assert.deepEqual(matchBuildingDoors([building("NEAR", 43.6605, -79.40003)], elements), { NEAR: [[43.6605, -79.4]] });
  assert.deepEqual(matchBuildingDoors([building("STREET", 43.6605, -79.4003)], elements), {});
});

test("asks Overpass for a box around every building", () => {
  assert.match(
    overpassQuery([building("A", 43.66, -79.4), building("B", 43.67, -79.39)]),
    /node\["entrance"\]\(43\.65800,-79\.40200,43\.67200,-79\.38800\)/,
  );
});
