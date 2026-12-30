// @vitest-environment happy-dom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useBreadthStore } from "@/stores/breadth";
import { useCatalogStore } from "@/stores/catalog";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { CampusCredits, CampusJumpChip } from "./campus-credits";

vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({ getItem: () => null, setItem: () => {} }),
}));

const dts201 = {
  ...csc108Course,
  code: "DTS201H5",
  faculty: { code: "ERIN", name: "University of Toronto Mississauga" },
  breadths: [],
  cmCourseInfo: {
    ...csc108Course.cmCourseInfo!,
    distributionRequirements: ["Humanities", "Social Science"],
  },
};

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(container));
});

afterEach(async () => {
  await React.act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  useBreadthStore.setState(useBreadthStore.getInitialState());
  useCompletedCoursesStore.setState(useCompletedCoursesStore.getInitialState());
  useCatalogStore.setState(useCatalogStore.getInitialState());
});

const picker = (code: string) =>
  container.querySelector<HTMLElement>(`[aria-label="UTM category for ${code}"]`);

async function press(element: HTMLElement, key: string) {
  await React.act(() => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
}

it("uses the calendar for unoffered courses and still asks about dual and retired courses", async () => {
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses: [dts201], sessions: [], total: 1, scrapedAt: "" },
  });
  useCompletedCoursesStore.setState({ courses: { DTS201H5: null, ITA499H5: null, WRI203H5: null } });
  await React.act(() => root.render(<CampusCredits faculty="ERIN" />));

  expect(container.textContent).toContain("Listed in more than one category.");
  expect(container.textContent).toContain("Missing from this year’s timetable.");
  expect(container.textContent).toContain("0/3 categories met · 2 not counted yet");
  expect(picker("WRI203H5")?.textContent).toBe("Choose a category");
  expect(picker("ITA499H5")).toBeNull();
  expect(container.textContent).toContain("Humanities0.5 / 1.0 crITA499H5");

  await press(picker("DTS201H5")!, "Enter");
  const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
  expect(options.map((option) => option.textContent)).toEqual(["Humanities", "Social Science", "No category"]);
  await press(options[1]!, "Enter");

  expect(picker("DTS201H5")?.textContent).toBe("Social Science");
  expect(container.textContent).toMatch(/Social Science0\.5 \/ 1\.0 cr/);
  expect(container.textContent).toContain("1 not counted yet");

  await React.act(() => useCompletedCoursesStore.getState().setCourse("DTS201H5", 49));
  expect(container.textContent).not.toContain("DTS201H5");
  expect(container.textContent).toContain("Social Science0.0 / 1.0 cr");
  await React.act(() => useCompletedCoursesStore.getState().setCourse("DTS201H5", 72));
  expect(picker("DTS201H5")?.textContent).toBe("Social Science");
  expect(container.textContent).toContain("Social Science0.5 / 1.0 cr");
});

it.each([["ERIN", "ITA499H5"], ["SCAR", "PSYA01H3"]] as const)(
  "counts passes but excludes failed attempts from %s credit",
  async (faculty, code) => {
    useCatalogStore.setState({
      status: "ready",
      catalog: { courses: [dts201], sessions: [], total: 1, scrapedAt: "" },
    });
    useCompletedCoursesStore.setState({ courses: { [code]: 49, DTS201H5: 49 } });
    await React.act(() => root.render(<CampusCredits faculty={faculty} />));
    expect(container.textContent).not.toContain(code);
    expect(container.textContent).not.toContain("DTS201H5");
    expect(container.textContent).not.toContain("0.5 /");
    for (const grade of [50, null]) {
      await React.act(() => useCompletedCoursesStore.setState({ courses: { [code]: grade } }));
      expect(container.textContent).toContain(code);
      expect(container.textContent).toContain("0.5 /");
    }
  },
);

it("names each progress bar and jumps to the panel from the summary chip", async () => {
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses: [dts201], sessions: [], total: 1, scrapedAt: "" },
  });
  useCompletedCoursesStore.setState({ courses: { PSYA01H3: 80 } });
  await React.act(() => root.render(
    <><CampusJumpChip faculty="SCAR" /><CampusCredits faculty="SCAR" /></>,
  ));
  const bars = [...container.querySelectorAll('[role="progressbar"]')];
  expect(bars).toHaveLength(5);
  expect(bars.filter((bar) => bar.getAttribute("aria-valuenow") === "100")).toHaveLength(1);
  expect(bars.every((bar) => bar.getAttribute("aria-label"))).toBe(true);

  const chip = container.querySelector("button")!;
  expect(chip.textContent).toBe("UTSC breadth1/5 categories met");
  await React.act(() => chip.click());
  expect(document.activeElement?.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement?.textContent).toContain("UTSC breadth");
});

it("waits for the timetable before asking about any course", async () => {
  useCompletedCoursesStore.setState({ courses: { DTS201H5: null } });
  await React.act(() => root.render(<CampusCredits faculty="ERIN" />));
  expect(container.textContent).toBe("");
});

it("shows the current calendar category alongside an editable saved answer", async () => {
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses: [dts201], sessions: [], total: 1, scrapedAt: "" },
  });
  useCompletedCoursesStore.setState({ courses: { ITA499H5: null } });
  useBreadthStore.setState({ assignments: { "ERIN:ITA499H5": 0 } });
  await React.act(() => root.render(<CampusCredits faculty="ERIN" />));

  expect(container.textContent).toContain("The current calendar lists Humanities.");
  expect(picker("ITA499H5")?.textContent).toBe("No category");
  expect(container.textContent).toContain("Humanities0.0 / 1.0 cr");
  await press(picker("ITA499H5")!, "Enter");
  await press(document.querySelector<HTMLElement>('[role="option"]')!, "Enter");
  expect(container.textContent).toContain("Humanities0.5 / 1.0 crITA499H5");
});
