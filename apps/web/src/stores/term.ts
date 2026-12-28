import { workspaceStorage } from "@/lib/demo/mode";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { defaultTermForDate, isTerm } from "@/lib/term";
import type { Term } from "@/lib/timetable";

export const TERM_STORAGE_KEY = "better-ttb:term:v1";

export const FACULTY_LABELS = {
  ARTSC: "Arts & Science",
  APSC: "Engineering",
} as const;

export type Faculty = keyof typeof FACULTY_LABELS;

interface TermStore {
  faculty: Faculty;
  engineeringYear: number | null;
  setEngineeringYear: (year: number) => void;
  setFaculty: (faculty: Faculty) => void;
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
      faculty: "ARTSC",
      engineeringYear: null,
      setEngineeringYear: (engineeringYear) => set({ engineeringYear }),
      setFaculty: (faculty) => set({ faculty }),
      term: "fall",
      setTerm: (term) => set({ term }),
      searchBothTerms: false,
      setSearchBothTerms: (searchBothTerms) => set({ searchBothTerms }),
    }),
    {
      name: TERM_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(workspaceStorage),
      partialize: ({ faculty, term, searchBothTerms, engineeringYear }) => ({ faculty, term, searchBothTerms, engineeringYear }),
      // Runs even when nothing is stored, which is how a first visit gets the
      // term that fits the calendar.
      merge: (persisted, current) => {
        const stored = persisted as
          | { faculty?: unknown; engineeringYear?: unknown; term?: unknown; searchBothTerms?: unknown }
          | undefined;

        return {
          ...current,
          engineeringYear: typeof stored?.engineeringYear === "number" && [1, 2, 3, 4].includes(stored.engineeringYear)
            ? stored.engineeringYear : null,
          faculty: stored?.faculty === "APSC" ? "APSC" : "ARTSC",
          term: isTerm(stored?.term)
            ? stored.term
            : defaultTermForDate(new Date()),
          searchBothTerms: stored?.searchBothTerms === true,
        };
      },
    },
  ),
);
