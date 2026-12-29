import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { crossesCampuses } from "@better-ttb/shared";
import { buildingsData } from "@/lib/buildings";
import walkDoorsData from "@/data/walk-doors.json";
import { BUILDING_DATA_VERSION, BUILDING_DOORS } from "@/lib/buildings";
import { walkCandidates, type WalkPoint } from "@/lib/walk-doors";
import { bindings } from "@/server/env";

export interface BuildingRecord {
  code: string;
  lat: number;
  lng: number;
}

/** Cached walking route between two buildings. Coordinates are `[lat, lng]`. */
interface WalkRoute {
  durationSeconds: number;
  distanceMeters: number;
  coordinates: Array<[number, number]>;
}

const BUILDINGS_BY_CODE = new Map<string, BuildingRecord>(
  (buildingsData as BuildingRecord[]).map((building) => [building.code, building]),
);

const WALK_DOOR_ROWS = new Map(
  walkDoorsData.codes.map((code, index) => [code, { index, row: walkDoorsData.doors[index]! }]),
);

/**
 * The doors the walk matrix timed this pair between, so the drawn route and the
 * minutes agree. They are chosen when the matrix is built because OSRM's table
 * service, which compares doors, takes seconds to answer.
 */
export function walkDoors(
  origin: BuildingRecord,
  destination: BuildingRecord,
): { from: WalkPoint; to: WalkPoint } {
  // Campus matrices outside St. George route between building centres.
  if (!WALK_DOOR_ROWS.has(origin.code) || !WALK_DOOR_ROWS.has(destination.code)) {
    return { from: origin, to: destination };
  }
  const { row } = WALK_DOOR_ROWS.get(origin.code)!;
  const { index } = WALK_DOOR_ROWS.get(destination.code)!;

  return {
    from: walkCandidates(origin, BUILDING_DOORS)[Number(row[index * 2])]!,
    to: walkCandidates(destination, BUILDING_DOORS)[Number(row[index * 2 + 1])]!,
  };
}

export function lookupBuildingRecord(code: string): BuildingRecord | null {
  return BUILDINGS_BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

const OSRM_BASE = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";
const OSRM_USER_AGENT = "better-ttb/1.0 (+https://ttb.evanyu.dev)";

export function osrmRouteUrl(origin: WalkPoint, destination: WalkPoint): string {
  return (
    `${OSRM_BASE}/${origin.lng},${origin.lat};${destination.lng},${destination.lat}` +
    `?overview=full&geometries=geojson&alternatives=false&steps=false`
  );
}

/**
 * Headers for the public OSRM instance, which answers 403 to any request
 * without a User-Agent. Workers' `fetch()` sends none by default, so omitting
 * this turns every uncached building pair into a straight-line fallback.
 */
export function osrmRequestHeaders(): Record<string, string> {
  return { "User-Agent": OSRM_USER_AGENT, Accept: "application/json" };
}

export function walkRouteCacheKey(from: string, to: string): string {
  return `route:${BUILDING_DATA_VERSION}:${from.trim().toUpperCase()}:${to.trim().toUpperCase()}`;
}

export const Route = createFileRoute("/api/walk-route")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const from = (url.searchParams.get("from") ?? "").trim().toUpperCase();
        const to = (url.searchParams.get("to") ?? "").trim().toUpperCase();

        const origin = lookupBuildingRecord(from);
        const destination = lookupBuildingRecord(to);

        if (!origin || !destination || crossesCampuses(from, to)) {
          return Response.json({ error: "invalid_building_code" }, { status: 400 });
        }

        const headers = {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=31536000",
        };
        const key = walkRouteCacheKey(from, to);
        const cached = await bindings.KV.get(key);

        if (cached) {
          return new Response(cached, { headers });
        }

        let route: WalkRoute;

        try {
          const doors = walkDoors(origin, destination);
          const response = await fetch(osrmRouteUrl(doors.from, doors.to), {
            headers: osrmRequestHeaders(),
          });

          if (!response.ok) {
            return Response.json({ error: "routing_upstream_error" }, { status: 502 });
          }

          const payload = (await response.json()) as OsrmResponse;
          const parsed = parseOsrmRoute(payload);

          if (!parsed) {
            return Response.json({ error: "routing_no_route" }, { status: 502 });
          }

          route = parsed;
        } catch {
          return Response.json({ error: "routing_upstream_error" }, { status: 502 });
        }

        const body = JSON.stringify(route);
        // The versioned URL and KV key make this response immutable for the
        // current vendored building coordinates.
        await bindings.KV.put(key, body);

        return new Response(body, { headers });
      },
    },
  },
});

interface OsrmResponse {
  code?: string;
  routes?: Array<{
    duration?: number;
    distance?: number;
    geometry?: { coordinates?: Array<[number, number]> };
  }>;
}

/** Converts an OSRM route (GeoJSON lon,lat) into our lat,lng {@link WalkRoute}. */
function parseOsrmRoute(payload: OsrmResponse): WalkRoute | null {
  if (payload.code && payload.code !== "Ok") {
    return null;
  }

  const route = payload.routes?.[0];
  const coordinates = route?.geometry?.coordinates;

  if (!route || !Array.isArray(coordinates) || coordinates.length === 0) {
    return null;
  }

  return {
    durationSeconds: Math.round(route.duration ?? 0),
    distanceMeters: Math.round(route.distance ?? 0),
    coordinates: coordinates.map(([lng, lat]) => [lat, lng] as [number, number]),
  };
}
