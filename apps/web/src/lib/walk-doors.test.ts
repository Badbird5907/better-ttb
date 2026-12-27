import { describe, expect, it } from "vitest";

import { indoorSeconds, quickestWalk, walkCandidates } from "./walk-doors";

const MIDDLE = { code: "A", lat: 43.66, lng: -79.4 };

describe("walkCandidates", () => {
  it("offers the middle of the building first, then its doors", () => {
    expect(walkCandidates(MIDDLE, { A: [[43.661, -79.401]] })).toEqual([
      { lat: 43.66, lng: -79.4 },
      { lat: 43.661, lng: -79.401 },
    ]);
  });

  it("falls back to the middle when no doors are mapped", () => {
    expect(walkCandidates(MIDDLE, {})).toEqual([{ lat: 43.66, lng: -79.4 }]);
  });
});

describe("indoorSeconds", () => {
  it("walks 100 metres in 72 seconds, in any direction", () => {
    const north = { lat: MIDDLE.lat + 100 / 111_195, lng: MIDDLE.lng };
    const east = {
      lat: MIDDLE.lat,
      lng: MIDDLE.lng + 100 / (111_195 * Math.cos((MIDDLE.lat * Math.PI) / 180)),
    };

    expect(indoorSeconds(MIDDLE, north)).toBeCloseTo(72, 1);
    expect(indoorSeconds(MIDDLE, east)).toBeCloseTo(72, 1);
    expect(indoorSeconds(MIDDLE, MIDDLE)).toBe(0);
  });
});

describe("quickestWalk", () => {
  const table = (rows: (number | null)[][]) => (from: number, to: number) => rows[from]![to];

  it("leaves by the door facing the destination instead of going around", () => {
    // Middle first: its nearest path is on the far side of the building.
    expect(quickestWalk([12, 26], [18], table([[226], [101]]))).toEqual({
      from: 1,
      to: 0,
      seconds: 145,
    });
  });

  it("does not treat crossing a building as free", () => {
    // The far door saves 20 seconds outside but costs 60 inside.
    expect(quickestWalk([10, 70], [10], table([[100], [80]]))).toMatchObject({
      from: 0,
      seconds: 120,
    });
  });

  it("skips unroutable pairs and gives up when none is left", () => {
    expect(quickestWalk([0, 5], [0], table([[null], [90]]))).toMatchObject({ from: 1, seconds: 95 });
    expect(quickestWalk([0], [0], table([[-1]]))).toBeNull();
  });
});
