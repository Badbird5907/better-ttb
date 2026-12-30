import { weekPhase } from "./time";
import type { AlternateWeeks } from "./ttb-api";

/**
 * UofT lectures start 10 minutes after their listed start time (a listed
 * 13:00-14:00 class actually runs 13:10-14:00). The real window a student has to
 * walk between two back-to-back classes is therefore
 * `(next listed start + grace) - prev listed end`.
 *
 * This grace applies ONLY to walk-transfer feasibility. Gap-based rules
 * (e.g. max-gap) keep using listed times unchanged.
 */
export const UOFT_TRANSFER_GRACE_MINUTES = 10;

/**
 * Flat map of real pedestrian walking durations between buildings, keyed by
 * `"FROM|TO"` where `FROM`/`TO` are UTSG building codes. Values are whole
 * seconds. Only routable, known pairs are present; a missing key means "unknown"
 * and callers should fall back to their haversine estimate.
 *
 * Building codes are compared case-insensitively via {@link walkSecondsKey}.
 */
export type WalkSecondsMap = Record<string, number>;

/** Builds the canonical `"FROM|TO"` key used by {@link WalkSecondsMap}. */
export function walkSecondsKey(fromCode: string, toCode: string): string {
  return `${fromCode.trim().toUpperCase()}|${toCode.trim().toUpperCase()}`;
}

/**
 * Looks up the walking duration (seconds) between two building codes in a
 * {@link WalkSecondsMap}. Same building is always 0. Returns `null` when the
 * pair is unknown so callers can fall back to a haversine estimate.
 */
export function walkSecondsFromMap(
  map: WalkSecondsMap | undefined,
  fromCode: string,
  toCode: string,
): number | null {
  if (!fromCode || !toCode) {
    return null;
  }

  if (fromCode.trim().toUpperCase() === toCode.trim().toUpperCase()) {
    return 0;
  }

  if (!map) {
    return null;
  }

  const value = map[walkSecondsKey(fromCode, toCode)];
  return typeof value === "number" && value >= 0 ? value : null;
}

/**
 * Walk a day in chronological order. Each possible predecessor has a longest
 * route so far. A weekly stop replaces them all, an undated lab can be skipped.
 * Split only on phases shared by multiple stops, so that e.g. a tutorial is
 * absent exactly when its practical is present.
 * Visit nested classes for overlap warnings without adding a walk or
 * moving the next departure earlier. Do this separately for each week.
 */
export function visitWalks<T>(
  stops: readonly T[],
  weeksOf: (stop: T) => AlternateWeeks | undefined,
  visit: (from: T, to: T) => number,
  endOf?: (stop: T) => number,
): number {
  if (stops.length < 2) return 0;
  const nested = (from: number, to: number) => endOf && endOf(stops[to]!) < endOf(stops[from]!);
  if (!stops.some((stop) => {
    const weeks = weeksOf(stop);
    return weeks?.campus || weeks?.weeks;
  })) {
    let total = 0;
    let from = 0;
    for (let i = 1; i < stops.length; i++) {
      const minutes = visit(stops[from]!, stops[i]!);
      if (nested(from, i)) continue;
      total += minutes;
      from = i;
    }
    return total;
  }

  const weeks = stops.map(weeksOf);
  const phases = weeks.map(rule => rule?.weeks ? null : weekPhase(rule));
  const chosen = new Map<string, number>();
  const distances = new Map<number, number>();

  // A weekly leg can appear in several paths. Emit and measure it only once.
  function distance(from: number, to: number): number {
    const key = from * stops.length + to;
    const known = distances.get(key);
    if (known !== undefined) return known;
    const minutes = visit(stops[from]!, stops[to]!);
    distances.set(key, minutes);
    return minutes;
  }

  function follow(index: number, routes: Map<number, number>, week?: string): number {
    for (let i = index; i < stops.length; i++) {
      const dates = weeks[i]?.weeks;
      if (dates && (!week || !dates.includes(week))) continue;
      const phase = phases[i];
      const side = phase && chosen.get(phase.cycle);
      if (phase && side === undefined && phases.some((p, j) => j > i && p?.cycle === phase.cycle)) {
        chosen.set(phase.cycle, 0);
        const first = follow(i, new Map(routes), week);
        chosen.set(phase.cycle, 1);
        const second = follow(i, routes, week);
        chosen.delete(phase.cycle);
        return Math.max(first, second);
      }
      if (phase && side !== undefined && phase.side !== side) continue;

      // -1 is the route where no stop has run yet, e.g. a skipped lab.
      const required = dates || !weeks[i]?.campus || side != null;
      let longest = -1;
      for (const [from, minutes] of routes) {
        if (from !== -1 && nested(from, i)) {
          distance(from, i);
          continue;
        }
        longest = Math.max(longest, from === -1 ? 0 : minutes + distance(from, i));
        if (required) routes.delete(from);
      }
      if (longest >= 0) routes.set(i, longest);
    }
    return Math.max(0, ...routes.values());
  }

  // A route must be possible in a single week, including weeks outside all lists.
  let longest = follow(0, new Map([[-1, 0]]));
  const dates = new Set(weeks.flatMap(rule => rule?.weeks ?? []));
  for (const week of dates) longest = Math.max(longest, follow(0, new Map([[-1, 0]]), week));
  return longest;
}
