// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { DEMO_KEY } from "@/lib/demo/mode";

async function openWorkspace() {
  vi.resetModules();
  const { useEligibilityStore } = await import("./eligibility");
  const { prepareDemo } = await import("@/lib/demo/workspace");
  return { settings: useEligibilityStore.getState(), prepareDemo };
}

afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.resetModules();
});

it("keeps demo answers in the tab, drops them on reset and leaves the real workspace alone", async () => {
  const real = await openWorkspace();
  real.settings.setFaculty("APSC");
  real.settings.setPermission("MIE344H1", true);
  real.prepareDemo("reset");
  window.sessionStorage.setItem(DEMO_KEY, "1");

  const demo = await openWorkspace();
  expect(demo.settings.answers.faculty).toBeUndefined();
  expect(demo.settings.answers.permissions).toEqual([]);
  demo.settings.setFaculty("ARTSC");
  demo.settings.setHistoryComplete(true);
  demo.settings.setPermission("ANT348H1", true);
  demo.prepareDemo("resume");
  const resumed = await openWorkspace();
  expect(resumed.settings.answers).toEqual({
    faculty: "ARTSC", historyComplete: true, permissions: ["ANT348H1"],
  });
  resumed.prepareDemo("empty");
  const empty = await openWorkspace();
  expect(empty.settings.answers).toEqual({
    faculty: undefined, historyComplete: false, permissions: [],
  });
  empty.settings.setHistoryComplete(true);
  empty.prepareDemo("reset");
  expect((await openWorkspace()).settings.answers.historyComplete).toBe(false);

  window.sessionStorage.removeItem(DEMO_KEY);
  expect((await openWorkspace()).settings.answers).toEqual({
    faculty: "APSC", historyComplete: false, permissions: ["MIE344H1"],
  });
});
