import { describe, expect, it } from "vitest";

import walkDoorsData from "@/data/walk-doors.json";
import { BUILDING_DATA_VERSION, BUILDING_DOORS } from "@/lib/buildings";
import { WALK_MATRIX } from "@/lib/walk-matrix";

import {
  lookupBuildingRecord,
  osrmRequestHeaders,
  osrmRouteUrl,
  walkDoors,
  walkRouteCacheKey,
} from "./walk-route";

describe("walk-route building validation", () => {
  it("accepts TL and BF as known route endpoints", () => {
    expect(lookupBuildingRecord("tl")).toMatchObject({ code: "TL" });
    expect(lookupBuildingRecord("BF")).toMatchObject({ code: "BF" });
  });

  it("continues to reject unknown and non-geographic codes", () => {
    expect(lookupBuildingRecord("ZZ")).toBeNull();
    expect(lookupBuildingRecord("ON")).toBeNull();
  });

  it("namespaces KV routes by the vendored building-data version", () => {
    expect(walkRouteCacheKey(" oh ", "bf")).toBe(
      `route:${BUILDING_DATA_VERSION}:OH:BF`,
    );
    expect(walkRouteCacheKey("OH", "BF")).not.toContain("route:v1:");
  });
});

describe("walk-route OSRM request", () => {
  it("identifies itself, because OSRM 403s requests without a User-Agent", () => {
    expect(osrmRequestHeaders()["User-Agent"]).toMatch(/better-ttb/);
  });

  it("asks OSRM for lng,lat pairs in walking-route order", () => {
    const url = osrmRouteUrl(
      { lat: 43.66, lng: -79.4 },
      { lat: 43.67, lng: -79.39 },
    );

    expect(url).toContain("/-79.4,43.66;-79.39,43.67");
    expect(url).toContain("geometries=geojson");
  });
});

describe("walk-route doors", () => {
  const building = (code: string) => lookupBuildingRecord(code)!;

  it("lists a door pair for every pair in the walk matrix", () => {
    expect(walkDoorsData.codes).toEqual(WALK_MATRIX.codes);
    expect(walkDoorsData.doors).toHaveLength(walkDoorsData.codes.length);

    const starts = walkDoorsData.codes.map((code) => 1 + (BUILDING_DOORS[code]?.length ?? 0));
    walkDoorsData.doors.forEach((row, from) => {
      expect(row).toMatch(/^\d+$/);
      expect(row).toHaveLength(walkDoorsData.codes.length * 2);
      starts.forEach((count, to) => {
        // A higher index means the doors were refreshed without the matrix.
        expect(Number(row[to * 2])).toBeLessThan(starts[from]!);
        expect(Number(row[to * 2 + 1])).toBeLessThan(count);
      });
    });
  });

  it("leaves McLennan by a St. George side door to reach Myhal", () => {
    const { from, to } = walkDoors(building("MP"), building("MY"));

    expect(from.lng).toBeGreaterThan(building("MP").lng);
    expect(to.lng).toBeLessThan(building("MY").lng);
    // The way back uses the same doors.
    expect(walkDoors(building("MY"), building("MP"))).toEqual({ from: to, to: from });
  });

  it("starts from the middle of a building without mapped doors", () => {
    const { lat, lng } = building("AP");

    expect(BUILDING_DOORS.AP).toBeUndefined();
    expect(walkDoors(building("AP"), building("OI")).from).toEqual({ lat, lng });
  });
});
