// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { loadProgramCatalog, resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { Route } from "@/routes/degree";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";
import { ProgramCard } from "./program-card";

vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: () => {} }) }));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/first-visit", () => ({ useSetupPending: () => false }));
vi.mock("@/lib/use-catalog", () => ({
  useCatalogForPlan: () => {},
  useCatalogForSessions: () => {},
}));

let root: Root;
const dialog = () => document.querySelector('[role="dialog"]');
const saved = () => useDegreePlanStore.getState().selectedPrograms;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (path: string) =>
    new Response(readFileSync(new URL("../../../public" + path, import.meta.url), "utf8")));
  useTermStore.setState({ faculty: "ARTSC" });
  useDegreePlanStore.setState({ selectedPrograms: [], manualOverrides: {} });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  resetProgramCatalogCache();
  vi.unstubAllGlobals();
});

/** Opens the planner from a program link, which asks the same way as the picker. */
async function open(program: string) {
  const parent = createRootRoute();
  const route = Route.update({ id: "/degree", path: "/degree", getParentRoute: () => parent } as never);
  const router = createRouter({
    routeTree: parent.addChildren([route as never]),
    history: createMemoryHistory({ initialEntries: [`/degree?program=${program}`] }),
  });
  await React.act(async () => root.render(<RouterProvider router={router as never} />));
  await React.act(async () => { await vi.waitFor(() => expect(router.state.location.search).toEqual({})); });
}

async function choose(select: HTMLSelectElement, value: string) {
  await React.act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await loadProgramCatalog(value as never);
  });
}

it("asks which calendar applies to a focus that has no code of its own", async () => {
  await open("focus-data-science-business");
  expect(dialog()?.textContent).toContain("When did you join this program?");
  expect(saved()).toEqual([]);

  // This focus was first published in 2021–22, with different courses.
  await choose(dialog()!.querySelector("select")!, "2020-21");
  expect(dialog()?.textContent).toContain(
    "couldn’t find Focus in Data Science in Business in the 2020–21 calendar",
  );
  await choose(dialog()!.querySelector("select")!, "2021-22");
  const add = Array.from(dialog()!.querySelectorAll("button")).find((button) => button.textContent === "Add program")!;
  await React.act(async () => add.click());
  expect(saved()).toEqual(["focus-data-science-business@2021-22"]);
});

it("still adds an Engineering program without asking for a year", async () => {
  useTermStore.setState({ faculty: "APSC" });
  await open("AEELEBASC");
  expect(dialog()).toBeNull();
  expect(saved()).toEqual(["AEELEBASC"]);
});

it("lets every shared focus switch calendars from its card", async () => {
  const { programs } = await loadProgramCatalog();
  const shared = programs.filter((program) => !program.code && program.type === "focus");
  expect(shared).toHaveLength(5);
  for (const program of shared) {
    useDegreePlanStore.setState({ selectedPrograms: [program.id] });
    await React.act(async () => root.render(
      <TooltipProvider>
        <ProgramCard key={program.id} program={program} defaultExpanded graph={null} onOpenCourse={() => {}} />
      </TooltipProvider>,
    ));
    expect(document.body.textContent).not.toContain("calendar PDF");
    await choose(document.querySelector("select")!, "2025-26");
    expect(saved()).toEqual([`${program.id}@2025-26`]);
  }
});
