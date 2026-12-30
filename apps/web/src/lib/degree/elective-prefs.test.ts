import { expect, it } from "vitest";

import { createPlan, unpinCourse, type Plan } from "@/stores/plan";
import { allowAgain, electivePrefs, finderElectives, noteRemoved, rememberAdded, setNoMinor } from "./elective-prefs";

const pin = (courseCode: string, sectionCode: "F" | "S") => ({ courseCode, sectionCode, chosen: {} });
const update = (plan: Plan, change: (prefs: Plan["prefs"]) => Plan["prefs"]): Plan => ({ ...plan, prefs: change(plan.prefs) });

it("tracks removal per offering, and treats a later pin as the student's own", () => {
  const start = { ...createPlan("Plan"), pinned: [pin("HIS100H1", "F"), pin("HIS100H1", "S")] };
  const added = update(start, rememberAdded(["HIS100H1:F", "HIS100H1:S"]));
  const removed = unpinCourse(added, "HIS100H1", "F");
  expect(finderElectives(removed)).toEqual({ added: ["HIS100H1:S"], removed: ["HIS100H1:F"] });
  const again = { ...removed, pinned: [...removed.pinned, pin("HIS100H1", "F")] };
  expect(finderElectives(again)).toEqual({ added: ["HIS100H1:S"], removed: [] });
  expect(finderElectives(unpinCourse(again, "HIS100H1", "F")).removed).toEqual(["HIS100H1:F"]);
});

it("counts an undone addition as removed until it's allowed again", () => {
  const plan = update(createPlan("Plan"), rememberAdded(["HIS100H1:F"]));
  expect(finderElectives(plan).removed).toEqual(["HIS100H1:F"]);
  expect(finderElectives(update(plan, allowAgain("HIS100H1:F"))).removed).toEqual([]);
});

it("keeps other preferences and survives damaged storage", () => {
  const plan = createPlan("Plan");
  expect(noteRemoved("CSC108H1:F")(plan.prefs)).toBe(plan.prefs);
  expect(update(plan, setNoMinor(true)).prefs.generator).toBe(plan.prefs.generator);
  expect(electivePrefs({ prefs: { electives: { added: "x", removed: [1, "A:F"] } } })).toEqual({ noMinor: false, added: [], removed: ["A:F"] });
});
