import type { Choice } from "./layouts";
import type { EvaluationContext } from "./rules";
import type { CandidateTimetable, Term } from "./types";

export interface Layout {
  best: CandidateTimetable;
  variants: Choice[][];
  count: number;
  /** Group index per activity, excluding tutorials. */
  shape: string;
  days: number;
  walk: number;
  gap: number;
  start: number;
}

export function tradeoffs(context: EvaluationContext, term?: Term) {
  const { extras } = context;
  let gap = 0;
  let days = 0;
  let walk = 0;
  for (const current of term ? [term] : ["fall", "winter"] as const) {
    days += extras.daysOnCampus[current].length;
    walk += extras.walkMinutesByTerm[current];
    let day = 0;
    let end = 0;
    for (const meeting of context.meetingsByTerm[current]) {
      if (meeting.day !== day) {
        day = meeting.day;
        end = 0;
      }
      if (end) gap = Math.max(gap, meeting.startMillis - end);
      end = Math.max(end, meeting.endMillis);
    }
  }
  const start = term ? extras.earliestStartByTerm[term] : extras.earliestStart;
  return { days, walk, gap, start: -(start ?? 0) };
}

function severity(candidate: CandidateTimetable) {
  return candidate.conflicts?.reduce((sum, item) => sum + item.endMillis - item.startMillis, 0) ?? 0;
}

/** Preserve the least-conflicting tiers when re-sorting results in the UI. */
export function compareConflicts(a: CandidateTimetable, b: CandidateTimetable) {
  return (a.conflicts?.length ?? 0) - (b.conflicts?.length ?? 0) || severity(a) - severity(b);
}

export function compareCandidates(a: CandidateTimetable, b: CandidateTimetable, withinLayout?: Term): number {
  const rank = compareConflicts(a, b) || b.score - a.score ||
    (a.pairingAdvice?.length ?? 0) - (b.pairingAdvice?.length ?? 0) ||
    (withinLayout ? a.extras.walkMinutesByTerm[withinLayout] - b.extras.walkMinutesByTerm[withinLayout] : 0);
  if (rank) return rank;
  for (const [index, selection] of a.selections.entries()) {
    const other = b.selections[index]!;
    if (selection.sectionName !== other.sectionName) {
      return selection.sectionName.localeCompare(other.sectionName);
    }
  }
  return 0;
}

/**
 * Layouts arrive complete. Keep only the highest scores, the best per
 * non-tutorial timetable, and the four tradeoff leaders. Even a very late
 * lecture change can then displace a long run of equally good tutorial moves.
 */
export function createShortlist(limit: number) {
  const ranked: Layout[] = [];
  const distinct: Layout[] = [];
  const measures = ["days", "walk", "gap", "start"] as const;
  const leaders = new Map<typeof measures[number], Layout>();

  function retain(list: Layout[], layout: Layout) {
    if (list.length === limit && compareCandidates(layout.best, list[list.length - 1]!.best) >= 0) return;
    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (compareCandidates(layout.best, list[mid]!.best) < 0) high = mid;
      else low = mid + 1;
    }
    list.splice(low, 0, layout);
    if (list.length > limit) list.pop();
  }

  function add(layout: Layout) {
    retain(ranked, layout);
    for (const measure of measures) {
      const prior = leaders.get(measure);
      if (!prior || (compareConflicts(layout.best, prior.best) ||
        layout[measure] - prior[measure] || compareCandidates(layout.best, prior.best)) < 0) {
        leaders.set(measure, layout);
      }
    }
    const index = distinct.findIndex(item => item.shape === layout.shape);
    if (index >= 0) {
      if (compareCandidates(layout.best, distinct[index]!.best) >= 0) return;
      distinct.splice(index, 1);
    }
    retain(distinct, layout);
  }

  function results(): Layout[] {
    const best = ranked[0];
    if (!best) return [];
    const result = new Set([best]);
    const shapes = new Set([best.shape]);
    const tradeoffs = measures.flatMap(measure => {
      const leader = leaders.get(measure)!;
      return leader[measure] < best[measure] ? [leader] : [];
    });
    // A larger clash count or duration must never buy a diversity slot.
    const pool = [...new Set([...tradeoffs, ...distinct, ...ranked])]
      .sort((a, b) => compareConflicts(a.best, b.best));
    for (let i = 0; i < pool.length && result.size < limit;) {
      const first = pool[i]!;
      let end = i + 1;
      while (end < pool.length && !compareConflicts(first.best, pool[end]!.best)) end++;
      const tier = pool.slice(i, end);
      // Reserve one materially different week, then include strict metric
      // improvements even when moving a tutorial is all it takes to get one.
      const different = tier.find(layout => !shapes.has(layout.shape));
      if (different) {
        result.add(different);
        shapes.add(different.shape);
      }
      for (const layout of tier) {
        if (result.size >= limit) break;
        if (tradeoffs.includes(layout) || !shapes.has(layout.shape)) {
          result.add(layout);
          shapes.add(layout.shape);
        }
      }
      for (const layout of tier) {
        if (result.size >= limit) break;
        result.add(layout);
      }
      i = end;
    }
    return [...result].sort((a, b) => compareConflicts(a.best, b.best) || b.best.score - a.best.score);
  }

  return { add, results };
}
