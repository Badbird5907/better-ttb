import { BREADTH_STORAGE_KEY } from "@/stores/breadth";
import { COMPLETED_COURSES_STORAGE_KEY, COMPLETED_COURSES_STORAGE_VERSION } from "@/stores/completed-courses";
import { DEGREE_PLAN_STORAGE_KEY, DEGREE_PLAN_STORAGE_VERSION } from "@/stores/degree";
import { ELIGIBILITY_STORAGE_KEY } from "@/stores/eligibility";
import { createPlan, PLAN_STORAGE_KEY, PLAN_STORAGE_VERSION } from "@/stores/plan";
import { TERM_STORAGE_KEY } from "@/stores/term";
import { THEME_STORAGE_KEY } from "@/lib/theme";

const fall = ["CSC207H1", "MAT235H1", "CSC236H1", "STA237H1", "PHL245H1"];
const winter = ["CSC209H1", "MAT236H1", "CSC263H1", "MAT246H1", "CSC300H1"];

export function samplePlans() {
  const main = createPlan("Second year", undefined, "demo-main");
  main.pinned = [...fall, ...winter].map((courseCode) => ({
    courseCode,
    sectionCode: fall.includes(courseCode) ? "F" : "S",
    chosen: { LEC: "LEC0101" },
  }));
  const later = createPlan("Later starts", undefined, "demo-later");
  later.variantOf = main.id;
  later.pinned = main.pinned.map((pin) => ({ ...pin, chosen: { LEC: "LEC0201" } }));
  return [main, later];
}

const courses = {
  CSC108H1: 88,
  CSC148H1: 91,
  CSC165H1: 83,
  MAT135H1: 87,
  MAT136H1: 85,
  MAT223H1: 90,
  MAT224H1: 79,
  PSY100H1: null,
  ECO101H1: 81,
  BIO120H1: 84,
};

/** Only ever seed this tab. Never switch the live stores' persistence targets. */
export function prepareDemo(action: "resume" | "reset" | "empty") {
  const storage = window.sessionStorage;
  if (action === "resume" && storage.getItem(PLAN_STORAGE_KEY)) return;
  const save = (key: string, state: unknown, version = 1) =>
    storage.setItem(key, JSON.stringify({ state, version }));
  const empty = action === "empty";
  const plans = empty ? [createPlan("Plan 1")] : samplePlans();
  save(TERM_STORAGE_KEY, { term: "fall", searchBothTerms: false });
  storage.removeItem(ELIGIBILITY_STORAGE_KEY);
  save(BREADTH_STORAGE_KEY, { assignments: {} });
  save(COMPLETED_COURSES_STORAGE_KEY, { courses: empty ? {} : courses }, COMPLETED_COURSES_STORAGE_VERSION);
  save(
    DEGREE_PLAN_STORAGE_KEY,
    {
      selectedPrograms: empty ? [] : ["ASMAJ1689", "ASMAJ1165"],
      manualOverrides: {},
      collapsedClauses: {},
      collapsedPanels: [],
    },
    DEGREE_PLAN_STORAGE_VERSION,
  );
  storage.removeItem(THEME_STORAGE_KEY);
  save(PLAN_STORAGE_KEY, { plans, activePlanId: plans[0]!.id }, PLAN_STORAGE_VERSION);
}
