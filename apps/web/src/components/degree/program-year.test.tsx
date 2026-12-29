// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { DegreeProgram } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { CALENDAR_YEARS, type CalendarYear } from "@/lib/degree/calendar";
import { loadProgramCatalog, resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { Route } from "@/routes/degree";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";
import { ProgramCard } from "./program-card";
import { ProgramPicker } from "./program-picker";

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

const addButton = () =>
  Array.from(dialog()!.querySelectorAll("button")).find((button) => button.textContent === "Add program")!;

async function query(text: string) {
  await React.act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search degree programs"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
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
  expect(addButton().disabled).toBe(true);
  await choose(dialog()!.querySelector("select")!, "2021-22");
  await React.act(async () => addButton().click());
  expect(saved()).toEqual(["focus-data-science-business@2021-22"]);
});

it("finds a shared focus in years that list it by code", async () => {
  // Calendars up to 2024–25 list this focus as ASFOC2431F.
  await open("focus-international-business-uoft-global-scholar");
  await choose(dialog()!.querySelector("select")!, "2018-19");
  expect(dialog()?.textContent).toContain("in the 2018–19 calendar");
  expect(addButton().disabled).toBe(true);
  await choose(dialog()!.querySelector("select")!, "2022-23");
  expect(dialog()?.textContent).toContain("We’ll use the 2022–23 requirements");
  await React.act(async () => addButton().click());
  expect(saved()).toEqual(["ASFOC2431F@2022-23"]);

  // The picker offers to switch that program instead of adding it again.
  const button = (label: string) => document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
  await React.act(async () => root.render(<ProgramPicker engineering={false} selectedIds={saved()} onAdd={() => {}} />));
  await choose(document.querySelector("select")!, "2025-26");
  await query("international business");
  await React.act(async () => button("Use 2025–26 Focus in International Business (UofT Global Scholar)")!.click());
  expect(saved()).toEqual(["focus-international-business-uoft-global-scholar@2025-26"]);
});

it("doesn't keep one focus twice when a switch gives it an id already saved", () => {
  const store = useDegreePlanStore.getState();
  store.addProgram("focus-international-business-uoft-global-scholar");
  store.addProgram("ASMAJ1165");
  store.addProgram("ASFOC2431F@2022-23");
  store.setProgramYear("focus-international-business-uoft-global-scholar", "2022-23", "ASFOC2431F@2022-23");
  expect(saved()).toEqual(["ASFOC2431F@2022-23", "ASMAJ1165"]);
});

it("still adds an Engineering program without asking for a year", async () => {
  useTermStore.setState({ faculty: "APSC" });
  await open("AEELEBASC");
  expect(dialog()).toBeNull();
  expect(saved()).toEqual(["AEELEBASC"]);
});

async function openCard(program: DegreeProgram) {
  useDegreePlanStore.setState({ selectedPrograms: [program.id] });
  await React.act(async () => root.render(
    <TooltipProvider>
      <ProgramCard key={program.id} program={program} defaultExpanded={false} graph={null} onOpenCourse={() => {}} />
    </TooltipProvider>,
  ));
}

it("lets every shared focus switch from its card to each calendar that lists it", async () => {
  const firstListed: Record<string, CalendarYear> = {
    "focus-data-science-business": "2021-22",
    "focus-green-chemistry": "2021-22",
    "focus-international-business-uoft-global-scholar": "2019-20",
    "focus-managing-diverse-economies-uoft-global-scholar": "2022-23",
    "focus-practical-chemical-analysis": "2022-23",
  };
  const { programs } = await loadProgramCatalog("2026-27");
  const shared = programs.filter((program) => !program.code && program.type === "focus");
  expect(shared.map((program) => program.id)).toEqual(Object.keys(firstListed));

  for (const program of shared) {
    for (const year of CALENDAR_YEARS.filter((value) => value < "2026-27")) {
      await openCard(program);
      await choose(document.querySelector("select")!, year);
      const [id] = saved();
      if (year < firstListed[program.id]!) {
        expect(id).toBe(program.id);
        expect(document.querySelector('[role="alert"]')?.textContent).toContain(`No entry for ${program.name}`);
        continue;
      }
      const edition = (await loadProgramCatalog(year)).programs.find((entry) => entry.id === id);
      // The 2019–20 calendar leaves out "(UofT Global Scholar)".
      expect(program.name).toContain(edition?.name ?? `${program.id} in ${year}`);

      // And back again.
      await openCard(edition!);
      await choose(document.querySelector("select")!, "2026-27");
      expect(saved()).toEqual([program.id]);
    }
  }
});
