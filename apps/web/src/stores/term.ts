import { create } from "zustand";
import { persist } from "zustand/middleware";

import { defaultTermForDate, isTerm } from "@/lib/term";
import type { Term } from "@/lib/timetable";

export const TERM_STORAGE_KEY = "better-ttb:term:v1";

interface TermStore {
  term: Term;
  setTerm: (term: Term) => void;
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
    }),
    {
      name: TERM_STORAGE_KEY,
      version: 1,
      partialize: ({ term }) => ({ term }),
      // Runs even when nothing is stored, which is how a first visit gets the
      // term that fits the calendar.
      merge: (persisted, current) => {
        const stored = (persisted as { term?: unknown } | undefined)?.term;

        return {
          ...current,
          term: isTerm(stored) ? stored : defaultTermForDate(new Date()),
        };
      },
    },
  ),
);
