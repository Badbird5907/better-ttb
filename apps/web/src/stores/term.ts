import { workspaceStorage } from "@/lib/demo/mode";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { defaultTermForDate, isTerm } from "@/lib/term";
import type { Term } from "@/lib/timetable";
import { useEligibilityStore } from "./eligibility";

export const TERM_STORAGE_KEY = "better-ttb:term:v1";

export const FACULTY_LABELS = {
  ARTSC: "Arts & Science",
  APSC: "Engineering",
  ERIN: "UTM",
  SCAR: "UTSC",
} as const;

export type Faculty = keyof typeof FACULTY_LABELS;

export function isFaculty(value: unknown): value is Faculty {
  return typeof value === "string" && Object.hasOwn(FACULTY_LABELS, value);
}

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

// A background tab can miss a storage event. Check the last successful
// read/write before edits, so changing the term cannot revert another tab's
// setup. If a write failed, keep the more recent in-memory choices.
let lastSeen: string | null = null;

function refreshPreferences(): void {
  try {
    if (workspaceStorage().getItem(TERM_STORAGE_KEY) !== lastSeen) {
      void useTermStore.persist.rehydrate();
    }
  } catch {
    // Storage may be blocked. The setter can still update this tab.
  }
}

/**
 * The term the whole app is looking at. Every page reads it from here, so a
 * choice made on one survives navigation and reloads.
 */
export const useTermStore = create<TermStore>()(
  persist(
    (set) => {
      const update = (patch: Partial<TermStore>) => {
        refreshPreferences();
        set(patch);
      };
      return {
        // Must match the server render; `merge` swaps in the real value once the
        // client reads storage.
        faculty: "ARTSC",
        engineeringYear: null,
        setEngineeringYear: (engineeringYear) => update({ engineeringYear }),
        setFaculty: (faculty) => {
          // Only setup and More → Faculty explicitly choose a home faculty.
          // A stored display default (including ARTSC) is not evidence.
          update({ faculty });
          useEligibilityStore.getState().setFaculty(faculty);
        },
        term: "fall",
        setTerm: (term) => update({ term }),
        searchBothTerms: false,
        setSearchBothTerms: (searchBothTerms) => update({ searchBothTerms }),
      };
    },
    {
      name: TERM_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => {
        const storage = workspaceStorage();
        return {
          getItem(name) {
            lastSeen = storage.getItem(name);
            return lastSeen;
          },
          setItem(name, value) {
            storage.setItem(name, value);
            lastSeen = value;
          },
          removeItem(name) {
            storage.removeItem(name);
            lastSeen = null;
          },
        };
      }),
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
          faculty: isFaculty(stored?.faculty) ? stored.faculty : "ARTSC",
          term: isTerm(stored?.term)
            ? stored.term
            : defaultTermForDate(new Date()),
          searchBothTerms: stored?.searchBothTerms === true,
        };
      },
    },
  ),
);
