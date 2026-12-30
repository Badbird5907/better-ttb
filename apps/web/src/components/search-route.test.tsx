// @vitest-environment happy-dom
import { FALL_2026, WINTER_2027 } from "@better-ttb/shared";
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { demoCatalog } from "@/lib/demo/catalog";
import { Route } from "@/routes/index";
import { useCatalogStore } from "@/stores/catalog";
import { createInitialPlanState, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/course/course-detail-sheet", () => ({ CourseDetailSheet: () => null }));
vi.mock("@/lib/use-catalog", () => ({
  useCatalogForPlan: () => {},
  catalogSessionsMatchPlan: () => true,
}));

const catalog = demoCatalog([FALL_2026, WINTER_2027]);
let root: Root;
const buttons = (label: string) => [...document.querySelectorAll("button")].filter(
  (el) => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === label,
);
const click = (el: HTMLElement) => act(() => el.click());
const results = () => document.querySelector('[role="status"]')!.textContent;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(Route, "useSearch").mockReturnValue({});
  usePlanStore.setState({ ...createInitialPlanState("test"), history: {} });
  useTermStore.setState({ term: "fall", faculty: "APSC", searchBothTerms: false });
  useCatalogStore.setState({ status: "ready", catalog });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const Page = Route.options.component as ComponentType;
  await act(() => root.render(<Page />));
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("names the wider search and offers a way out when filters leave no courses", async () => {
  const before = results();
  expect(document.body.textContent).not.toContain("All campuses");
  expect(buttons("Clear filters")).toHaveLength(0);

  await click(buttons("Electives")[0]!);
  const option = [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
    (el) => el.textContent?.startsWith("Natural Science"),
  )!;
  await click(option);
  expect(document.body.textContent).toContain("All campuses");
  expect(document.body.textContent).toContain("No fall courses match.");

  await click(buttons("Clear filters").at(-1)!);
  expect(results()).toBe(before);
  expect(document.body.textContent).not.toContain("All campuses");
  expect(buttons("Clear filters")).toHaveLength(0);
});
