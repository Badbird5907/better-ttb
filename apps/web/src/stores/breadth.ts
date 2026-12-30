import { workspaceStorage } from "@/lib/demo/mode";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  isBreadthAnswer,
  type BreadthAnswer,
  type BreadthAssignments,
} from "@/lib/degree/breadth";

export const BREADTH_STORAGE_KEY = "better-ttb:breadth:v1";

interface BreadthStore {
  /**
   * Categories the student set for courses this year's timetable doesn't list or
   * can't settle, such as ones from another campus. 0 means the course has none.
   * UTM and UTSC answers are kept here too, under `campusAssignmentKey`.
   */
  assignments: BreadthAssignments;
  /** `null` forgets the answer. */
  assign: (code: string, category: BreadthAnswer | null) => void;
}

export const useBreadthStore = create<BreadthStore>()(
  persist(
    (set) => ({
      assignments: {},
      assign: (code, category) =>
        set((state) => {
          const { [code]: _previous, ...rest } = state.assignments;

          return { assignments: category === null ? rest : { ...rest, [code]: category } };
        }),
    }),
    {
      name: BREADTH_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(workspaceStorage),
      partialize: ({ assignments }) => ({ assignments }),
      merge: (persisted, current) => {
        const stored = (persisted as { assignments?: unknown } | undefined)?.assignments;

        return { ...current, assignments: normalizeAssignments(stored) };
      },
    },
  ),
);

export function normalizeAssignments(value: unknown): BreadthAssignments {
  return Object.fromEntries(
    Object.entries(value && typeof value === "object" ? value : {}).filter(
      ([, answer]) => isBreadthAnswer(answer),
    ),
  );
}
