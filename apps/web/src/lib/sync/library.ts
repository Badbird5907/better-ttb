import { programKey } from "@/lib/degree/calendar";
import type { BreadthAssignments } from "@/lib/degree/breadth";
import { groupPlans } from "@/lib/plan-variations";
import { pinnedKey } from "@/lib/timetable";
import { normalizeAssignments } from "@/stores/breadth";
import {
  migrateCompletedCoursesState,
  type CompletedCourseGrade,
} from "@/stores/completed-courses";
import { migrateDegreePlanState } from "@/stores/degree";
import {
  createId,
  createPlan,
  normalizePlans,
  type PinnedCourse,
  type Plan,
} from "@/stores/plan";

/** 2 added breadth answers that split a full credit between two categories. */
export const LIBRARY_VERSION = 2;

/**
 * Everything an account syncs. What a device is looking at (the open plan, the
 * term, the theme, collapsed cards) stays on that device.
 */
export interface Library {
  version: typeof LIBRARY_VERSION;
  plans: Plan[];
  completed: Record<string, CompletedCourseGrade>;
  programs: string[];
  overrides: Record<string, string[]>;
  breadth: BreadthAssignments;
}

export const EMPTY_LIBRARY: Library = {
  version: LIBRARY_VERSION,
  plans: [],
  completed: {},
  programs: [],
  overrides: {},
  breadth: {},
};

/** Saved by a newer build. Reading it here would drop whatever that build added. */
export class NewerLibraryError extends Error {}

export function normalizeLibrary(value: unknown): Library {
  const raw = (value ?? {}) as Partial<Record<keyof Library, unknown>>;

  if (typeof raw.version === "number" && raw.version > LIBRARY_VERSION) {
    throw new NewerLibraryError();
  }

  const degree = migrateDegreePlanState({
    selectedPrograms: raw.programs,
    manualOverrides: raw.overrides,
  });

  return {
    version: LIBRARY_VERSION,
    plans: normalizePlans(raw.plans),
    completed: migrateCompletedCoursesState({ courses: raw.completed }).courses,
    programs: degree.selectedPrograms,
    overrides: degree.manualOverrides,
    breadth: normalizeAssignments(raw.breadth),
  };
}

/** Whether two values hold the same data, whatever order their keys are in. */
export function same(left: unknown, right: unknown): boolean {
  return left === right || stableJson(left) === stableJson(right);
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([left], [right]) => (left < right ? -1 : 1)),
        )
      : entry,
  ) ?? "";
}

/**
 * Combines edits made here with edits made on another device, given the version
 * both started from. Only when both changed the very same thing does one win,
 * and that is the edit made here. An edit beats a deletion.
 */
export function mergeLibraries(base: Library, local: Library, remote: Library): Library {
  return {
    version: LIBRARY_VERSION,
    // Normalized in case one side deleted the main plan of a kept variation.
    plans: normalizePlans(
      mergeList(base.plans, local.plans, remote.plans, (plan) => plan.id, mergePlan),
    ),
    completed: mergeRecord(base.completed, local.completed, remote.completed),
    programs: mergeList(base.programs, local.programs, remote.programs, programKey, pick),
    overrides: withoutEmpty(
      mergeRecord(base.overrides, local.overrides, remote.overrides, (was, here, there) =>
        mergeSet(was ?? [], here, there),
      ),
    ),
    breadth: mergeRecord(base.breadth, local.breadth, remote.breadth),
  };
}

function mergePlan(base: Plan | undefined, local: Plan, remote: Plan): Plan {
  const variantOf = pick(base?.variantOf, local.variantOf, remote.variantOf);

  return {
    id: local.id,
    name: pick(base?.name, local.name, remote.name),
    sessions: pick(base?.sessions, local.sessions, remote.sessions),
    pinned: mergeList(
      base?.pinned ?? [],
      local.pinned,
      remote.pinned,
      pinnedKey,
      mergePinned,
    ),
    prefs: pick(base?.prefs, local.prefs, remote.prefs),
    ...(variantOf ? { variantOf } : {}),
  };
}

function mergePinned(
  base: PinnedCourse | undefined,
  local: PinnedCourse,
  remote: PinnedCourse,
): PinnedCourse {
  return {
    ...local,
    chosen: mergeRecord(base?.chosen ?? {}, local.chosen, remote.chosen),
  };
}

/** The side that changed. If both did, the edit made here. */
function pick<T>(base: T | undefined, local: T, remote: T): T {
  return same(local, base) ? remote : local;
}

function mergeList<T>(
  base: readonly T[],
  local: T[],
  remote: T[],
  keyOf: (item: T) => string,
  mergeItem: (base: T | undefined, local: T, remote: T) => T,
): T[] {
  // Keeps the order when only one side changed.
  if (same(local, base)) {
    return remote;
  }
  if (same(remote, base)) {
    return local;
  }

  const byKey = (items: readonly T[]) => new Map(items.map((item) => [keyOf(item), item]));

  return [...mergeMaps(byKey(base), byKey(local), byKey(remote), mergeItem).values()];
}

function mergeRecord<T>(
  base: Record<string, T>,
  local: Record<string, T>,
  remote: Record<string, T>,
  mergeItem: (base: T | undefined, local: T, remote: T) => T = pick,
): Record<string, T> {
  const toMap = (record: Record<string, T>) => new Map(Object.entries(record));

  return Object.fromEntries(
    mergeMaps(toMap(base), toMap(local), toMap(remote), mergeItem),
  );
}

function mergeSet(
  base: readonly string[],
  local: string[],
  remote: string[],
): string[] {
  return mergeList(base, local, remote, (item) => item, pick);
}

function mergeMaps<T>(
  base: ReadonlyMap<string, T>,
  local: ReadonlyMap<string, T>,
  remote: ReadonlyMap<string, T>,
  mergeItem: (base: T | undefined, local: T, remote: T) => T,
): Map<string, T> {
  const merged = new Map<string, T>();

  for (const key of new Set([...remote.keys(), ...local.keys()])) {
    const was = base.get(key);

    if (local.has(key) && remote.has(key)) {
      merged.set(key, mergeItem(was, local.get(key)!, remote.get(key)!));
      continue;
    }

    const survivor = (local.has(key) ? local : remote).get(key)!;

    // Gone from one side: it was deleted there, unless it's new or since edited.
    if (!base.has(key) || !same(survivor, was)) {
      merged.set(key, survivor);
    }
  }

  return merged;
}

function withoutEmpty(record: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(record).filter(([, items]) => items.length > 0));
}

/**
 * Adds what a browser already had to an account, the first time it signs in.
 * Nothing real is dropped from either side. Where they disagree about the same
 * course, the account wins.
 */
export function addToAccount(
  local: Library,
  remote: Library,
): { library: Library; planIds: Map<string, string> } {
  const { plans, planIds } = combinePlans(local.plans, remote.plans);
  const remotePrograms = new Set(remote.programs.map(programKey));
  const programIds = new Set([
    ...Object.keys(remote.overrides),
    ...Object.keys(local.overrides),
  ]);

  return {
    library: {
      version: LIBRARY_VERSION,
      plans,
      completed: {
        ...local.completed,
        ...Object.fromEntries(
          Object.entries(remote.completed).map(([code, grade]) => [
            code,
            grade ?? local.completed[code] ?? null,
          ]),
        ),
      },
      programs: [
        ...remote.programs,
        ...local.programs.filter((id) => !remotePrograms.has(programKey(id))),
      ],
      overrides: Object.fromEntries(
        [...programIds].map((id) => [
          id,
          union(remote.overrides[id] ?? [], local.overrides[id] ?? []),
        ]),
      ),
      breadth: { ...local.breadth, ...remote.breadth },
    },
    planIds,
  };
}

function combinePlans(local: Plan[], remote: Plan[]) {
  const planIds = new Map<string, string>();
  const incoming = local.filter((plan) => !isUntouched(plan, local));

  if (incoming.length === 0 && remote.length > 0) {
    return { plans: remote, planIds };
  }

  const kept = remote.filter((plan) => !isUntouched(plan, remote));
  const keptById = new Map(kept.map((plan) => [plan.id, plan]));
  const added = incoming.filter((plan) => !same(plan, keptById.get(plan.id)));

  // Every browser's first plan has the same id, so a match doesn't mean it's
  // the same plan.
  for (const { id } of added) {
    if (keptById.has(id)) {
      planIds.set(id, createId());
    }
  }

  const names = new Set(groupPlans(kept).map(({ main }) => main.name));
  const renamed = added.map((plan): Plan => {
    const variantOf = plan.variantOf && (planIds.get(plan.variantOf) ?? plan.variantOf);
    const name = variantOf ? plan.name : freeName(names, plan.name);

    if (!variantOf) {
      names.add(name);
    }

    return {
      ...plan,
      id: planIds.get(plan.id) ?? plan.id,
      name,
      ...(variantOf ? { variantOf } : {}),
    };
  });

  return { plans: [...kept, ...renamed], planIds };
}

function freeName(taken: ReadonlySet<string>, name: string): string {
  let free = name;

  for (let index = 2; taken.has(free); index += 1) {
    free = `${name} (${index})`;
  }

  return free;
}

/** The empty plan everyone starts with, or one like it that was never used. */
function isUntouched(plan: Plan, plans: readonly Plan[]): boolean {
  return (
    /^Plan \d+$/.test(plan.name) &&
    !plan.variantOf &&
    same(plan, createPlan(plan.name, undefined, plan.id)) &&
    !plans.some((other) => other.variantOf === plan.id)
  );
}

/** What was added or edited since `base`, for moving to a different account. */
export function changesSince(base: Library, library: Library): Library {
  const changed = <T,>(now: Record<string, T>, was: Record<string, T>) =>
    Object.fromEntries(Object.entries(now).filter(([key, value]) => !same(value, was[key])));
  const basePlans = new Map(base.plans.map((plan) => [plan.id, plan]));

  return {
    version: LIBRARY_VERSION,
    plans: normalizePlans(
      library.plans.filter((plan) => !same(plan, basePlans.get(plan.id))),
    ),
    completed: changed(library.completed, base.completed),
    programs: library.programs.filter((id) => !base.programs.includes(id)),
    overrides: changed(library.overrides, base.overrides),
    breadth: changed(library.breadth, base.breadth),
  };
}

function union(left: readonly string[], right: readonly string[]): string[] {
  return [...new Set([...left, ...right])];
}
