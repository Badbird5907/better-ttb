import { pinnedKey } from "@/lib/timetable";
import type { Plan, PlanPrefs } from "@/stores/plan";

/** What the elective finder remembers about one plan. Offerings are "CSC108H1:F". */
export interface ElectivePrefs {
  /** The student said they aren't doing a minor or certificate. */
  noMinor: boolean;
  /** Offerings added from the finder. */
  added: string[];
  /** Added from the finder, then removed. These are never suggested again by themselves. */
  removed: string[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

export function electivePrefs({ prefs }: Pick<Plan, "prefs">): ElectivePrefs {
  const value = prefs.electives as Partial<ElectivePrefs> | null | undefined;
  return { noMinor: value?.noMinor === true, added: strings(value?.added), removed: strings(value?.removed) };
}

/** For `updatePlanPrefs`. Leaves the plan's other preferences alone. */
function change(update: (current: ElectivePrefs) => Partial<ElectivePrefs>) {
  return (prefs: PlanPrefs): PlanPrefs => {
    const current = electivePrefs({ prefs });
    return { ...prefs, electives: { ...current, ...update(current) } };
  };
}

export function setNoMinor(noMinor: boolean) {
  return change(() => ({ noMinor }));
}

export function rememberAdded(keys: readonly string[]) {
  return change(({ added, removed }) => ({
    added: [...new Set([...added, ...keys])],
    removed: removed.filter((key) => !keys.includes(key)),
  }));
}

/**
 * For an unpinned offering. From then on it is the student's own choice:
 * pinning it again doesn't make it the finder's. Other pins are unaffected.
 */
export function noteRemoved(key: string) {
  return (prefs: PlanPrefs): PlanPrefs =>
    electivePrefs({ prefs }).added.includes(key)
      ? change(({ added, removed }) => ({
          added: added.filter((other) => other !== key),
          removed: [...new Set([...removed, key])],
        }))(prefs)
      : prefs;
}

export function allowAgain(key: string) {
  return change(({ added, removed }) => ({
    added: added.filter((other) => other !== key),
    removed: removed.filter((other) => other !== key),
  }));
}

/** The finder's offerings that are in the plan, and the ones that were taken out. */
export function finderElectives(plan: Pick<Plan, "prefs" | "pinned">): { added: string[]; removed: string[] } {
  const { added, removed } = electivePrefs(plan);
  const pinned = new Set(plan.pinned.map(pinnedKey));
  return {
    added: added.filter((key) => pinned.has(key)),
    // Undoing an addition takes it out without unpinning it.
    removed: [...new Set([...removed, ...added])].filter((key) => !pinned.has(key)),
  };
}
