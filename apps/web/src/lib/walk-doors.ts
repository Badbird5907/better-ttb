/**
 * Picks the doors a walk between two buildings uses.
 *
 * Buildings are vendored as one point in their middle, and a route that starts
 * there leaves by whichever path is nearest. For McLennan that is the Huron
 * side, so the walk to Myhal, straight across St. George, went around the
 * building. A walk can start at any mapped door instead, and the quickest total
 * wins: middle of the building to the door, the route, then door to middle.
 *
 * The indoor part keeps a shortcut through a large building from being free.
 * The middle stays a candidate because many buildings have only some of their
 * doors mapped, or none.
 *
 * Shared with `tools/build-walk-matrix.mjs`, which picks the doors, so keep it
 * free of `@/` imports.
 */

export interface WalkPoint {
  lat: number;
  lng: number;
}

/** Mapped doors by building code, as `[lat, lng]`. */
export type BuildingDoors = Readonly<Record<string, ReadonlyArray<readonly number[]>>>;

/** The OSRM foot profile walks at 5 km/h. */
const METERS_PER_SECOND = 5 / 3.6;
const METERS_PER_DEGREE_LAT = 111_195;

/** Every point a walk to or from a building may use. The middle comes first. */
export function walkCandidates(
  building: WalkPoint & { code: string },
  doors: BuildingDoors,
): WalkPoint[] {
  return [
    { lat: building.lat, lng: building.lng },
    ...(doors[building.code] ?? []).map(([lat, lng]) => ({ lat: lat!, lng: lng! })),
  ];
}

/** Seconds to walk in a straight line, for the part of a walk inside a building. */
export function indoorSeconds(middle: WalkPoint, door: WalkPoint): number {
  const north = (door.lat - middle.lat) * METERS_PER_DEGREE_LAT;
  const east =
    (door.lng - middle.lng) * METERS_PER_DEGREE_LAT * Math.cos((middle.lat * Math.PI) / 180);

  return Math.hypot(north, east) / METERS_PER_SECOND;
}

/**
 * The candidate pair with the shortest total, or `null` when none is routable.
 * `fromIndoor` and `toIndoor` hold {@link indoorSeconds} for each candidate.
 */
export function quickestWalk(
  fromIndoor: readonly number[],
  toIndoor: readonly number[],
  routeSeconds: (from: number, to: number) => number | null | undefined,
): { from: number; to: number; seconds: number } | null {
  let best: { from: number; to: number; seconds: number } | null = null;

  fromIndoor.forEach((leave, from) => {
    toIndoor.forEach((arrive, to) => {
      const route = routeSeconds(from, to);

      if (route === null || route === undefined || route < 0) {
        return;
      }

      const seconds = leave + route + arrive;

      if (best === null || seconds < best.seconds) {
        best = { from, to, seconds };
      }
    });
  });

  return best;
}
