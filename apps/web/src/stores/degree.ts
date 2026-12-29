import { compactEngineeringCheck } from "@better-ttb/shared";
import { workspaceStorage } from "@/lib/demo/mode";
import {
  isEngineeringProgram,
  programInYear,
  programKey,
  type CalendarYear,
} from "@/lib/degree/calendar";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const DEGREE_PLAN_STORAGE_KEY = "better-ttb:degree-plan:v1";
export const DEGREE_PLAN_STORAGE_VERSION = 1;

interface PersistedDegreePlanState {
  /** Program ids, in the order they were added. */
  selectedPrograms: string[];
  /**
   * Program id -> `ClauseProgress.overrideKey` values the student
   * has ticked off by hand. Arrays rather than Sets so the state serialises;
   * call sites convert to a `Set` for `evaluateProgram`.
   */
  manualOverrides: Record<string, string[]>;
  /** Program id -> clause keys the student has collapsed. */
  collapsedClauses: Record<string, string[]>;
  /** Cards other than programs that are collapsed, such as "breadth". */
  collapsedPanels: string[];
}

interface DegreePlanActions {
  addProgram: (id: string) => void;
  /** `entry` is the program's id in that year's catalogue, if it isn't the same. */
  setProgramYear: (id: string, year: CalendarYear, entry?: string) => void;
  /** Removes the program but keeps its overrides, so re-adding restores them. */
  removeProgram: (id: string) => void;
  toggleOverride: (programId: string, clauseKey: string) => void;
  clearOverrides: (programId: string) => void;
  setCollapsedClauses: (programId: string, clauseKeys: string[]) => void;
  togglePanel: (id: string) => void;
}

export type DegreePlanStore = PersistedDegreePlanState & DegreePlanActions;

const degreePlanStorage = createJSONStorage(workspaceStorage);

export const useDegreePlanStore = create<DegreePlanStore>()(
  persist(
    (set) => ({
      selectedPrograms: [],
      manualOverrides: {},
      collapsedClauses: {},
      collapsedPanels: [],
      addProgram: (id) =>
        set((state) => {
          const trimmed = id.trim();

          if (trimmed.length === 0 || state.selectedPrograms.some((key) => programKey(key) === programKey(trimmed))) {
            return {};
          }

          return { selectedPrograms: [...state.selectedPrograms, trimmed] };
        }),
      // Swap in place. A delayed download must not resurrect a removed program
      // or copy one edition's positional clause keys into a different edition.
      setProgramYear: (id, year, entry = id) =>
        set((state) => ({
          selectedPrograms: dedupeStrings(
            state.selectedPrograms.map((key) => (key === id ? programInYear(entry, year) : key)),
            programKey,
          ),
        })),
      removeProgram: (id) =>
        set((state) => {
          if (!state.selectedPrograms.includes(id)) {
            return {};
          }

          return {
            selectedPrograms: state.selectedPrograms.filter(
              (current) => current !== id,
            ),
          };
        }),
      toggleOverride: (programId, clauseKey) =>
        set((state) => {
          const current = state.manualOverrides[programId] ?? [];
          const next = current.includes(clauseKey)
            ? current.filter((key) => key !== clauseKey)
            : [...current, clauseKey];

          if (next.length === 0) {
            const manualOverrides = { ...state.manualOverrides };
            delete manualOverrides[programId];

            return { manualOverrides };
          }

          return {
            manualOverrides: { ...state.manualOverrides, [programId]: next },
          };
        }),
      clearOverrides: (programId) =>
        set((state) => {
          if (state.manualOverrides[programId] === undefined) {
            return {};
          }

          const manualOverrides = { ...state.manualOverrides };
          delete manualOverrides[programId];

          return { manualOverrides };
        }),
      setCollapsedClauses: (programId, clauseKeys) =>
        set((state) => ({
          collapsedClauses: { ...state.collapsedClauses, [programId]: clauseKeys },
        })),
      togglePanel: (id) =>
        set((state) => ({
          collapsedPanels: state.collapsedPanels.includes(id)
            ? state.collapsedPanels.filter((current) => current !== id)
            : [...state.collapsedPanels, id],
        })),
    }),
    {
      name: DEGREE_PLAN_STORAGE_KEY,
      version: DEGREE_PLAN_STORAGE_VERSION,
      storage: degreePlanStorage,
      partialize: (state) => ({
        selectedPrograms: state.selectedPrograms,
        manualOverrides: state.manualOverrides,
        collapsedClauses: state.collapsedClauses,
        collapsedPanels: state.collapsedPanels,
      }),
      migrate: (persisted) => migrateDegreePlanState(persisted),
      // `migrate` only runs on a version mismatch, so a same-version payload
      // that was corrupted by hand (e.g. `selectedPrograms: null`) would be
      // shallow-merged in untouched. Re-validate on every rehydrate.
      merge: (persisted, current) => ({
        ...current,
        ...migrateDegreePlanState(persisted),
      }),
    },
  ),
);

export function migrateDegreePlanState(
  persisted: unknown,
): PersistedDegreePlanState {
  if (!isRecord(persisted)) {
    return {
      selectedPrograms: [],
      manualOverrides: {},
      collapsedClauses: {},
      collapsedPanels: [],
    };
  }

  const selectedPrograms = Array.isArray(persisted.selectedPrograms)
    ? dedupeStrings(persisted.selectedPrograms, programKey)
    : [];

  return {
    selectedPrograms,
    manualOverrides: clauseKeysByProgram(persisted.manualOverrides, "manual"),
    collapsedClauses: clauseKeysByProgram(persisted.collapsedClauses, "collapsed"),
    collapsedPanels: Array.isArray(persisted.collapsedPanels)
      ? dedupeStrings(persisted.collapsedPanels)
      : [],
  };
}

function clauseKeysByProgram(
  value: unknown,
  kind: "manual" | "collapsed",
): Record<string, string[]> {
  const result: Record<string, string[]> = {};

  if (isRecord(value)) {
    Object.entries(value).forEach(([programId, keys]) => {
      if (!Array.isArray(keys)) {
        return;
      }

      // Both account sync and local rehydration pass through here. Old
      // Engineering row numbers cannot be mapped to a requirement safely.
      let clauseKeys = dedupeStrings(keys);
      if (kind === "manual" && isEngineeringProgram(programId)) {
        clauseKeys = dedupeStrings(
          clauseKeys.filter((key) => !/^\d+\.\d+$/.test(key)).map(compactEngineeringCheck),
        );
      }

      if (clauseKeys.length > 0) {
        result[programId] = clauseKeys;
      }
    });
  }

  return result;
}

function dedupeStrings(values: readonly unknown[], key = (value: string) => value): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    if (typeof value !== "string" || value.length === 0 || seen.has(key(value))) {
      return;
    }

    seen.add(key(value));
    result.push(value);
  });

  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Stable empty array so `manualOverrides[id] ?? EMPTY` keeps a stable identity. */
export const NO_OVERRIDES: readonly string[] = [];
