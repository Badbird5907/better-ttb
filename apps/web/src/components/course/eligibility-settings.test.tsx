// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { EligibilityContext } from "@/lib/requisites/eligibility-types";
import { eligibilityLabel, useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { useAccountStore } from "@/stores/account";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { ELIGIBILITY_STORAGE_KEY, useEligibilityStore } from "@/stores/eligibility";
import { createInitialPlanState, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import { EligibilitySettings } from "./eligibility-settings";

let root: Root;
let context: EligibilityContext;
function Check() {
  context = useEligibilityContext();
  return null;
}

async function render(courseCode = "CSC309H1", allowPermission = false) {
  await act(() => root.render(
    <>
      <Check />
      <EligibilitySettings courseCode={courseCode} allowPermission={allowPermission} />
    </>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useAccountStore.setState(useAccountStore.getInitialState());
  useTermStore.setState({ faculty: "ARTSC" });
  useCompletedCoursesStore.getState().clearAll();
  usePlanStore.setState(createInitialPlanState("original"));
  useEligibilityStore.setState(useEligibilityStore.getInitialState());
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const select = () => document.querySelector("select")!;
const checkboxes = () => document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');

async function choose(value: string) {
  await act(() => {
    select().value = value;
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("starts unsure even after using term filters and recognizes an explicit setup choice", async () => {
  useTermStore.getState().setTerm("winter");
  await useTermStore.persist.rehydrate();
  await render();
  expect(context.faculty).toBeUndefined();
  expect(context.historyComplete).toBe(false);
  expect(select().value).toBe("");
  expect(checkboxes()).toHaveLength(1);
  expect(document.body.textContent).not.toContain("permission");
  expect(checkboxes()[0]!.checked).toBe(false);

  // Setup can deliberately choose the same value as the initial display.
  await act(() => useTermStore.getState().setFaculty("ARTSC"));
  expect(context.faculty).toBe("ARTSC");
  await act(() => useTermStore.getState().setFaculty("APSC"));
  expect(context.faculty).toBe("APSC");
  expect(select().value).toBe("APSC");
  await choose("ERIN");
  expect(context.faculty).toBe("ERIN");
  await choose("SCAR");
  expect(context.faculty).toBe("SCAR");
  await choose("");
  expect(context.faculty).toBeUndefined();
  expect(useTermStore.getState().faculty).toBe("APSC");
  await act(() => checkboxes()[0]!.click());
  expect(context.historyComplete).toBe(true);
  await act(() => checkboxes()[0]!.click());
  expect(context.historyComplete).toBe(false);
});

it("uses only a reported cumulative GPA and forgets it when the transcript is cleared", async () => {
  await render();
  const field = document.querySelector<HTMLInputElement>('input[type="number"]')!;
  expect(field.value).toBe("");
  const change = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await change("3.42");
  expect(context.cumulativeGpa).toBe(3.42);
  await act(async () => { await useEligibilityStore.persist.rehydrate(); });
  expect(context.cumulativeGpa).toBe(3.42);
  await change("");
  expect(context.cumulativeGpa).toBeUndefined();
  await change("4.5");
  expect(context.cumulativeGpa).toBeUndefined();
  // Say why it isn't used, instead of clearing what was typed.
  expect(field.value).toBe("4.5");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(field.getAttribute("aria-describedby")!)?.textContent)
    .toContain("Enter a GPA from 0 to 4.0");
  await change("0");
  expect(context.cumulativeGpa).toBe(0);
  expect(field.getAttribute("aria-invalid")).toBe("false");
  await act(() => useCompletedCoursesStore.getState().setCourse("CSC148H1", 80));
  await act(() => useCompletedCoursesStore.getState().clearAll());
  expect(context.cumulativeGpa).toBeUndefined();
});

it("only offers a self-report where allowed, by course, without adding credits", async () => {
  await render("ANT348H1", true);
  expect(checkboxes()).toHaveLength(2);
  expect(checkboxes()[1]!.closest("label")?.textContent).toContain("ANT348H1");
  expect(document.body.textContent).toContain("can’t verify or grant permission");
  await act(() => checkboxes()[1]!.click());
  expect(context.permissions).toEqual(new Set(["ANT348H1"]));
  expect(document.querySelector("summary")?.textContent).toContain("Permission self-reported for ANT348H1");
  expect(context.historyComplete).toBe(false);
  await render("MIE344H1", true);
  expect(checkboxes()[1]!.checked).toBe(false);
  await act(() => checkboxes()[1]!.click());
  await render("ANT348H1", false);
  expect(checkboxes()).toHaveLength(1);
  expect(document.querySelector("summary")?.textContent).not.toContain("self-reported");
  await render("ANT348H1", true);
  expect(checkboxes()[1]!.checked).toBe(true);
  await act(() => checkboxes()[1]!.click());
  expect(context.permissions).toEqual(new Set(["MIE344H1"]));
  expect(context.completed).toEqual({});
  expect(context.planned).toEqual([]);
  expect(useCompletedCoursesStore.getState().courses).toEqual({});
});

it("tracks grades and only the active plan, keeping the context stable on unrelated updates", async () => {
  await render();
  const initial = context;
  await act(() => {
    usePlanStore.getState().renamePlan("original", "My schedule");
    useTermStore.getState().setSearchBothTerms(true);
  });
  await render();
  expect(context).toBe(initial);

  await act(() => useCompletedCoursesStore.getState().setCourse("CSC240H1", null));
  expect(context.completed).toEqual({ CSC240H1: null });
  await act(() => useCompletedCoursesStore.getState().setCourse("CSC240H1", 75));
  expect(context.completed).toEqual({ CSC240H1: 75 });
  expect(context.historyComplete).toBe(false);
  await act(() => usePlanStore.getState().pin("STA237H1", "F"));
  expect(context.planned).toMatchObject([{ courseCode: "STA237H1", sectionCode: "F" }]);
  expect(context.completed).toEqual({ CSC240H1: 75 });

  await act(() => usePlanStore.getState().newPlan());
  expect(context.planned).toEqual([]);
  await act(() => usePlanStore.getState().setActivePlan("original"));
  expect(context.planned).toHaveLength(1);
  await act(() => usePlanStore.getState().unpin("STA237H1", "F"));
  await act(() => useCompletedCoursesStore.getState().clearAll());
  expect(context.completed).toEqual({});
  expect(context.planned).toEqual([]);
});

it("clears history confirmation when the list is cleared but keeps it for grade edits", async () => {
  useCompletedCoursesStore.getState().setCourse("CSC148H1", null);
  await render();
  await act(() => checkboxes()[0]!.click());
  await act(() => useCompletedCoursesStore.getState().setCourse("CSC148H1", 65));
  expect(context.historyComplete).toBe(true);
  await act(() => useCompletedCoursesStore.getState().clearAll());
  expect(context.historyComplete).toBe(false);
  expect(checkboxes()[0]!.checked).toBe(false);
  await act(() => checkboxes()[0]!.click());
  expect(context.historyComplete).toBe(true);
});

it("restores answers for the same account and isolates a new account and guests", async () => {
  const user = { id: "a", email: "a@example.com", pictures: [] };
  useAccountStore.setState({ user, sessionStatus: "checked" });
  await render("ANT348H1", true);
  await choose("APSC");
  await act(() => checkboxes()[0]!.click());
  await act(() => checkboxes()[1]!.click());
  const saved = localStorage.getItem(ELIGIBILITY_STORAGE_KEY)!;

  await act(() => {
    useEligibilityStore.setState(useEligibilityStore.getInitialState());
    useAccountStore.setState(useAccountStore.getInitialState());
    localStorage.setItem(ELIGIBILITY_STORAGE_KEY, saved);
    void useEligibilityStore.persist.rehydrate();
  });
  expect(context.permissions.size).toBe(0);
  await act(() => useAccountStore.setState({ user, sessionStatus: "checked" }));
  expect(context.faculty).toBe("APSC");
  expect(context.historyComplete).toBe(true);
  expect(context.permissions).toEqual(new Set(["ANT348H1"]));

  await act(() => useAccountStore.setState({ user: { ...user, id: "b" } }));
  expect(context.faculty).toBeUndefined();
  expect(context.historyComplete).toBe(false);
  expect(context.permissions.size).toBe(0);
  await choose("ARTSC");
  expect(context.permissions.size).toBe(0);
  await act(() => useAccountStore.setState({ user: null, sessionStatus: "signed-out" }));
  expect(context.faculty).toBeUndefined();
  expect(select().value).toBe("");
  expect(localStorage.getItem(ELIGIBILITY_STORAGE_KEY)).toBeNull();
});

it("does not turn malformed stored values into evidence", async () => {
  localStorage.setItem(ELIGIBILITY_STORAGE_KEY, JSON.stringify({
    version: 1,
    state: { owner: null, answers: { faculty: "xx", historyComplete: "yes", cumulativeGpa: "4", permissions: [null, "*"] } },
  }));
  await useEligibilityStore.persist.rehydrate();
  await render();
  expect(context.cumulativeGpa).toBeUndefined();
  expect(context.faculty).toBeUndefined();
  expect(context.historyComplete).toBe(false);
  expect(context.permissions.size).toBe(0);
});

it("uses the shared labels", () => {
  expect((["met", "on-track", "grade-pending", "review", "missing", "none-listed"] as const).map(eligibilityLabel))
    .toEqual(["Met", "On track", "Grade pending", "Needs review", "Missing", "None listed"]);
});
