// @vitest-environment happy-dom
import { FALL_2026, WINTER_2027, type Course, type Section } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { rememberAdded, setNoMinor } from "@/lib/degree/elective-prefs";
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

async function openFinder(courses: Course[], { askMinor = false } = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useTermStore.setState({ term: "fall", faculty: "APSC" });
  const { activePlanId, updatePlanPrefs } = usePlanStore.getState();
  if (!askMinor) updatePlanPrefs(activePlanId, setNoMinor(true));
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
  usePlanStore.getState().updatePlanPrefs(usePlanStore.getState().activePlanId, setNoMinor(true));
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
  await vi.waitFor(() => expect(dialog.textContent).toContain("MIE300H1"));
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
  expect(dialog.textContent).toContain("Its own sections always overlap");
});

function button(dialog: HTMLElement, name: string) {
  return Array.from(dialog.querySelectorAll("button")).find((b) =>
    b.getAttribute("aria-label") === name || b.textContent?.trim() === name)!;
}

async function press(dialog: HTMLElement, name: string) {
  await React.act(() => button(dialog, name).click());
}

async function searchFor(dialog: HTMLElement, label: string, text: string) {
  const input = Array.from(dialog.querySelectorAll("input")).find((i) => i.getAttribute("aria-label") === label)!;
  await React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const pinnedCodes = () => activePlanFromState(usePlanStore.getState()).pinned.map((pin) => pin.courseCode);

const business = {
  id: "AEMINBUS", name: "Minor in Engineering Business", title: "", type: "minor", code: "AEMINBUS",
  degree: null, sections: [], courseCodes: [], url: "https://example.com", enrolmentRawHtml: null,
  completion: { rawHtml: "", totalCredits: 3, sections: [{ label: "Course requirements", credits: null, clauses: [
    { text: "JRE300H1", req: { kind: "course", code: "JRE300H1" }, credits: 0.5, courses: ["JRE300H1"], advisory: false, index: null },
  ] }] },
};
const communication = {
  ...business, id: "AECERCOM", code: "AECERCOM", type: "certificate", name: "Certificate in Communication",
  completion: { rawHtml: "", totalCredits: 1.5, sections: [] },
};

function stubPrograms(...programs: object[]) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ version: 1, programs })));
}

it("asks about a minor first, and remembers a skip for the plan", async () => {
  stubPrograms(business, communication);
  const dialog = await openFinder([elective("HIS100H1", section("LEC0101", 10))], { askMinor: true });
  await vi.waitFor(() => expect(dialog.textContent).toContain("Certificate in Communication"));
  expect(dialog.textContent).not.toContain("HIS100H1");
  await press(dialog, "Skip, no minor");
  expect(dialog.textContent).toContain("HIS100H1");
  expect(activePlanFromState(usePlanStore.getState()).prefs.electives).toMatchObject({ noMinor: true });
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual([]);
});

it("adds a minor to the degree plan, offers its courses, and never drops another minor", async () => {
  useDegreePlanStore.setState({ selectedPrograms: ["AECERCOM"] });
  stubPrograms(business, communication);
  const minor = { ...elective("MIE354H1", section("LEC0101", 10)), breadths: [] };
  const dialog = await openFinder([minor, elective("HIS100H1", section("LEC0101", 10))]);
  await vi.waitFor(() => expect(button(dialog, "Change minor")).toBeTruthy());
  expect(dialog.textContent).not.toContain("MIE354H1");
  await press(dialog, "Change minor");
  await searchFor(dialog, "Search minors and certificates", "business");
  await press(dialog, "Add Minor in Engineering Business");
  await press(dialog, "See electives");
  expect(useDegreePlanStore.getState().selectedPrograms).toEqual(["AECERCOM", "AEMINBUS"]);
  expect(dialog.textContent).toContain("MIE354H1 title");
  expect(dialog.textContent).not.toContain("HIS100H1");
  expect(dialog.textContent).toContain("Conditions for Minor in Engineering Business");
  await searchFor(dialog, "Search electives by code or title", "APS 511");
  expect(dialog.textContent).toContain("Listed for Minor in Engineering Business, but missing from this catalogue");
  expect(dialog.textContent).toContain("Check the Faculty list");
  expect(button(dialog, "Add to my plan")).toBeUndefined();
});

it("adds a course to the plan and removes it again without touching other pins", async () => {
  usePlanStore.getState().choose("APS100H1", "F", "LEC", "LEC0101");
  const dialog = await openFinder([
    elective("APS100H1", section("LEC0101", 9)), elective("HIS100H1", section("LEC0101", 10)),
  ]);
  await press(dialog, "Add to my plan");
  expect(pinnedCodes()).toEqual(["APS100H1", "HIS100H1"]);
  expect(button(dialog, "Remove APS100H1 from my plan")).toBeUndefined();
  await press(dialog, "Remove HIS100H1 from my plan");
  expect(pinnedCodes()).toEqual(["APS100H1"]);
});

it("explains why courses can't be added instead of hiding them", async () => {
  usePlanStore.getState().choose("APS100H1", "F", "LEC", "LEC0101");
  const tba = section("LEC0101", 10);
  tba.meetingTimes = [];
  tba.deliveryModes = [{ session: FALL_2026, mode: "INPER" }];
  const dialog = await openFinder([
    elective("APS100H1", section("LEC0101", 9)),
    elective("HIS100H1", section("LEC0101", 9)),
    elective("HIS200H1", tba),
    { ...elective("HIS300H1", section("LEC0101", 10)), sectionCode: "S" },
    { ...elective("HIS400H1", section("LEC0101", 10)), breadths: [] },
  ]);
  expect(dialog.textContent).not.toContain("HIS100H1");
  await press(dialog, "Show 4 that can’t be added now");
  for (const text of ["Conflicts with your timetable", "Times not announced yet", "Only offered in Winter", "Already in your plan"]) {
    expect(dialog.textContent).toContain(text);
  }
  // A free elective can be off every list. Words match in any order.
  await searchFor(dialog, "Search electives by code or title", "title his 400");
  expect(dialog.textContent).toContain("HIS400H1");
  expect(dialog.textContent).toContain("Not on an elective list");
});

it("lists electives for other campuses without an automatic picker", async () => {
  const dialog = await openFinder([
    { ...elective("ANT101H5", section("LEC0101", 10)), breadths: [], faculty: { code: "ERIN", name: "UTM" } },
    elective("HIS100H1", section("LEC0101", 10)),
  ]);
  await React.act(() => useTermStore.setState({ faculty: "ERIN" }));
  expect(dialog.textContent).toContain("ANT101H5");
  expect(dialog.textContent).not.toContain("HIS100H1");
  expect(button(dialog, "Suggest for me")).toBeUndefined();
});

it("suggests only after a click, and drops suggestions when the plan changes", async () => {
  useDegreePlanStore.setState({ selectedPrograms: ["AEMINBUS"] });
  stubPrograms(business);
  const dialog = await openFinder([elective("JRE300H1", { ...section("LEC0101", 10), currentEnrolment: 0, maxEnrolment: 50, enrolmentInd: "", enrolmentControls: [] })]);
  await vi.waitFor(() => expect(button(dialog, "Change minor")).toBeTruthy());
  await press(dialog, "Suggest for me");
  await press(dialog, "Suggest electives");
  expect(dialog.textContent).toContain("Required course JRE300H1");
  expect(pinnedCodes()).toEqual([]);

  await React.act(() => usePlanStore.getState().pin("APS100H1", "F"));
  expect(dialog.textContent).toContain("Your plan changed");
  expect(button(dialog, "Add it to my plan")).toBeUndefined();

  await press(dialog, "Suggest electives");
  await press(dialog, "Add it to my plan");
  expect(pinnedCodes()).toEqual(["APS100H1", "JRE300H1"]);
  await press(dialog, "Remove JRE300H1 from my plan");
  await press(dialog, "Suggest electives");
  expect(dialog.querySelector('[aria-label="Suggested electives"]')).toBeNull();
  await press(dialog, "Allow JRE300H1 again");
  await press(dialog, "Suggest again");
  expect(dialog.querySelector('[aria-label="Suggested electives"]')?.textContent).toContain("JRE300H1");
});

it("only offers to remove the exact offerings it added", async () => {
  const { pin, updatePlanPrefs, activePlanId } = usePlanStore.getState();
  pin("APS100H1", "F");
  pin("HIS100H1", "F");
  pin("HIS100H1", "S");
  updatePlanPrefs(activePlanId, rememberAdded(["HIS100H1:F"]));
  const dialog = await openFinder([
    elective("APS100H1", section("LEC0101", 9)),
    elective("HIS100H1", section("LEC0101", 10)),
    { ...elective("HIS100H1", section("LEC0101", 10)), sectionCode: "S" },
  ]);
  const removals = () => Array.from(dialog.querySelectorAll('[aria-label="Elective preview"] button'))
    .filter((b) => b.textContent?.includes("Remove"));

  await searchFor(dialog, "Search electives by code or title", "APS100H1");
  expect(dialog.textContent).toContain("Already in your plan");
  expect(removals()).toHaveLength(0);

  await searchFor(dialog, "Search electives by code or title", "HIS100H1");
  expect(removals().map((b) => b.textContent)).toEqual([expect.stringContaining("Fall")]);
  await React.act(() => (removals()[0] as HTMLElement).click());
  expect(activePlanFromState(usePlanStore.getState()).pinned.map((p) => `${p.courseCode}:${p.sectionCode}`))
    .toEqual(["APS100H1:F", "HIS100H1:S"]);
  expect(removals()).toHaveLength(0);
});

it("keeps suggestions short, and swaps or removes them without losing focus", async () => {
  useDegreePlanStore.setState({ selectedPrograms: ["AEMINBUS"] });
  const clause = business.completion.sections[0]!.clauses[0]!;
  const codes = ["JRE300H1", "JRE410H1", "JRE420H1"];
  stubPrograms({ ...business, completion: { ...business.completion, sections: [{
    label: "Course requirements", credits: null, clauses: codes.map((code) => ({
      ...clause, text: code, req: { kind: "course", code }, courses: [code],
    })),
  }] } });
  const dialog = await openFinder(codes.map((code, i) => elective(code, {
    ...section("LEC0101", 10 + i), currentEnrolment: 0, maxEnrolment: 50, enrolmentInd: "", enrolmentControls: [],
  })));
  await vi.waitFor(() => expect(button(dialog, "Change minor")).toBeTruthy());
  await press(dialog, "Suggest for me");
  const count = Array.from(dialog.querySelectorAll("select")).find((s) => s.textContent?.includes("What’s needed"))!;
  await React.act(() => {
    count.value = "2";
    count.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await press(dialog, "Suggest electives");
  const rows = () => Array.from(dialog.querySelectorAll('[aria-label="Suggested electives"] > li'), (row) => row.textContent);
  expect(rows()).toEqual([expect.stringContaining("JRE300H1"), expect.stringContaining("JRE410H1")]);
  // The credit caveats wait behind one line until asked for.
  const checks = Array.from(dialog.querySelectorAll("details")).find((d) => d.textContent?.includes("Things to check"))!;
  expect(checks.open).toBe(false);
  expect(checks.textContent).toContain("Your course history is unconfirmed");
  expect(dialog.textContent).toContain("confirm credit with your department");

  button(dialog, "Swap JRE300H1").focus();
  await press(dialog, "Swap JRE300H1");
  expect(rows()).toEqual([expect.stringContaining("JRE420H1"), expect.stringContaining("JRE410H1")]);
  expect(dialog.textContent).toContain("Swapped JRE300H1 for JRE420H1.");
  expect(document.activeElement).toBe(button(dialog, "Swap JRE420H1"));

  await press(dialog, "Remove suggestion JRE420H1");
  expect(rows()).toEqual([expect.stringContaining("JRE410H1")]);
  await press(dialog, "Add it to my plan");
  expect(pinnedCodes()).toEqual(["JRE410H1"]);
});
