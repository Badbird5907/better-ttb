// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { Route } from "@/routes/degree";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";

vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({ getItem: () => null, setItem: () => {} }),
}));
vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));
vi.mock("@/lib/use-catalog", () => ({ useCatalogForPlan() {}, useCatalogForSessions() {} }));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/first-visit", () => ({ useSetupPending: () => false }));

const readPublic = (path: string) =>
  readFileSync(new URL("../../../public" + path, import.meta.url), "utf8");

let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (path: string) => new Response(readPublic(path)));
  vi.spyOn(Route, "useSearch").mockReturnValue({});
  vi.spyOn(Route, "useNavigate").mockReturnValue(vi.fn(async () => {}));
  useTermStore.setState({ faculty: "ERIN" });
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  resetProgramCatalogCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(selectedPrograms: string[]) {
  useDegreePlanStore.setState({ selectedPrograms });
  const Page = Route.options.component!;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await React.act(() => root.render(<Page />));
  await React.act(() => vi.dynamicImportSettled());
}

const button = (name: string | RegExp) =>
  [...document.querySelectorAll("button")].find((item) => {
    const text = item.getAttribute("aria-label") ?? item.textContent!;
    return typeof name === "string" ? text === name : name.test(text);
  })!;

it("moves to the completed-courses box from the empty planner", async () => {
  await open([]);
  await React.act(() => button("Paste it into Completed courses").click());
  expect(document.activeElement?.getAttribute("aria-label")).toContain("Add completed courses");
});

it("offers a way out of an empty program search without losing focus", async () => {
  await open([]);
  const search = document.querySelector<HTMLInputElement>('input[aria-label="Search degree programs"]')!;
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zzzz");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.body.textContent).toContain("No programs match “zzzz” in this calendar.");
  await React.act(() => button("Clear filters").click());
  expect(search.value).toBe("");
  expect(document.activeElement).toBe(search);
  expect(button(/^Add /)).toBeDefined();
});

it("tells same-name programs apart, names their calendar and moves focus to the chosen card", async () => {
  const { programs } = JSON.parse(readPublic("/programs/utm.json")) as { programs: Array<{ id: string; name: string }> };
  const first = programs.find((a) => programs.some((b) => b !== a && b.name === a.name))!;
  const pair = programs.filter(({ name }) => name === first.name);
  await open(pair.map(({ id }) => id));

  const chips = [...document.querySelectorAll("button")].filter((item) =>
    item.textContent!.startsWith(`${first.name} · `),
  );
  expect(chips).toHaveLength(pair.length);
  expect(new Set(chips.map((chip) => chip.textContent)).size).toBe(pair.length);
  expect(document.querySelector("article")?.textContent).toContain("UTM calendar");

  await React.act(() => chips[1]!.click());
  expect(document.activeElement?.getAttribute("aria-label")).toBe(`${first.name} requirements`);
  expect(document.querySelectorAll("article")[1]!.contains(document.activeElement)).toBe(true);
});
