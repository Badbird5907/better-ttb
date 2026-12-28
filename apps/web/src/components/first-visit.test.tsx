// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";
import { FirstVisit } from "./first-visit";

const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }),
}));

let root: Root;
const dialog = () => document.querySelector('[role="dialog"]');
const submit = () =>
  Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Submit")!;
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(async () => {
  saved.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (path: string) =>
    new Response(readFileSync(new URL("../../public" + path, import.meta.url), "utf8")),
  ));
  useTermStore.setState({ faculty: "ARTSC" });
  useDegreePlanStore.setState({ selectedPrograms: [] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await React.act(() => root.render(<FirstVisit />));
  await React.act(() => vi.dynamicImportSettled());
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  resetProgramCatalogCache();
  vi.unstubAllGlobals();
});

async function click(selector: string) {
  await React.act(() => get(selector).click());
}

async function expectDismissed() {
  expect(dialog()).toBeNull();
  await React.act(() => root.render(<FirstVisit key="next-visit" />));
  expect(dialog()).toBeNull();
}

it("ignores outside clicks, taps and Escape, then remembers closing without saving", async () => {
  expect(submit().disabled).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  await click('input[value="APSC"]');
  await click('[role="option"][data-value="AEELEBASC"]');
  expect(submit().disabled).toBe(false);

  for (const pointerType of ["mouse", "touch"]) {
    const overlay = get('[data-slot="dialog-overlay"]');
    await React.act(() => {
      overlay.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType }));
      overlay.click();
    });
    expect(dialog()).toBeTruthy();
  }
  await React.act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  });
  expect(dialog()).toBeTruthy();
  await click('[data-slot="dialog-close"]');
  await expectDismissed();
  expect(useTermStore.getState().faculty).toBe("ARTSC");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual([]);
});

it("resets the program on faculty change and adds only the submitted choice", async () => {
  useDegreePlanStore.getState().addProgram("ASMAJ1165@2025-26");
  await click('input[value="ARTSC"]');
  const search = get('[role="combobox"]');
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "cs major");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click('[role="option"][data-value="ASMAJ1689"]');
  expect(submit().disabled).toBe(false);
  await click('input[value="APSC"]');
  expect(submit().disabled).toBe(true);
  expect(document.querySelector('[data-value="ASMAJ1689"]')).toBeNull();
  await click('[role="option"][data-value="AEELEBASC"]');
  expect(useTermStore.getState().faculty).toBe("ARTSC");
  await React.act(() => submit().click());
  await expectDismissed();
  expect(useTermStore.getState().faculty).toBe("APSC");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["ASMAJ1165@2025-26", "AEELEBASC"]);
});

it("allows retry and changing the program without committing either selection", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click('input[value="APSC"]');
  expect(submit().disabled).toBe(true);
  await click('[role="alert"] button');
  await click('[data-value="AEELEBASC"]');
  await click('button[aria-label^="Change program"]');
  expect(submit().disabled).toBe(true);
  await click('[data-value="AECIVBASC"]');
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual([]);
  await React.act(() => submit().click());
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AECIVBASC"]);
});
