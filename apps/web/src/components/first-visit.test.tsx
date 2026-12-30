// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CURRENT_CALENDAR, programInYear } from "@/lib/degree/calendar";
import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { activePlanFromState, createInitialPlanState, DEFAULT_PLAN_SESSIONS, usePlanStore } from "@/stores/plan";
import { useDegreePlanStore } from "@/stores/degree";
import { useTermStore } from "@/stores/term";
import StartPlanDialog from "./start-plan-dialog";
import { FirstVisit } from "./first-visit";
import { MoreMenu } from "./more-menu";

const analytics = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@posthog/react", () => ({ usePostHog: () => analytics }));

const failures = vi.hoisted(() => new Set<string>());
const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/demo/mode", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/demo/mode")>(),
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
  analytics.capture.mockClear();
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

it("skips setup when viewing and saving a shared plan without dismissing it for the next visit", async () => {
  analytics.capture.mockClear();
  await React.act(() => root.render(<FirstVisit key="share" skipAutoOpen />));
  expect(dialog()).toBeNull();

  // Saving navigates to the timetable without remounting the root.
  await React.act(() => root.render(<FirstVisit key="share" skipAutoOpen={false} />));
  expect(dialog()).toBeNull();
  expect(analytics.capture).not.toHaveBeenCalled();
  expect(saved.has("better-ttb:faculty-setup:v1")).toBe(false);

  await React.act(() => root.render(<FirstVisit key="next-visit" />));
  expect(dialog()?.textContent).toContain("Welcome to Better TTB");
});

it("tracks each visible step once per visit, including backtracking, then records an explicit close", async () => {
  const { capture } = analytics;
  const id = capture.mock.calls[0]?.[1].wizard_id;
  expect(id).toBeTruthy();
  expect(dialog()?.classList.contains("ph-no-capture")).toBe(true);
  await click('button[value="APSC"]');
  await click('[data-value="AECIVBASC"]');
  await click('input[value="acorn"]');
  await click('button[aria-label="Back"]');
  await click('[data-value="AECIVBASC"]');
  await click('[data-slot="dialog-close"]');
  await expectDismissed();

  const common = { wizard_id: id, source: "first_visit" };
  const faculty = { ...common, step: "faculty" };
  const program = { ...common, step: "program", faculty: "APSC" };
  const timetable = { ...program, step: "timetable", program_type: "engineering" };
  expect(capture.mock.calls).toEqual([
    ["setup_wizard_opened", faculty],
    ["setup_wizard_step_viewed", faculty],
    ["setup_wizard_step_viewed", { ...program, from_step: "faculty" }],
    ["setup_wizard_step_viewed", { ...timetable, from_step: "program", method: "blank" }],
    ["setup_wizard_method_changed", { ...timetable, previous_method: "blank", method: "acorn" }],
    ["setup_wizard_step_viewed", { ...program, from_step: "timetable" }],
    ["setup_wizard_step_viewed", { ...timetable, from_step: "program", method: "acorn" }],
    ["setup_wizard_dismissed", { ...timetable, method: "acorn" }],
  ]);
});

it("ignores outside clicks, taps and Escape, then remembers closing without saving", async () => {
  expect(submit()).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  await click('button[value="APSC"]');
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
  await click('button[value="ARTSC"]');
  const search = get('[role="combobox"]');
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "cs major");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const major = `[data-value="${programInYear("ASMAJ1689", CURRENT_CALENDAR)}"]`;
  await click(`[role="option"]${major}`);
  expect(submit().disabled).toBe(false);
  expect(get('button[aria-label="Campus"]').textContent).toBe("Campus");
  await click('button[aria-label="Campus"]');
  await click('button[value="APSC"]');
  expect(submit()).toBeUndefined();
  expect(document.querySelector(major)).toBeNull();
  await click('[role="option"][data-value="AEELEBASC"]');
  expect(useTermStore.getState().faculty).toBe("ARTSC");
  await React.act(() => submit().click());
  await expectDismissed();
  expect(useTermStore.getState().faculty).toBe("APSC");
  expect(JSON.stringify(analytics.capture.mock.calls)).not.toMatch(/cs major|ASMAJ1689|AEELEBASC/);
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["ASMAJ1165@2025-26", "AEELEBASC"]);
});

it("allows retry and changing the program without committing either selection", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click('button[value="APSC"]');
  expect(submit()).toBeUndefined();
  await click('[role="alert"] button');
  await click('[data-value="AEELEBASC"]');
  await click('button[aria-label="Back"]');
  expect(submit().closest("[hidden]")).toBeTruthy();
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
  await click('button[value="ARTSC"]');
  await click('[role="option"]');
  expect(document.querySelector('input[value="curriculum"]')).toBeNull();
  await click('input[value="acorn"]');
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
  expect(analytics.capture).toHaveBeenLastCalledWith("setup_wizard_completed", expect.objectContaining({
    faculty: "ARTSC", method: "acorn", plan_created: true,
  }));
  expect(JSON.stringify(analytics.capture.mock.calls)).not.toMatch(/CSC108|ECE244|LEC0101/);
});

it("previews an Engineering year and creates flexible pins only on submit", async () => {
  await click('button[value="APSC"]');
  await click('[data-value="AEELEBASC"]');
  await change("select", "2");
  await click('input[value="curriculum"]');
  expect(dialog()?.textContent).toContain("ECE244H1");
  expect(usePlanStore.getState().plans).toHaveLength(1);
  await React.act(() => submit().click());
  expect(activePlanFromState(usePlanStore.getState()).pinned).toEqual([
    { courseCode: "ECE244H1", sectionCode: "F", chosen: {} },
  ]);
  expect(useTermStore.getState().engineeringYear).toBe(2);
  expect(analytics.capture).toHaveBeenLastCalledWith("setup_wizard_completed", expect.objectContaining({
    method: "curriculum", year_of_study: 2, plan_created: true,
  }));
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AEELEBASC"]);
});

it("reviews a local calendar file and allows removing it before submission", async () => {
  await click('button[value="ARTSC"]');
  await click('[role="option"]');
  await click('input[value="acorn"]');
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
    await click('button[value="APSC"]');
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
  await click('button[value="APSC"]');
  await click('[data-value="AEELEBASC"]');
  await change("select", "2");
  await click('input[value="curriculum"]');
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

it("preserves the draft when revisiting the same program and saves only on Submit", async () => {
  expect(get('[aria-current="step"] button').getAttribute("aria-label")).toBe("Campus");
  await click('button[value="APSC"]');
  expect(get('[aria-current="step"] button').getAttribute("aria-label")).toBe("Program");
  await click('[data-value="AECIVBASC"]');
  expect(get('[aria-current="step"] button').getAttribute("aria-label")).toBe("Timetable");
  await change("select", "2");
  await click('input[value="acorn"]');
  const link = get("a");
  expect(link.getAttribute("href")).toBe("https://acorn.utoronto.ca/sws/#/timetable-and-exams");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.textContent).toContain("Download Calendar Export");
  const area = get("textarea");
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "CSC108H1 F LEC0101");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click('button[aria-label="Back"]');
  await click('[data-value="AECIVBASC"]');
  expect((get("select") as unknown as HTMLSelectElement).value).toBe("2");
  expect(dialog()?.textContent).toContain("1 of 1 courses selected");
  expect(usePlanStore.getState().plans).toHaveLength(1);
  await click('[data-slot="dialog-close"]');
  expect(usePlanStore.getState().plans).toHaveLength(1);
  expect(useTermStore.getState().engineeringYear).toBeNull();
});

it("accepts one dropped .ics file from the standalone ACORN guide", async () => {
  await click('[data-slot="dialog-close"]');
  analytics.capture.mockClear();
  const onClose = vi.fn();
  await React.act(() => root.render(<StartPlanDialog source="acorn" onClose={onClose} />));
  expect(get("a").textContent).toContain("Open ACORN");
  const target = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes("Choose ACORN"))!;
  const drop = (files: File[]) => React.act(async () => {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files } });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  const file = new File([[
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:CSC108H1 LEC0101",
    "DTSTART:20260911T090000", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n")], "timetable.ics");
  await drop([file, file]);
  expect(get('[role="alert"]').textContent).toContain("one .ics");
  await drop([new File(["other"], "note.txt")]);
  expect(get('[role="alert"]').textContent).toContain("5 MB");
  await drop([file]);
  expect(dialog()?.textContent).toContain("1 of 1 courses selected");
  expect(onClose).not.toHaveBeenCalled();
  const create = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Create plan")!;
  await React.act(() => create.click());
  expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
  expect(analytics.capture).not.toHaveBeenCalled();
});

it("reopens setup from More without resetting the current plan or first-visit preference", async () => {
  await click('[data-slot="dialog-close"]');
  const original = activePlanFromState(usePlanStore.getState());
  useDegreePlanStore.getState().addProgram("ASMAJ1165@2025-26");
  await React.act(() => root.render(<FirstVisit key="later"><MoreMenu /></FirstVisit>));
  expect(dialog()).toBeNull();

  async function reopen() {
    const trigger = get('[data-slot="dropdown-menu-trigger"]');
    await React.act(() => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((el) => el.textContent === "Reopen setup wizard");
    await React.act(() => item!.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(dialog()?.textContent).toContain("Welcome to Better TTB");
    expect(saved.get("better-ttb:faculty-setup:v1")).toBe("1");
  }

  await reopen();
  await click('button[value="APSC"]');
  await click('[data-value="AECIVBASC"]');
  await click('[data-slot="dialog-close"]');
  expect(useTermStore.getState().faculty).toBe("ARTSC");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["ASMAJ1165@2025-26"]);

  await reopen();
  await click('button[value="APSC"]');
  await click('[data-value="AECIVBASC"]');
  await React.act(() => submit().click());
  await expectDismissed();
  expect(useTermStore.getState().faculty).toBe("APSC");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["ASMAJ1165@2025-26", "AECIVBASC"]);
  expect(activePlanFromState(usePlanStore.getState())).toEqual(original);
  const opens = analytics.capture.mock.calls.filter(([event]) => event === "setup_wizard_opened");
  expect(opens.map(([, props]) => props.source)).toEqual(["first_visit", "more_menu", "more_menu"]);
  expect(new Set(opens.map(([, props]) => props.wizard_id)).size).toBe(3);
  expect(analytics.capture).toHaveBeenLastCalledWith("setup_wizard_completed", expect.objectContaining({
    wizard_id: opens[2]![1].wizard_id, source: "more_menu", method: "blank", plan_created: false,
  }));
});
