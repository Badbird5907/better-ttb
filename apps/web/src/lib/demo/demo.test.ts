import { afterEach, describe, expect, it, vi } from "vitest";

import { BUILDING_INDEX } from "@/lib/buildings";
import { buildDayItinerary } from "@/lib/itinerary";
import { buildTermBlocks, computeCreditTotals, courseKey, selectedSectionsFromPlan } from "@/lib/timetable";
import { DEMO_KEY, konamiListener } from "./mode";

describe("developer tools shortcut", () => {
  const sequence = ["Up", "Up", "Down", "Down", "Left", "Right", "Left", "Right"];
  it("requires a continuous run of unmodified, distinct arrow presses", () => {
    const unlock = vi.fn();
    const listener = konamiListener(unlock);
    let time = 0;
    const press = (key: string, overrides: Partial<KeyboardEvent> = {}) =>
      listener({ key: "Arrow" + key, timeStamp: ++time, ...overrides } as KeyboardEvent);
    for (const interruption of [{ repeat: true }, { ctrlKey: true }, { key: "a" }]) {
      press("Up");
      press("Up", interruption);
      sequence.slice(2).forEach((key) => press(key));
    }
    press("Up");
    time += 5000;
    sequence.slice(1).forEach((key) => press(key));
    expect(unlock).not.toHaveBeenCalled();
    press("Up");
    sequence.forEach((key) => press(key));
    expect(unlock).toHaveBeenCalledOnce();
  });
});

function storage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

async function openWorkspace() {
  vi.resetModules();
  return {
    plans: (await import("@/stores/plan")).usePlanStore,
    grades: (await import("@/stores/completed-courses")).useCompletedCoursesStore,
    programs: (await import("@/stores/degree")).useDegreePlanStore,
    breadth: (await import("@/stores/breadth")).useBreadthStore,
    term: (await import("@/stores/term")).useTermStore,
    catalog: (await import("@/stores/catalog")).useCatalogStore,
    prepare: (await import("./workspace")).prepareDemo,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("demo workspace", () => {
  it("isolates edits, resets and empty states from the real library across reloads", async () => {
    const localStorage = storage();
    const sessionStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage });
    const real = await openWorkspace();
    real.plans.getState().renamePlan(real.plans.getState().activePlanId, "Personal");
    real.grades.getState().setCourse("ENG111H1", 92);
    real.programs.getState().addProgram("PERSONAL");
    real.breadth.getState().assign("ENG111H1", 1);
    real.term.getState().setTerm("winter");
    const original = new Map(localStorage.data);

    real.prepare("resume");
    sessionStorage.setItem(DEMO_KEY, "1");
    const demo = await openWorkspace();
    expect(demo.plans.getState().plans).toHaveLength(2);
    expect(demo.grades.getState().courses).not.toHaveProperty("ENG111H1");
    expect(demo.programs.getState().selectedPrograms).not.toContain("PERSONAL");
    expect(demo.breadth.getState().assignments).toEqual({});
    expect(demo.term.getState().term).toBe("fall");

    demo.plans.getState().newPlan();
    demo.grades.getState().setCourse("AST101H1", 70);
    demo.programs.getState().addProgram("SAMPLE");
    demo.breadth.getState().assign("AST101H1", 5);
    demo.term.getState().setSearchBothTerms(true);
    demo.prepare("resume");
    const edited = await openWorkspace();
    expect(edited.plans.getState().plans).toHaveLength(3);
    expect(edited.grades.getState().courses.AST101H1).toBe(70);

    edited.prepare("empty");
    const empty = await openWorkspace();
    expect(empty.plans.getState().plans[0]?.pinned).toEqual([]);
    expect(empty.grades.getState().courses).toEqual({});
    expect(empty.programs.getState().selectedPrograms).toEqual([]);
    empty.prepare("reset");
    const reset = await openWorkspace();
    expect(reset.plans.getState().plans).toHaveLength(2);

    sessionStorage.removeItem(DEMO_KEY);
    const restored = await openWorkspace();
    expect(restored.plans.getState().plans[0]?.name).toBe("Personal");
    expect(restored.grades.getState().courses).toEqual({ ENG111H1: 92 });
    expect(restored.programs.getState().selectedPrograms).toEqual(["PERSONAL"]);
    expect(localStorage.data).toEqual(original);
  });

  it("loads and refreshes simulated courses with complete, usable timetables", async () => {
    const sessionStorage = storage();
    sessionStorage.setItem(DEMO_KEY, "1");
    vi.stubGlobal("window", { sessionStorage, localStorage: storage() });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    (await openWorkspace()).prepare("reset");
    const { plans, catalog } = await openWorkspace();
    const { loadCatalog, refreshCourse } = catalog.getState();
    const samples = plans.getState().plans;
    await loadCatalog(samples[0]!.sessions);
    const courses = catalog.getState().catalog!.courses;
    const byKey = new Map(courses.map((course) => [courseKey(course), course]));
    for (const plan of samples) {
      const selected = selectedSectionsFromPlan(plan, byKey);
      expect(selected).toHaveLength(10);
      expect(computeCreditTotals(plan, byKey)).toEqual({ fall: 2.5, winter: 2.5 });
      for (const term of ["fall", "winter"] as const) {
        const { blocks, unscheduled } = buildTermBlocks(selected, term);
        expect(unscheduled).toHaveLength(0);
        expect(blocks).toHaveLength(10);
        expect(blocks.some((block) => block.conflict)).toBe(false);
        expect(buildDayItinerary(selected, BUILDING_INDEX, term, 1).transfers).toHaveLength(1);
      }
    }
    await expect(refreshCourse(courses[0]!)).resolves.toMatchObject({ cached: true });
    expect(fetch).not.toHaveBeenCalled();
  });
});
