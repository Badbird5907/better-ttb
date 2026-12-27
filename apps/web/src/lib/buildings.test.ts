import { describe, expect, it } from "vitest";

import buildingsData from "@/data/buildings.json";
import matrixData from "@/data/walk-matrix.json";
import {
  BUILDING_DATA_VERSION,
  BUILDING_DOORS,
  BUILDING_INDEX,
  computeBuildingDataVersion,
} from "@/lib/buildings";
import { indoorSeconds } from "@/lib/walk-doors";
import { lookupWalkSeconds, type WalkMatrix } from "@/lib/walk-matrix";

interface BuildingRecord {
  code: string;
  name: string;
  shortName: string;
  address: string;
  lat: number;
  lng: number;
  source: string;
}

const buildings = buildingsData as BuildingRecord[];
const matrix = matrixData as WalkMatrix;

describe("vendored building geography", () => {
  it("has unique valid UTSG buildings aligned exactly with the walking matrix", () => {
    const codes = buildings.map((building) => building.code);

    expect(new Set(codes).size).toBe(codes.length);
    expect(matrix.codes).toEqual(codes);
    expect(matrix.seconds).toHaveLength(codes.length);
    matrix.seconds.forEach((row) => expect(row).toHaveLength(codes.length));

    buildings.forEach((building) => {
      expect(Number.isFinite(building.lat)).toBe(true);
      expect(Number.isFinite(building.lng)).toBe(true);
      expect(building.lat).toBeGreaterThan(43.6);
      expect(building.lat).toBeLessThan(43.7);
      expect(building.lng).toBeGreaterThan(-79.42);
      expect(building.lng).toBeLessThan(-79.36);
    });
  });

  it("contains TL and RO while keeping ON out of the geographic dataset", () => {
    expect(buildings.find((building) => building.code === "TL")).toMatchObject({
      name: "Lawson Centre",
      address: "6 Hoskin Ave, Toronto",
      lat: 43.6660807,
      lng: -79.3967084,
      source: "lsm+nominatim-osm-way-1545519650",
    });
    expect(buildings.find((building) => building.code === "RO")).toMatchObject({
      name: "Royal Ontario Museum",
      shortName: "ROM",
      source: "concept3d-live-497525",
    });
    expect(BUILDING_INDEX.ON).toBeUndefined();
  });

  it("resolves the Lawson-to-Bancroft walk to roughly twelve minutes", () => {
    const seconds = lookupWalkSeconds("TL", "BF");

    expect(seconds).not.toBeNull();
    expect(seconds!).toBeGreaterThanOrEqual(10 * 60);
    expect(seconds!).toBeLessThanOrEqual(15 * 60);
  });

  it("keeps every mapped door on a known building", () => {
    const byCode = new Map(buildings.map((building) => [building.code, building]));

    Object.entries(BUILDING_DOORS).forEach(([code, doors]) => {
      const building = byCode.get(code)!;

      expect(building, code).toBeDefined();
      expect(doors.length, code).toBeGreaterThan(0);
      doors.forEach(([lat, lng]) => {
        // Even Medical Sciences reaches less than two minutes from its middle.
        expect(indoorSeconds(building, { lat: lat!, lng: lng! }), code).toBeLessThan(120);
      });
    });
  });

  it("walks through buildings instead of around them", () => {
    // Before doors were mapped these took 226, 504 and 257 seconds.
    expect(lookupWalkSeconds("MP", "MY")!).toBeLessThan(180);
    expect(lookupWalkSeconds("MS", "UC")!).toBeLessThan(330);
    expect(lookupWalkSeconds("LM", "MP")!).toBeLessThan(120);
    // Crossing a building still takes time.
    expect(lookupWalkSeconds("LM", "MP")!).toBeGreaterThan(60);
  });

  it("changes the route-cache version when a door changes", () => {
    const point = [{ code: "MP", lat: 43.660912, lng: -79.39859 }];

    expect(computeBuildingDataVersion(point, { MP: [[43.6607357, -79.3982189]] })).not.toBe(
      computeBuildingDataVersion(point),
    );
    expect(computeBuildingDataVersion(point, { MY: [[43.6609084, -79.3968404]] })).toBe(
      computeBuildingDataVersion(point),
    );
  });

  it("changes the route-cache version when OH coordinates move", () => {
    const oldCoordinates = [{ code: "OH", lat: 43.66635389249167, lng: -79.3889071873712 }];
    const movedCoordinates = [{ code: "OH", lat: 43.666409, lng: -79.388664 }];

    expect(computeBuildingDataVersion(oldCoordinates)).not.toBe(
      computeBuildingDataVersion(movedCoordinates),
    );
    expect(BUILDING_DATA_VERSION).toMatch(/^b1-[a-z0-9]+$/);
  });
});
