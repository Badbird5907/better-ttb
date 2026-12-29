// @vitest-environment happy-dom
import { FALL_2026, WINTER_2027, type Course, type Section } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { useDegreePlanStore } from "@/stores/degree";
import { activePlanFromState, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import { ElectiveFinder } from "./elective-finder";

vi.mock("@/lib/demo/mode", () => ({
  workspaceStorage: () => ({ getItem: () => null, setItem: () => {} }),
}));

function section(name: string, hour: number): Section {
  const lecture = csc108Course.sections[0]!;
  return {
    ...lecture,
    name,
    sectionNumber: name.slice(3),
    teachMethod: name.slice(0, 3),
    linkedMeetingSections: [],
    meetingTimes: [{
      ...lecture.meetingTimes[0]!,
      start: { day: 1, millisofday: hour * 3_600_000 },
      end: { day: 1, millisofday: (hour + 1) * 3_600_000 },
    }],
  };
}

function elective(code: string, ...sections: Section[]): Course {
  return {
    ...csc108Course,
    code,
    name: code + " title",
    sections,
    breadths: [{ org: { code: "APSC" }, breadthTypes: [{ kind: "ELECTIVE", code: "HSS" }] }],
  };
}

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function openFinder(courses: Course[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useTermStore.setState({ term: "fall", faculty: "APSC" });
  useCatalogStore.setState({
    status: "ready",
    catalog: { courses, sessions: [], total: courses.length, scrapedAt: "" },
  });
  root = createRoot(document.body.appendChild(container));
  await React.act(() => root.render(<ElectiveFinder />));
  await React.act(() => container.querySelector<HTMLElement>('[aria-label="Find electives that fit"]')!.click());
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

function compatibleSections(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll("select")).find(
    (select) => select.getAttribute("aria-label") === "Compatible sections",
  )!;
}

afterEach(async () => {
  await React.act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  resetProgramCatalogCache();
  usePlanStore.setState(usePlanStore.getInitialState());
  useDegreePlanStore.setState(useDegreePlanStore.getInitialState());
  useTermStore.setState(useTermStore.getInitialState());
  useCatalogStore.setState(useCatalogStore.getInitialState());
});

it("previews both faculties and saves the selected combination without changing any original choices", async () => {
  const core = elective("APS100H1", section("LEC0101", 9), section("TUT0101", 11));
  const arts = elective("HIS100H1", section("LEC0101", 9), section("LEC0201", 10),
    section("LEC0301", 12), section("TUT0101", 13));
  const engineering = {
    ...elective("MIE100H1", section("LEC0101", 15)),
    faculty: { code: "APSC", name: "Engineering" },
  };
  usePlanStore.getState().choose(core.code, "F", "LEC", "LEC0101");
  const original = structuredClone(activePlanFromState(usePlanStore.getState()));
  const dialog = await openFinder([
    core, arts, engineering,
    elective("BAD100H1", section("LEC0101", 9)),
    { ...engineering, code: "WIN100H1", sectionCode: "S" },
  ]);

  expect(dialog.textContent).toContain("Auto");
  expect(dialog.textContent).toContain("HIS100H1");
  expect(dialog.textContent).toContain("MIE100H1");
  expect(dialog.textContent).not.toMatch(/BAD100H1|WIN100H1|APS100H1 title/);
  const options = compatibleSections(dialog);
  expect(Array.from(options.options, (o) => o.textContent)).toEqual([
    "LEC0201 + TUT0101", "LEC0301 + TUT0101",
  ]);
  await React.act(() => {
    options.value = "1";
    options.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(dialog.textContent).toContain("Mon 12:00–13:00");
  expect(usePlanStore.getState().plans).toEqual([original]);
  const add = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent?.includes("Add as new variation"));
  await React.act(() => add!.click());
  const state = usePlanStore.getState();
  expect(state.plans).toHaveLength(2);
  expect(state.plans[0]).toEqual(original);
  expect(activePlanFromState(state)).toMatchObject({
    variantOf: original.id,
    pinned: [...original.pinned, {
      courseCode: arts.code, sectionCode: "F", chosen: { LEC: "LEC0301", TUT: "TUT0101" },
    }],
  });
});

it("explains an empty timetable and limits program options to selected Engineering programs", async () => {
  useDegreePlanStore.setState({ selectedPrograms: ["AEMECBASC", "ASMAJ1234"] });
  function program(id: string, code: string) {
    return { id, name: id, completion: { sections: [{
      label: "Elective options", clauses: [{ courses: [code], text: code }],
    }] } };
  }
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    version: 1, programs: [program("AEMECBASC", "MIE300H1"), program("AECIVBASC", "CIV300H1")],
  })));
  const dialog = await openFinder(["MIE300H1", "CIV300H1"].map((code) => ({
    ...elective(code, section("LEC0101", 10)), breadths: [],
  })));
  expect(dialog.textContent).toContain("No sections chosen");
  expect(dialog.textContent).toContain("MIE300H1");
  expect(dialog.textContent).not.toContain("CIV300H1");
});

it("previews the same full-year section in both terms without switching the timetable", async () => {
  const lecture = section("LEC0101", 9);
  lecture.meetingTimes.push({ ...section("LEC0101", 15).meetingTimes[0]!, sessionCode: WINTER_2027 });
  const dialog = await openFinder([{ ...elective("HIS200Y1", lecture), sectionCode: "Y" }]);
  expect(dialog.textContent).toContain("Mon 09:00–10:00");
  const winter = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Winter");
  await React.act(() => winter!.click());
  expect(dialog.textContent).toContain("Mon 15:00–16:00");
  expect(useTermStore.getState().term).toBe("fall");
});

it("labels an asynchronous fall separately from a timed winter in the preview", async () => {
  const lecture = section("LEC0101", 15);
  lecture.meetingTimes[0]!.sessionCode = WINTER_2027;
  lecture.deliveryModes = [
    { session: FALL_2026, mode: "ASYNC" },
    { session: WINTER_2027, mode: "INPER" },
  ];
  const dialog = await openFinder([{ ...elective("HIS200Y1", lecture), sectionCode: "Y" }]);
  expect(dialog.textContent).toContain("Asynchronous");
  const winter = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Winter");
  await React.act(() => winter!.click());
  expect(dialog.textContent).toContain("Mon 15:00–16:00");
  expect(dialog.textContent).not.toContain("Asynchronous");
});

it("tells sections with different topics apart in the picker", async () => {
  // ENG378H1 F "Special Topics"
  const topics = elective(
    "ENG378H1",
    { ...section("LEC0101", 9), subTitle: "Poetry of W.B. Yeats" },
    { ...section("LEC0201", 9), subTitle: "Contemporary Dystopian Fiction" },
  );
  const dialog = await openFinder([topics]);
  expect(Array.from(compatibleSections(dialog).options, (o) => o.textContent)).toEqual([
    "LEC0101 · Poetry of W.B. Yeats",
    "LEC0201 · Contemporary Dystopian Fiction",
  ]);
  expect(dialog.textContent).not.toContain("always overlap");
});

// MIE410H1 F: its only practical and only tutorial share an hour, and 17 students take both.
it("offers an elective that overlaps itself in the official timetable, with a warning", async () => {
  const dialog = await openFinder([
    elective("MIE410H1", section("LEC0101", 9), section("PRA0101", 13), section("TUT0101", 13)),
  ]);
  expect(dialog.textContent).toContain("MIE410H1 title");
  expect(dialog.textContent).toContain("sections of MIE410H1 always overlap each other");
});
