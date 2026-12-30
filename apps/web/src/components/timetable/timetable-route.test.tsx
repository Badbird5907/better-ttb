// @vitest-environment happy-dom
import { FALL_2026, WINTER_2027, type Course } from "@better-ttb/shared";
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { demoCatalog } from "@/lib/demo/catalog";
import { Route } from "@/routes/timetable";
import { useCatalogStore } from "@/stores/catalog";
import { activePlanFromState, createInitialPlanState, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import { createDoneMessage, type GeneratorWorkerRequest } from "@/workers/generator-contract";

vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/course/course-detail-sheet", () => ({ CourseDetailSheet: () => null }));
vi.mock("@/components/timetable/plan-check", () => ({ PlanRequirements: () => null }));
vi.mock("@/components/timetable/rule-editor", () => ({ RuleEditor: () => null }));
vi.mock("@/components/timetable/elective-finder", () => ({ ElectiveFinder: () => null }));
vi.mock("@/lib/use-catalog", () => ({
  useCatalogForPlan: () => {},
  catalogSessionsMatchPlan: () => true,
}));

// Only the worker boundary is simulated. Run the real search on a copy, with
// explicit delivery so a pin can be removed while the worker is running.
let worker: TestWorker;
class TestWorker extends EventTarget {
  request!: GeneratorWorkerRequest;
  terminate = vi.fn();
  postMessage(request: GeneratorWorkerRequest) {
    worker = this;
    this.request = structuredClone(request);
  }
  finish() {
    this.dispatchEvent(new MessageEvent("message", { data: createDoneMessage(this.request) }));
  }
}

const catalog = demoCatalog([FALL_2026, WINTER_2027]);
const base = catalog.courses[0]!;
const first = base.sections[0]!;
const otherTerm = catalog.courses.find(c => c.sectionCode === "S")!;
const elective = { ...base, sections: [first, { ...first, name: "LEC0102", sectionNumber: "0102" }] };
let root: Root;
const active = () => activePlanFromState(usePlanStore.getState());
const button = (label: string) => [...document.querySelectorAll("button")].find(
  el => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === label,
);
async function click(label: string) {
  const el = button(label);
  expect(el, label).toBeDefined();
  await act(() => el!.click());
}

async function render(courses: Course[]) {
  useCatalogStore.setState({ status: "ready", catalog: { ...catalog, courses } });
  for (const course of courses) usePlanStore.getState().pin(course.code, course.sectionCode);
  const Page = Route.options.component as ComponentType;
  await act(() => root.render(<Page />));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Worker", TestWorker);
  usePlanStore.setState({ ...createInitialPlanState("test"), history: {} });
  useTermStore.setState({ term: "fall", faculty: "ARTSC" });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("previews on mobile, saves the exact alternate, and applies only to this term with one undo", async () => {
  await render([elective, otherTerm]);
  const original = active().pinned;
  await click("Generate");
  expect(document.activeElement?.tagName).toBe("H2");
  await click("Generate fall timetable");
  expect(worker.request.config).toMatchObject({ term: "fall", allowConflicts: false });
  await act(() => worker.finish());
  expect(document.body.textContent).toContain("Previewing an option");
  expect(document.body.textContent).not.toContain("Changed since the last preview");
  await click("Next combination");
  expect(document.body.textContent).toContain("Changed section.");
  expect(document.body.textContent).toContain("Changed since the last preview");
  await act(() => document.querySelector<HTMLButtonElement>("[data-option]")!.click());
  expect(document.body.textContent).toContain("Changed section.");
  await click("View full week");
  expect(document.activeElement).toBe(button("Options"));
  expect(document.querySelector("main section")!.textContent).toContain("LEC0102");
  await click("Options");
  await click("Save as variation");
  expect(usePlanStore.getState().plans[1]?.pinned[0]?.chosen.LEC).toBe("LEC0102");
  await click("Previous combination");
  await click("Next combination");
  await click("Save as variation");
  expect(usePlanStore.getState().plans).toHaveLength(2);
  expect(active().pinned).toEqual(original);
  await click("Apply option 1");
  expect(active().pinned[0]?.chosen.LEC).toBe("LEC0102");
  expect(active().pinned[1]).toEqual(original[1]);
  await act(() => { usePlanStore.getState().undo(); });
  expect(active().pinned).toEqual(original);
});

it("keeps previews and pending work through refreshes unless a search input changes", async () => {
  await render([elective, otherTerm]);
  const refresh = (course: Course) => act(async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ course, updatedAt: new Date().toISOString(), cached: false })));
    await useCatalogStore.getState().refreshCourse(elective);
  });
  await click("Generate fall timetable");
  await refresh(elective);
  expect(worker.terminate).not.toHaveBeenCalled();
  await act(() => worker.finish());
  await click("Next combination");
  await refresh({ ...elective, sections: elective.sections.map(s => ({ ...s, currentEnrolment: 1 })) });
  expect(button("Apply option 1")).toBeDefined();
  expect(document.body.textContent).toContain("2 of 2");
  await refresh({ ...elective, sections: [first] });
  expect(button("Apply option 1")).toBeUndefined();
});

it("reports a partial cohort and warns before applying a mixed EngSci week", async () => {
  const courses = ["AER210H1", "MAT292H1", "ECE253H1"].map((code, i): Course => ({
    ...elective, code, id: code,
    faculty: { code: "APSC", name: "Engineering" },
    department: { code: "ESC", name: "Engineering Science" },
    sections: elective.sections.map(s => ({
      ...s, meetingTimes: catalog.courses[i]!.sections[0]!.meetingTimes,
    })),
  }));
  await render(courses);
  await act(() => usePlanStore.getState().chooseMany(courses.slice(0, 2).map(({ code }) => ({
    courseCode: code, sectionCode: "F", teachMethod: "LEC", sectionName: "LEC0102",
  }))));
  expect(document.body.textContent).toContain("2 of 3 selected");
  await click("Generate fall timetable");
  await act(() => worker.finish());
  expect(document.body.textContent).toContain("Mixed EngSci lectures");
  await click("Next combination");
  expect(document.body.textContent).toContain("match Cohort 2");
  expect(active().pinned[2]?.chosen).toEqual({});
});

it("rejects late worker messages and clears old results on removal or a lock change", async () => {
  await render([elective, otherTerm]);
  await click("Generate fall timetable");
  await act(() => usePlanStore.getState().unpin(elective.code, "F"));
  expect(worker.terminate).toHaveBeenCalled();
  await act(() => worker.finish());
  expect(button("Apply option 1")).toBeUndefined();
  await act(async () => { await usePlanStore.persist.rehydrate(); });
  expect(active().pinned.map(pin => pin.courseCode)).toEqual([otherTerm.code]);
  await act(() => usePlanStore.getState().pin(elective.code, "F"));
  await click("Generate fall timetable");
  await act(() => worker.finish());
  expect(button("Apply option 1")).toBeDefined();
  await act(() => usePlanStore.getState().choose(elective.code, "F", "LEC", "LEC0102"));
  expect(button("Apply option 1")).toBeUndefined();
  expect(active().pinned[1]?.chosen.LEC).toBe("LEC0102");
});

it("only permits clashes after an explicit retry and keeps the chosen lecture", async () => {
  const second = { ...elective, id: "second", code: "MAT235H1" };
  await render([elective, second]);
  await act(() => usePlanStore.getState().choose(elective.code, "F", "LEC", "LEC0102"));
  await click("Generate fall timetable");
  await act(() => worker.finish());
  expect(button("Apply option 1")).toBeUndefined();
  await click("Show options with clashes");
  expect(worker.request.config.allowConflicts).toBe(true);
  expect(worker.request.courses[0]?.locked).toEqual({ LEC: "LEC0102" });
  await act(() => worker.finish());
  const clashes = document.querySelector('[aria-label="Clashes"]')?.textContent;
  expect(clashes).toContain("CSC207H1 LEC0102");
  expect(clashes).toContain("MAT235H1");
  expect(active().pinned[1]?.chosen).toEqual({});
});
