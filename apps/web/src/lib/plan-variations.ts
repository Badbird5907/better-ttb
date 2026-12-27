import type { SectionCode } from "@better-ttb/shared";

import { pinnedKey } from "@/lib/timetable";
import type { PinnedCourse, Plan } from "@/stores/plan";

/** A plan and the variations that branch off it. Variations never nest. */
export interface PlanGroup {
  main: Plan;
  variations: Plan[];
}

export type PlanChange =
  | { kind: "added" | "dropped"; courseCode: string; sectionCode: SectionCode }
  | { kind: "moved"; courseCode: string; from: SectionCode; to: SectionCode }
  | {
      kind: "changed";
      courseCode: string;
      sectionCode: SectionCode;
      /** Null means the section is left on Auto. */
      sections: Array<{ teachMethod: string; from: string | null; to: string | null }>;
    };

/** The plan `plan` is a variation of, or null when it stands on its own. */
export function mainPlanOf(plans: readonly Plan[], plan: Plan): Plan | null {
  if (!plan.variantOf || plan.variantOf === plan.id) {
    return null;
  }

  const main = plans.find((candidate) => candidate.id === plan.variantOf);

  return main && !main.variantOf ? main : null;
}

/** Plans in their stored order, each followed by its variations. */
export function groupPlans(plans: readonly Plan[]): PlanGroup[] {
  const groups = new Map<string, PlanGroup>();

  for (const plan of plans) {
    if (!mainPlanOf(plans, plan)) {
      groups.set(plan.id, { main: plan, variations: [] });
    }
  }

  for (const plan of plans) {
    const main = mainPlanOf(plans, plan);

    if (main) {
      groups.get(main.id)?.variations.push(plan);
    }
  }

  return [...groups.values()];
}

/** What changes going from `base` to `plan`, in `plan`'s course order. */
export function diffPlans(base: Plan, plan: Plan): PlanChange[] {
  const baseByKey = new Map(base.pinned.map((pinned) => [pinnedKey(pinned), pinned]));
  const planKeys = new Set(plan.pinned.map(pinnedKey));
  const dropped = base.pinned.filter((pinned) => !planKeys.has(pinnedKey(pinned)));
  const changes: PlanChange[] = [];

  for (const pinned of plan.pinned) {
    const { courseCode, sectionCode } = pinned;
    const before = baseByKey.get(pinnedKey(pinned));

    if (before) {
      const sections = diffSections(before, pinned);

      if (sections.length > 0) {
        changes.push({ kind: "changed", courseCode, sectionCode, sections });
      }
      continue;
    }

    // The same course in the other term reads as a move, not a drop and an add.
    const movedFrom = dropped.findIndex((entry) => entry.courseCode === courseCode);

    if (movedFrom === -1) {
      changes.push({ kind: "added", courseCode, sectionCode });
    } else {
      const [from] = dropped.splice(movedFrom, 1);
      changes.push({ kind: "moved", courseCode, from: from!.sectionCode, to: sectionCode });
    }
  }

  for (const { courseCode, sectionCode } of dropped) {
    changes.push({ kind: "dropped", courseCode, sectionCode });
  }

  return changes;
}

function diffSections(before: PinnedCourse, after: PinnedCourse) {
  const methods = new Set([...Object.keys(before.chosen), ...Object.keys(after.chosen)]);

  return [...methods]
    .map((teachMethod) => ({
      teachMethod,
      from: before.chosen[teachMethod] ?? null,
      to: after.chosen[teachMethod] ?? null,
    }))
    .filter(({ from, to }) => from !== to);
}

const SUMMARY_VERBS: ReadonlyArray<[PlanChange["kind"], string]> = [
  ["added", "adds"],
  ["dropped", "drops"],
  ["moved", "moves"],
  ["changed", "changes"],
];

/** "Adds EAS200H1, changes 3 courses". Empty when nothing changed. */
export function summarizeChanges(changes: readonly PlanChange[]): string {
  const summary = SUMMARY_VERBS.flatMap(([kind, verb]) => {
    // A course can be pinned in both terms; name it once.
    const codes = [
      ...new Set(
        changes
          .filter((change) => change.kind === kind)
          .map((change) => change.courseCode),
      ),
    ];

    if (codes.length === 0) {
      return [];
    }

    return `${verb} ${codes.length > 2 ? `${codes.length} courses` : codes.join(" and ")}`;
  }).join(", ");

  return summary.charAt(0).toUpperCase() + summary.slice(1);
}

/** One line on how a variation differs from its main plan. */
export function describeVariation(main: Plan, variation: Plan): string {
  return summarizeChanges(diffPlans(main, variation)) || `Same courses as ${main.name}`;
}

/** `base`, or `base 2`, `base 3`… when that name is taken. */
export function uniquePlanName(plans: readonly Plan[], base: string): string {
  const used = new Set(plans.map((plan) => plan.name));
  let name = base;

  for (let index = 2; used.has(name); index += 1) {
    name = `${base} ${index}`;
  }

  return name;
}

/**
 * Standalone plans named "X Copy", which is what duplicating used to produce,
 * matched to a plan called X. When several share that name, the closest wins.
 */
export function findUngroupedCopies(
  plans: readonly Plan[],
): Array<{ planId: string; mainId: string }> {
  const groups = groupPlans(plans);
  const mains = groups.map((group) => group.main);

  return groups.flatMap(({ main: copy, variations }) => {
    const originalName = copy.name.replace(/( Copy)+$/, "");

    if (originalName === copy.name || variations.length > 0) {
      return [];
    }

    const [closest] = mains
      .filter((main) => main.name === originalName)
      .sort((left, right) => diffPlans(left, copy).length - diffPlans(right, copy).length);

    return closest ? [{ planId: copy.id, mainId: closest.id }] : [];
  });
}
