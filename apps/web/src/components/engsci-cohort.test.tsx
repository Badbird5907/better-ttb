// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import type { Course, ProgramCatalog } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { matchAcornTimetable } from "@/lib/acorn-import";
import { cohortLectures, detectCohort } from "@/lib/engsci-cohort";
import { courseKey } from "@/lib/timetable";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { activePlanFromState, createInitialPlanState, DEFAULT_PLAN_SESSIONS, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import { EngSciCohort } from "./engsci-cohort";
import { PlanStarter } from "./plan-starter";

const calendar: ProgramCatalog = JSON.parse(
  readFileSync("public/programs/engineering.json", "utf8"),
);
const engSci = calendar.programs.find((p) => p.id === "AEESCBASE")!;

// Relevant fields from the 2026–27 TTB offerings. Some lectures are shared
// even when their tutorials or practicals have a section 0102.
function course(code: string, sectionCode: "F" | "S", ...names: string[]): Course {
  return {
    ...csc108Course, code, sectionCode,
    faculty: { code: "APSC", name: "Faculty of Applied Science & Engineering" },
    department: { code: "ESC", name: "Division of Engineering Science" },
    sections: names.map((name) => ({
      ...csc108Course.sections[0]!, name, teachMethod: name.slice(0, 3),
      sectionNumber: name.slice(3), meetingTimes: [], linkedMeetingSections: [],
    })),
  };
}
const courses = [
  course("CIV102H1", "F", "LEC0102", "LEC0101", "PRA0101"),
  course("ESC103H1", "F", "LEC0101", "LEC0102", "TUT0107"),
  course("ESC194H1", "F", "LEC0101", "LEC0102", "TUT0102"),
  course("ESC180H1", "F", "LEC0101", "PRA0101", "PRA0102"),
  course("ESC195H1", "S", "LEC0102", "LEC0101"),
  course("MAT185H1", "S", "LEC0101", "LEC0102"),
  course("MIE286H1", "S", "LEC0102", "LEC0101"),
  course("PHY294H1", "S", "LEC0101", "LEC0102"),
];
function imported(text: string, catalog = courses) {
  const pins = matchAcornTimetable(text, catalog).entries.map(({ pin }) => pin);
  return detectCohort(cohortLectures(pins, new Map(catalog.map((c) => [courseKey(c), c]))));
}

it.each(["0101", "0102"])("recognizes paired lectures %s across subjects and calendar events", (n) => {
  expect(imported(`CIV102H1 F LEC ${n}\nESC103H1 F LEC${n}\nESC180H1 F LEC0101 PRA0102`)).toBe(`LEC${n}`);
  expect(imported([
    "BEGIN:VCALENDAR",
    ...["MIE286H1", "PHY294H1"].map((code) =>
      `BEGIN:VEVENT\r\nDTSTART:20270111T140000\r\nSUMMARY:${code} LEC${n}\r\nEND:VEVENT`),
    "END:VCALENDAR",
  ].join("\r\n"))).toBe(`LEC${n}`);
});

it("never votes away a conflicting choice or infers from shared, repeated or incomplete sections", () => {
  expect(imported("CIV102 LEC0102\nESC103 LEC0102\nESC194 LEC0101")).toBe("mixed");
  expect(imported("ESC103 LEC0102\nESC103 LEC0102\nESC194 TUT0102\nESC180 PRA0102")).toBeNull();
  expect(imported("ESC103 LEC0101\nESC180 LEC0101")).toBeNull();
  expect(imported("ESC103 LEC0102\nMIE286 LEC0102")).toBeNull();
  expect(imported("ESC103 LEC0101 LEC0102\nESC194 LEC0102")).toBeNull();
});

it("ignores unrelated, non-foundation, cancelled, missing and non-paired lectures", () => {
  const other = course("ECE244H1", "F", "LEC0101", "LEC0102");
  const cancelled = course("ESC194H1", "F", "LEC0101", "LEC0102");
  cancelled.sections[0]!.cancelInd = "Y";
  for (const c of [
    { ...other, department: { code: "ECE", name: "ECE" } },
    { ...other, faculty: csc108Course.faculty },
    course("ESC301H1", "F", "LEC0101", "LEC0102"),
    cancelled,
    course("CIV102H1", "F", "LEC0102"),
    course("CIV102H1", "F", "LEC0101", "LEC0102", "LEC0103"),
  ]) {
    expect(imported(`ESC103 LEC0102\n${c.code} LEC0102`, [courses[1]!, c])).toBeNull();
  }
});

let root: Root;
const plan = () => activePlanFromState(usePlanStore.getState());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useTermStore.setState({ term: "fall", engineeringYear: 1 });
  usePlanStore.setState(createInitialPlanState("original"));
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses, total: courses.length, sessions: DEFAULT_PLAN_SESSIONS, scrapedAt: "" },
    loadCatalog: vi.fn(async () => {}),
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const cohortMenu = () => Array.from(document.querySelectorAll("select")).find(
  (element) => element.getAttribute("aria-label") === "EngSci lecture cohort",
)!;

async function selectLecture(name: string) {
  const select = cohortMenu();
  await React.act(() => {
    select.value = name;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function save() {
  const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Create plan")!;
  await React.act(() => button.click());
}

it("previews the chosen curriculum cohort across terms and respects exclusions and shared lectures", async () => {
  await React.act(() => root.render(<PlanStarter source="curriculum" program={engSci} onFinish={vi.fn()} />));
  await React.act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await selectLecture("LEC0102");
  expect(plan().pinned).toEqual([]);
  await save();
  expect(plan().pinned.map((pin) => [pin.courseCode, pin.chosen])).toEqual([
    ["ESC103H1", { LEC: "LEC0102" }], ["ESC180H1", {}], ["ESC194H1", { LEC: "LEC0102" }],
    ["ESC195H1", { LEC: "LEC0102" }], ["MAT185H1", { LEC: "LEC0102" }],
  ]);
});

it("reviews pasted sections without changing them and updates the match when courses are unchecked", async () => {
  await React.act(() => root.render(<PlanStarter source="acorn" program={null} onFinish={vi.fn()} />));
  const area = document.querySelector("textarea")!;
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      area, "CIV102 LEC0101\nESC103 LEC0102 TUT0107\nESC194 LEC0102\nESC180 LEC0101",
    );
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.body.textContent).toContain("Mixed EngSci lectures");
  await React.act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(document.body.textContent).toContain("match Cohort 2");
  await save();
  expect(plan().pinned.map((pin) => pin.chosen)).toEqual([
    { LEC: "LEC0102", TUT: "TUT0107" }, { LEC: "LEC0102" }, { LEC: "LEC0101" },
  ]);
});

it("updates manual pins in one undoable change for the visible term only", async () => {
  const store = usePlanStore.getState();
  store.choose("CIV102H1", "F", "LEC", "LEC0101");
  store.choose("ESC103H1", "F", "TUT", "TUT0107");
  store.choose("ESC195H1", "S", "LEC", "LEC0101");
  const original = plan().pinned;
  await React.act(() => root.render(<EngSciCohort />));
  await selectLecture("LEC0102");
  expect(plan().pinned.map((pin) => pin.chosen)).toEqual([
    { LEC: "LEC0102" }, { LEC: "LEC0102", TUT: "TUT0107" }, { LEC: "LEC0101" },
  ]);
  expect(cohortMenu().value).toBe("LEC0102");
  // The menu says it all, so the match isn't repeated below it.
  expect(document.querySelector('[role="status"]')?.textContent).toBe("");
  await React.act(() => { store.undo(); });
  expect(plan().pinned).toEqual(original);
  expect(document.body.textContent).toContain("1 of 2 selected. Auto may mix cohorts.");
  await React.act(() => store.choose("ESC103H1", "F", "LEC", "LEC0101"));
  expect(cohortMenu().value).toBe("LEC0101");
  await React.act(() => store.choose("ESC103H1", "F", "LEC", "LEC0102"));
  expect(document.body.textContent).toContain("Mixed EngSci lectures. Check your sections against ACORN.");
});
