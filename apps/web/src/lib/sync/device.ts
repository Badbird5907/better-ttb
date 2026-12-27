import {
  EMPTY_LIBRARY,
  LIBRARY_VERSION,
  normalizeLibrary,
  same,
  type Library,
} from "@/lib/sync/library";
import { useBreadthStore } from "@/stores/breadth";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { useDegreePlanStore } from "@/stores/degree";
import {
  PLAN_STORAGE_KEY,
  applyExternalPlanState,
  createInitialPlanState,
  usePlanStore,
} from "@/stores/plan";

/** Which account this browser's copy belongs to, and what it last synced. */
export interface SyncRecord {
  userId: string;
  rev: number;
  /** The last version this browser and the account agreed on. */
  base: Library;
}

const SYNC_STORAGE_KEY = "better-ttb:sync:v1";

/** Synced stores besides plans, which have their own cross-tab handling. */
const OTHER_STORES = [useCompletedCoursesStore, useDegreePlanStore, useBreadthStore];

export function readDeviceLibrary(): Library {
  refreshFromOtherTabs();

  const { selectedPrograms, manualOverrides } = useDegreePlanStore.getState();

  // Normalized like everything read back from the account, so the two compare
  // equal when nothing has changed.
  return normalizeLibrary({
    version: LIBRARY_VERSION,
    plans: usePlanStore.getState().plans,
    completed: useCompletedCoursesStore.getState().courses,
    programs: selectedPrograms,
    overrides: manualOverrides,
    breadth: useBreadthStore.getState().assignments,
  });
}

/** Whether this browser has anything its account doesn't. */
export function hasUnsyncedChanges(): boolean {
  const record = readSyncRecord();

  return !record || !same(readDeviceLibrary(), record.base);
}

/** Replaces this browser's copy, touching only the stores that differ. */
export function writeDeviceLibrary(
  next: Library,
  planIds: ReadonlyMap<string, string> = new Map(),
): void {
  const current = readDeviceLibrary();

  if (!same(current.plans, next.plans)) {
    const { activePlanId, history } = usePlanStore.getState();
    const plans = next.plans.length > 0 ? next.plans : createInitialPlanState().plans;
    const openId = planIds.get(activePlanId) ?? activePlanId;
    const before = new Map(current.plans.map((plan) => [plan.id, plan]));

    usePlanStore.setState({
      plans,
      activePlanId: plans.some((plan) => plan.id === openId) ? openId : plans[0]!.id,
      // Undoing past another device's edit would throw that edit away.
      history: Object.fromEntries(
        plans.flatMap(({ id, pinned }) =>
          history[id] && same(pinned, before.get(id)?.pinned) ? [[id, history[id]]] : [],
        ),
      ),
    });
  }
  if (!same(current.completed, next.completed)) {
    useCompletedCoursesStore.setState({ courses: next.completed });
  }
  if (
    !same(current.programs, next.programs) ||
    !same(current.overrides, next.overrides)
  ) {
    useDegreePlanStore.setState({
      selectedPrograms: next.programs,
      manualOverrides: next.overrides,
    });
  }
  if (!same(current.breadth, next.breadth)) {
    useBreadthStore.setState({ assignments: next.breadth });
  }
}

/** Leaves the browser as if it had never been used, for signing out. */
export function clearDevice(): void {
  window.localStorage.removeItem(SYNC_STORAGE_KEY);
  writeDeviceLibrary(EMPTY_LIBRARY);
}

export function readSyncRecord(): SyncRecord | null {
  try {
    const { userId, rev, base } = JSON.parse(
      window.localStorage.getItem(SYNC_STORAGE_KEY) ?? "null",
    ) as SyncRecord;

    return { userId, rev, base: normalizeLibrary(base) };
  } catch {
    return null;
  }
}

export function writeSyncRecord(record: SyncRecord): void {
  window.localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(record));
}

/** The account was deleted: its copy here goes back to being just this browser's. */
export function forgetSyncRecord(): void {
  window.localStorage.removeItem(SYNC_STORAGE_KEY);
}

/** Calls back after any change to synced data in this tab. */
export function onDeviceChange(callback: () => void): () => void {
  const unsubscribers = [
    usePlanStore.subscribe((state, before) => {
      if (state.plans !== before.plans) {
        callback();
      }
    }),
    ...OTHER_STORES.map((store) => store.subscribe(callback)),
  ];

  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

/** Keeps completed courses and degree choices the same in every open tab. */
export function followOtherTabs(): () => void {
  const onStorage = (event: StorageEvent) => {
    OTHER_STORES.forEach((store) => {
      if (event.key === store.persist.getOptions().name) {
        rehydrateIfChanged(store);
      }
    });
  };

  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/**
 * Tabs share one copy in localStorage, but each keeps its own in memory. Sync
 * has to start from the shared one, or a tab that missed an edit would look
 * like it had undone it.
 */
function refreshFromOtherTabs(): void {
  applyExternalPlanState(window.localStorage.getItem(PLAN_STORAGE_KEY));
  OTHER_STORES.forEach(rehydrateIfChanged);
}

function rehydrateIfChanged(store: (typeof OTHER_STORES)[number]): void {
  const { name, partialize } = store.persist.getOptions();
  const raw = name && window.localStorage.getItem(name);

  if (!raw) {
    return;
  }

  try {
    const stored = (JSON.parse(raw) as { state?: unknown }).state;
    const current = (partialize as ((state: unknown) => unknown) | undefined)?.(
      store.getState(),
    );

    if (!same(stored, current)) {
      void store.persist.rehydrate();
    }
  } catch {
    // Unreadable: keep what this tab has.
  }
}
