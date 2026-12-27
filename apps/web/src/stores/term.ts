import { workspaceStorage } from "@/lib/demo/mode";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { defaultTermForDate, isTerm } from "@/lib/term";
import type { Term } from "@/lib/timetable";

export const TERM_STORAGE_KEY = "better-ttb:term:v1";

interface TermStore {
  term: Term;
  setTerm: (term: Term) => void;
  /** Whether course search lists both terms instead of only `term`. */
  searchBothTerms: boolean;
  setSearchBothTerms: (searchBothTerms: boolean) => void;
}

/**
 * The term the whole app is looking at. Every page reads it from here, so a
 * choice made on one survives navigation and reloads.
 */
export const useTermStore = create<TermStore>()(
  persist(
    (set) => ({
      // Must match the server render; `merge` swaps in the real value once the
      // client reads storage.
      term: "fall",
      setTerm: (term) => set({ term }),
      searchBothTerms: false,
      setSearchBothTerms: (searchBothTerms) => set({ searchBothTerms }),
    }),
    {
      name: TERM_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(workspaceStorage),
      partialize: ({ term, searchBothTerms }) => ({ term, searchBothTerms }),
      // Runs even when nothing is stored, which is how a first visit gets the
      // term that fits the calendar.
      merge: (persisted, current) => {
        const stored = persisted as
          | { term?: unknown; searchBothTerms?: unknown }
          | undefined;

        return {
          ...current,
          term: isTerm(stored?.term)
            ? stored.term
            : defaultTermForDate(new Date()),
          searchBothTerms: stored?.searchBothTerms === true,
        };
      },
    },
  ),
);
