// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { FirstVisit } from "@/components/first-visit";
import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { Route } from "@/routes/degree";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";

vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({ getItem: () => null, setItem: () => {} }),
}));
vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));
vi.mock("@/lib/use-catalog", () => ({ useCatalogForPlan() {} }));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/degree/breadth-panel", () => ({
  BreadthPanel: () => null, BreadthJumpChip: () => null,
}));
vi.mock("@/components/degree/next-courses", () => ({ NextCoursesPanel: () => null }));
vi.mock("@/components/completed-courses/manager", () => ({
  CompletedCoursesManager: () => null, CompletedCoursesTotal: () => null,
}));

let root: Root;
const click = async (selector: string) => {
  await React.act(() => document.querySelector<HTMLElement>(selector)!.click());
};

async function openLink(program: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (path: string) =>
    new Response(readFileSync(new URL("../../../public" + path, import.meta.url), "utf8")),
  );
  const search: { program?: string } = { program };
  const navigate = vi.fn(async () => { delete search.program; });
  vi.spyOn(Route, "useSearch").mockReturnValue(search);
  vi.spyOn(Route, "useNavigate").mockReturnValue(navigate);
  useTermStore.setState({ faculty: "ARTSC" });
  useDegreePlanStore.setState({ selectedPrograms: [] });
  const Page = Route.options.component!;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await React.act(() => root.render(<FirstVisit><Page /></FirstVisit>));
  await React.act(() => vi.dynamicImportSettled());
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(document.body.textContent).toContain("Welcome to Better TTB");
  expect(navigate).not.toHaveBeenCalled();
  return navigate;
}

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  resetProgramCatalogCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps an Arts & Science link pending until Engineering setup finishes", async () => {
  const navigate = await openLink("ASMAJ1165");
  await click('button[value="APSC"]');
  await click('[data-value="AEELEBASC"]');
  expect(navigate).not.toHaveBeenCalled();
  const submit = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Submit")!;
  await React.act(() => submit.click());
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ search: {}, replace: true });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Mathematics Major");
  const field = document.querySelector('[role="dialog"] select') as unknown as HTMLSelectElement;
  await React.act(() => {
    field.value = "2025-26";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click('[role="dialog"] [data-slot="dialog-footer"] button:last-child');
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AEELEBASC", "ASMAJ1165@2025-26"]);
  expect(useTermStore.getState().faculty).toBe("APSC");
  expect(document.body.textContent).toContain("Back to Engineering");
});

it("opens an Engineering link after skipping setup without changing the home faculty", async () => {
  const navigate = await openLink("AECPEBASC");
  await click('[data-slot="dialog-close"]');
  expect(navigate).toHaveBeenCalledOnce();
  expect(useTermStore.getState().faculty).toBe("ARTSC");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AECPEBASC"]);
  expect(document.body.textContent).toContain("Computer Engineering");
});
