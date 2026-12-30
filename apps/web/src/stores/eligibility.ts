import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { workspaceStorage } from "@/lib/demo/mode";
import { useAccountStore } from "./account";
import { isValidCourseCode, useCompletedCoursesStore } from "./completed-courses";
import type { Faculty } from "./term";

export const ELIGIBILITY_STORAGE_KEY = "better-ttb:eligibility:v1";

type HomeFaculty = Faculty | "ERIN" | "SCAR";

interface Answers {
  faculty: HomeFaculty | undefined;
  cumulativeGpa?: number | undefined;
  historyComplete: boolean;
  permissions: string[];
}

const empty: Answers = { faculty: undefined, historyComplete: false, permissions: [] };

interface EligibilityStore {
  owner: string | null;
  answers: Answers;
  setFaculty: (faculty: HomeFaculty | undefined) => void;
  setCumulativeGpa: (gpa: number | undefined) => void;
  setHistoryComplete: (complete: boolean) => void;
  setPermission: (courseCode: string, granted: boolean) => void;
}

function reportedGpa(value: unknown): number | undefined {
  return typeof value === "number" && value >= 0 && value <= 4 ? value : undefined;
}

export function homeFaculty(value: unknown): HomeFaculty | undefined {
  if (value === "ARTSC" || value === "APSC" || value === "ERIN" || value === "SCAR") {
    return value;
  }
}

export const useEligibilityStore = create<EligibilityStore>()(
  persist(
    (set) => {
      function update(change: (answers: Answers) => Answers) {
        const owner = useAccountStore.getState().user?.id ?? null;
        set((state) => ({
          owner,
          answers: change(state.owner === owner ? state.answers : empty),
        }));
      }

      return {
        owner: null,
        answers: empty,
        setFaculty: (faculty) => update((answers) => ({ ...answers, faculty })),
        setCumulativeGpa: (gpa) => update((answers) => ({ ...answers, cumulativeGpa: reportedGpa(gpa) })),
        setHistoryComplete: (historyComplete) => update((answers) => ({ ...answers, historyComplete })),
        setPermission: (courseCode, granted) => {
          const code = courseCode.trim().toUpperCase();
          if (!isValidCourseCode(code)) return;
          update((answers) => {
            const permissions = answers.permissions.filter((item) => item !== code);
            if (granted) permissions.push(code);
            return { ...answers, permissions };
          });
        },
      };
    },
    {
      name: ELIGIBILITY_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(workspaceStorage),
      partialize: ({ owner, answers }) => ({ owner, answers }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<EligibilityStore> | undefined;
        if (saved?.owner !== null && typeof saved?.owner !== "string") {
          return { ...current, owner: null, answers: empty };
        }
        const answers = saved.answers;
        return {
          ...current,
          owner: saved.owner,
          answers: {
            faculty: homeFaculty(answers?.faculty),
            cumulativeGpa: reportedGpa(answers?.cumulativeGpa),
            historyComplete: answers?.historyComplete === true,
            permissions: Array.isArray(answers?.permissions)
              ? answers.permissions.filter((code) => typeof code === "string" && isValidCourseCode(code))
              : [],
          },
        };
      },
    },
  ),
);

// A session check may still be in flight when course checks first render.
// Never show a previous account's answers, even before the check finishes.
export function useEligibilityAnswers(): Answers {
  const owner = useAccountStore((state) => state.user?.id ?? null);
  return useEligibilityStore((state) => state.owner === owner ? state.answers : empty);
}

if (typeof window !== "undefined") {
  // Clearing a transcript should leave the new, empty list unconfirmed.
  // Students with no previous courses can still confirm it themselves.
  useCompletedCoursesStore.subscribe(({ courses }, previous) => {
    const settings = useEligibilityStore.getState();
    const owner = useAccountStore.getState().user?.id ?? null;
    if (settings.owner !== owner) return;
    if (!settings.answers.historyComplete && settings.answers.cumulativeGpa === undefined) return;
    if (Object.keys(courses).length || !Object.keys(previous.courses).length) return;
    try {
      useEligibilityStore.setState({
        answers: { ...settings.answers, historyComplete: false, cumulativeGpa: undefined },
      });
    } catch {
      // Storage may be full. Let the completed-courses store finish its write.
    }
  });

  // Signing out clears the browser's library. Discard the answers too, including
  // any guest answers left over from before sign-in.
  useAccountStore.subscribe((state, previous) => {
    if (state.sessionStatus !== "signed-out" || previous.sessionStatus === "signed-out") return;
    try {
      useEligibilityStore.setState({ owner: null, answers: empty });
      useEligibilityStore.persist.clearStorage();
    } catch {
      // Zustand resets memory first. Blocked storage must not prevent sign-out.
    }
  });
}
