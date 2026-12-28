// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { activePlanFromState, createInitialPlanState, DEFAULT_PLAN_SESSIONS, usePlanStore } from "@/stores/plan";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";
import StartPlanDialog from "./start-plan-dialog";
import { FirstVisit } from "./first-visit";

const failures = vi.hoisted(() => new Set<string>());
const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failures.has(key)) throw new DOMException("Storage full", "QuotaExceededError");
      saved.set(key, value);
    },
  }),
}));

let root: Root;
const dialog = () => document.querySelector('[role="dialog"]');
const submit = () =>
  Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Submit")!;
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(async () => {
  failures.clear();
  saved.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (path: string) =>
    new Response(readFileSync(new URL("../../public" + path, import.meta.url), "utf8")),
  ));
  useTermStore.setState({ faculty: "ARTSC", engineeringYear: null, term: "winter" });
  usePlanStore.setState(createInitialPlanState("original"));
  const courses = [csc108Course, { ...csc108Course, code: "ECE244H1", name: "Programming Fundamentals" }];
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses, total: courses.length, sessions: DEFAULT_PLAN_SESSIONS, scrapedAt: "" },
    loadCatalog: vi.fn(async () => {}),
  });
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

async function change(select: string, value: string) {
  const field = get(select) as unknown as HTMLSelectElement;
  await React.act(() => {
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("imports a mixed timetable from Arts & Science without changing the previous plan", async () => {
  const before = activePlanFromState(usePlanStore.getState());
  await click('input[value="ARTSC"]');
  await click('[role="option"]');
  expect(document.querySelector('option[value="curriculum"]')).toBeNull();
  await change("select", "acorn");
  const area = get("textarea");
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      area, "CSC108H1 F LEC0101\nECE244H1 F LEC0101",
    );
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(dialog()?.textContent).toContain("2 of 2 courses selected");
  expect(dialog()?.textContent).toContain("overlaps");
  await click('input[type="checkbox"]');
  expect(dialog()?.textContent).not.toContain("overlaps");
  await click('input[type="checkbox"]');
  await React.act(() => submit().click());
  await expectDismissed();
  const state = usePlanStore.getState();
  expect(state.plans[0]).toEqual(before);
  expect(activePlanFromState(state).pinned).toEqual([
    { courseCode: "CSC108H1", sectionCode: "F", chosen: { LEC: "LEC0101" } },
    { courseCode: "ECE244H1", sectionCode: "F", chosen: { LEC: "LEC0101" } },
  ]);
  expect(useTermStore.getState().term).toBe("fall");
});

it("previews an Engineering year and creates flexible pins only on submit", async () => {
  await click('input[value="APSC"]');
  await click('[data-value="AEELEBASC"]');
  await change("select", "2");
  await change("label:has(option[value=curriculum]) select", "curriculum");
  expect(dialog()?.textContent).toContain("ECE244H1");
  expect(usePlanStore.getState().plans).toHaveLength(1);
  await React.act(() => submit().click());
  expect(activePlanFromState(usePlanStore.getState()).pinned).toEqual([
    { courseCode: "ECE244H1", sectionCode: "F", chosen: {} },
  ]);
  expect(useTermStore.getState().engineeringYear).toBe(2);
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AEELEBASC"]);
});

it("reviews a local calendar file and allows removing it before submission", async () => {
  await click('input[value="ARTSC"]');
  await click('[role="option"]');
  await change("select", "acorn");
  const file = new File([[
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:CSC108H1 LEC0101",
    "DTSTART:20260911T090000", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n")], "acorn.ics", { type: "text/calendar" });
  const field = get('input[type="file"]');
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  const upload = () => React.act(async () => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await file.text();
  });
  await upload();
  expect(dialog()?.textContent).toContain("1 of 1 courses selected");
  const remove = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Remove")!;
  await React.act(() => remove.click());
  expect(submit().disabled).toBe(true);
  expect(usePlanStore.getState().plans).toHaveLength(1);
  await upload();
  await React.act(() => submit().click());
  expect(activePlanFromState(usePlanStore.getState()).pinned[0]?.chosen).toEqual({ LEC: "LEC0101" });
});

it.each(["better-ttb:term:v1", "better-ttb:degree-plan:v1", "better-ttb:faculty-setup:v1"])(
  "finishes setup in memory with a warning when %s cannot be written",
  async (key) => {
    await click('input[value="APSC"]');
    await click('[data-value="AEELEBASC"]');
    await change("select", "2");
    failures.add(key);
    await React.act(() => submit().click());
    expect(dialog()).toBeNull();
    expect(useTermStore.getState()).toMatchObject({ faculty: "APSC", engineeringYear: 2 });
    expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AEELEBASC"]);
    expect(get('[role="alert"]').textContent).toContain("lost on reload");
  },
);

it("blocks curriculum matches from a shared plan until the local sessions load", async () => {
  const catalog = useCatalogStore.getState().catalog!;
  useCatalogStore.setState({ catalog: { ...catalog, sessions: ["20259"] } });
  await click('input[value="APSC"]');
  await click('[data-value="AEELEBASC"]');
  await change("select", "2");
  await change("label:has(option[value=curriculum]) select", "curriculum");
  expect(submit().disabled).toBe(true);
  expect(dialog()?.textContent).not.toContain("ECE244H1");
  await React.act(() => useCatalogStore.setState({ catalog }));
  expect(submit().disabled).toBe(false);
  expect(dialog()?.textContent).toContain("ECE244H1");
});

it("finishes a plan-menu import once even if every storage write fails", async () => {
  await click('[data-slot="dialog-close"]');
  const onClose = vi.fn();
  function Menu() {
    const [open, setOpen] = React.useState(true);
    return open ? <StartPlanDialog source="curriculum" onClose={(created) => {
      onClose(created);
      setOpen(false);
    }} /> : null;
  }
  await React.act(() => root.render(<FirstVisit><Menu /></FirstVisit>));
  await change("select", "AEELEBASC");
  await change("label:has(option[value='2']) select", "2");
  failures.add("better-ttb:plans:v1");
  failures.add("better-ttb:degree-plan:v1");
  failures.add("better-ttb:term:v1");
  const create = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Create plan")!;
  await React.act(() => create.click());
  expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
  expect(dialog()).toBeNull();
  expect(usePlanStore.getState().plans).toHaveLength(2);
  expect(activePlanFromState(usePlanStore.getState()).pinned[0]?.courseCode).toBe("ECE244H1");
  expect(useTermStore.getState()).toMatchObject({ term: "fall", engineeringYear: 2 });
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AEELEBASC"]);
  expect(get('[role="alert"]').textContent).toContain("lost on reload");
});
