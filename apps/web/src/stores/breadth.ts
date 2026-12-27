import { create } from "zustand";
import { persist } from "zustand/middleware";

import { isBreadthCategory, type BreadthCategory } from "@/lib/degree/breadth";

export const BREADTH_STORAGE_KEY = "better-ttb:breadth:v1";

interface BreadthStore {
  /**
   * Categories the student set for courses this year's timetable doesn't list,
   * such as ones from another campus. 0 means the course has none.
   */
  assignments: Record<string, BreadthCategory | 0>;
  /** `null` forgets the answer. */
  assign: (code: string, category: BreadthCategory | 0 | null) => void;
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
      partialize: ({ assignments }) => ({ assignments }),
      merge: (persisted, current) => {
        const stored = (persisted as { assignments?: unknown } | undefined)?.assignments;

        return {
          ...current,
          assignments: Object.fromEntries(
            Object.entries(stored && typeof stored === "object" ? stored : {}).filter(
              ([, category]) => category === 0 || isBreadthCategory(category),
            ),
          ),
        };
      },
    },
  ),
);
