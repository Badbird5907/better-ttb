import { beforeEach, describe, expect, it } from "vitest";

import {
  describeVariation,
  diffPlans,
  findUngroupedCopies,
  groupPlans,
  summarizeChanges,
} from "./plan-variations";
import {
  chooseSection,
  createPlan,
  mergePlanStoreState,
  migratePlanStoreState,
  pinCourse,
  unpinCourse,
  usePlanStore,
  type Plan,
} from "@/stores/plan";

const berni = chooseSection(
  chooseSection(createPlan("Berni", undefined, "berni"), "CSC207H1", "F", "LEC", "LEC0101"),
  "MAT223H1",
  "S",
  "LEC",
  "LEC0101",
);

function variation(id: string, plan: Plan, name = id): Plan {
  return { ...plan, id, name, variantOf: "berni" };
}

describe("diffPlans", () => {
  it("lists added, dropped, moved and changed courses", () => {
    let plan = chooseSection(berni, "CSC207H1", "F", "LEC", "LEC0201");
    plan = unpinCourse(plan, "MAT223H1", "S");
    plan = pinCourse(pinCourse(plan, "MAT223H1", "F"), "EAS200Y1", "Y");

    const changes = diffPlans(berni, plan);

    expect(changes).toEqual([
      {
        kind: "changed",
        courseCode: "CSC207H1",
        sectionCode: "F",
        sections: [{ teachMethod: "LEC", from: "LEC0101", to: "LEC0201" }],
      },
      { kind: "moved", courseCode: "MAT223H1", from: "S", to: "F" },
      { kind: "added", courseCode: "EAS200Y1", sectionCode: "Y" },
    ]);
    expect(summarizeChanges(changes)).toBe(
      "Adds EAS200Y1, moves MAT223H1, changes CSC207H1",
    );
    expect(diffPlans(plan, unpinCourse(plan, "EAS200Y1", "Y"))).toEqual([
      { kind: "dropped", courseCode: "EAS200Y1", sectionCode: "Y" },
    ]);
  });

  it("treats a section set to Auto the same as one never picked", () => {
    const never = pinCourse(createPlan("A"), "CSC207H1", "F");
    const auto: Plan = {
      ...never,
      pinned: [{ courseCode: "CSC207H1", sectionCode: "F", chosen: { LEC: null } }],
    };

    expect(diffPlans(never, auto)).toEqual([]);
    expect(describeVariation(never, auto)).toBe("Same courses as A");
  });
});

describe("findUngroupedCopies", () => {
  it("matches old copies to the closest plan with that name", () => {
    const other = { ...createPlan("Berni"), id: "other" };
    const copy = { ...berni, id: "copy", name: "Berni Copy Copy" };
    const orphan = { ...berni, id: "orphan", name: "Gone Copy" };

    expect(findUngroupedCopies([other, berni, copy, orphan])).toEqual([
      { planId: "copy", mainId: "berni" },
    ]);
  });
});

describe("variations in the plan store", () => {
  const store = usePlanStore.getState;
  const names = () =>
    groupPlans(store().plans).map(({ main, variations }) => [
      main.name,
      ...variations.map((plan) => plan.name),
    ]);

  beforeEach(() => {
    usePlanStore.setState({ plans: [berni], activePlanId: "berni", history: {} });
  });

  it("branches from a plan, and from a variation as a sibling", () => {
    const first = store().createVariation("berni")!;
    expect(store().activePlanId).toBe(first.id);

    const second = store().createVariation(first.id, {
      selections: [
        { courseCode: "CSC207H1", sectionCode: "F", teachMethod: "LEC", sectionName: "LEC0301" },
      ],
      open: false,
    })!;

    expect(second.variantOf).toBe("berni");
    expect(store().activePlanId).toBe(first.id);
    expect(describeVariation(berni, second)).toBe("Changes CSC207H1");
    expect(names()).toEqual([["Berni", "Variation 1", "Variation 2"]]);
    expect(store().plans[0]).toBe(berni);
  });

  it("replaces the main plan with a variation, undoably", () => {
    const { id } = store().createVariation("berni")!;
    store().pin("EAS200Y1", "Y");
    store().promoteVariation(id);

    expect(names()).toEqual([["Berni"]]);
    expect(store().activePlanId).toBe("berni");
    expect(store().plans[0]!.pinned.map((pinned) => pinned.courseCode)).toContain("EAS200Y1");
    expect(store().undo()).toBe(true);
    expect(store().plans[0]!.pinned).toEqual(berni.pinned);
  });

  it("keeps the variations when their main plan is deleted", () => {
    const plans = [berni, variation("a", berni), variation("b", berni)];
    usePlanStore.setState({ plans, activePlanId: "berni" });
    store().deletePlan("berni");

    expect(names()).toEqual([["a", "b"]]);
    expect(store().activePlanId).toBe("a");

    store().restorePlans({ plans, activePlanId: "berni", history: {} });
    expect(names()).toEqual([["Berni", "a", "b"]]);
  });

  it("deletes several plans at once, whatever order they are given in", () => {
    const good = { ...createPlan("Good"), id: "good" };
    const plans = [berni, variation("a", berni), variation("b", berni), good];
    const history = {
      berni: { past: [berni.pinned], future: [] },
      good: { past: [good.pinned], future: [] },
    };

    for (const ids of [["berni", "a"], ["a", "berni"]]) {
      usePlanStore.setState({ plans, activePlanId: "a", history });
      store().deletePlans(ids);

      expect(names()).toEqual([["b"], ["Good"]]);
      expect(store().activePlanId).toBe("b");
      expect(Object.keys(store().history)).toEqual(["good"]);
    }

    store().deletePlans(["b", "good"]);
    expect(store().plans).toHaveLength(1);
    expect(store().activePlanId).toBe(store().plans[0]!.id);
  });

  it("keeps the open plan open when another plan's variation is promoted", () => {
    const good = { ...createPlan("Good"), id: "good" };
    usePlanStore.setState({
      plans: [berni, variation("a", berni), good],
      activePlanId: "good",
    });
    store().promoteVariation("a");

    expect(store().activePlanId).toBe("good");
  });

  it("never repeats a name within a group", () => {
    const one = variation("x", berni, "Variation 1");
    const good = { ...createPlan("Good"), id: "good" };
    const other = { ...one, id: "y", variantOf: "good" };
    usePlanStore.setState({ plans: [berni, one, good, other], activePlanId: "berni" });

    store().movePlan("good", "berni");
    expect(names()).toEqual([["Berni", "Variation 1", "Good", "Variation 3"]]);

    usePlanStore.setState({ plans: [berni, one], activePlanId: "berni" });
    store().deletePlan("berni");
    store().createVariation("x");
    expect(names()).toEqual([["Variation 1", "Variation 2"]]);
  });

  it("repairs a broken link in stored data of the current version", () => {
    const merged = mergePlanStoreState(
      { plans: [{ ...berni, variantOf: "gone" }], activePlanId: "missing" },
      store(),
    );

    expect(merged.plans[0]!.variantOf).toBeUndefined();
    expect(merged.activePlanId).toBe("berni");
    expect(mergePlanStoreState(undefined, store())).toBe(store());
  });

  it("goes back to the main plan when the open variation is deleted", () => {
    usePlanStore.setState({
      plans: [createPlan("First"), berni, variation("a", berni)],
      activePlanId: "a",
    });
    store().deletePlan("a");

    expect(store().activePlanId).toBe("berni");
  });

  it("moves a plan and its variations under another, and back out", () => {
    const good = { ...createPlan("Good"), id: "good" };
    usePlanStore.setState({ plans: [good, berni, variation("a", berni)] });

    store().movePlan("berni", "good");
    expect(names()).toEqual([["Good", "Berni", "a"]]);

    // A variation can't have variations of its own.
    store().movePlan("good", "a");
    expect(names()).toEqual([["Good", "Berni", "a"]]);

    store().movePlan("a", null);
    expect(names()).toEqual([["Good", "Berni"], ["a"]]);
  });

  it("gives copies and imports their own name and no main plan", () => {
    const branch = variation("a", berni, "EAS");
    usePlanStore.setState({ plans: [berni, branch] });
    store().duplicatePlan("a");
    store().importPlan({ ...branch, name: "Berni" });

    expect(names()).toEqual([["Berni", "EAS"], ["EAS copy"], ["Berni 2"]]);
  });

  it("restores saved variations and drops links to missing plans", () => {
    const { plans } = migratePlanStoreState(
      { plans: [berni, variation("a", berni), { ...berni, id: "b", variantOf: "gone" }] },
      2,
    );

    expect(plans.map((plan) => plan.variantOf)).toEqual([undefined, "berni", undefined]);
  });
});
