// @vitest-environment happy-dom
import {
  generate,
  type CandidateTimetable,
  type GenerationResult,
  type RuleConfig,
} from "@better-ttb/generator";
import { FALL_2026, WINTER_2027, type Course, type Section } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { demoCatalog } from "@/lib/demo/catalog";
import { createInitialPlanState, type Plan } from "@/stores/plan";
import {
  GeneratePanelBody,
  candidateKey,
  type GeneratePanelContentProps,
} from "./GeneratePanelContent";

const [base] = demoCatalog([FALL_2026]).courses as [Course];

function wednesday(name: string, hour: number): Section {
  return {
    ...base.sections[0]!,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    linkedMeetingSections: null,
    meetingTimes: [
      {
        ...base.sections[0]!.meetingTimes[0]!,
        start: { day: 3, millisofday: hour * 3_600_000 },
        end: { day: 3, millisofday: (hour + 1) * 3_600_000 },
        sessionCode: WINTER_2027,
      },
    ],
  };
}

function panelFor(sections: Section[]): string {
  const course: Course = { ...base, code: "ESC301H1", sectionCode: "Y", sections };
  const result = generate([{ course }], { rules: [] });
  expect(result.candidates).toHaveLength(1);

  return renderToStaticMarkup(
    <TooltipProvider>
      <GeneratePanelBody
        activePlan={createInitialPlanState("plan").plans[0]!}
        courses={[course]}
        term="winter"
        blockedWindows={[]}
        blockoutMode={false}
        workerState="done"
        workerError={null}
        result={result}
        sort="score"
        sortedCandidates={result.candidates}
        previewKey={null}
        renderLockedChoices={() => null}
        renderRuleEditor={() => null}
        onRun={() => {}}
        onToggleBlockout={() => {}}
        onPreviewCandidate={() => {}}
        onApplyPreview={() => {}}
        onDiscardPreview={() => {}}
        onSaveVariation={() => null}
        onSortChange={() => {}}
      />
    </TooltipProvider>,
  );
}

// ESC301H1 Y: the only lecture and all eight tutorials meet winter Wednesday at 17:00.
it("offers a course that overlaps itself in the official timetable, with a warning", () => {
  const html = panelFor([wednesday("LEC0101", 17), wednesday("TUT0101", 17)]);
  expect(html).toContain("1 option");
  expect(html).toContain("sections of ESC301H1 always overlap each other");
});

it("does not warn when the sections of a course fit together", () => {
  expect(panelFor([wednesday("LEC0101", 17), wednesday("TUT0101", 15)])).not.toContain("overlap");
});

it("shows pairing advice alongside a selectable generated option", () => {
  const html = panelFor([
    wednesday("LEC01", 10),
    { ...wednesday("PRA0001", 13), recommendedPartner: "TUT0001" },
    { ...wednesday("TUT0002", 19), recommendedPartner: "PRA0002" },
  ]);
  expect(html).toContain("1 option");
  expect(html).toContain("recommends pairing PRA0001 with TUT0001 or PRA0002 with TUT0002.");
});

const HOUR = 3_600_000;

function section(name: string, day: 1 | 2 | 3 | 4 | 5, hour: number, extra: Partial<Section> = {}): Section {
  const template = wednesday(name, hour);
  return {
    ...template,
    currentEnrolment: 10,
    maxEnrolment: 30,
    waitlistInd: "N",
    meetingTimes: template.meetingTimes.map((meeting) => ({
      ...meeting,
      start: { ...meeting.start, day },
      end: { ...meeting.end, day },
    })),
    ...extra,
  };
}

function course(code: string, sections: Section[]): Course {
  return { ...base, code, sectionCode: "S", sections, notes: [] };
}

function planFor(courses: Course[], chosen: Record<string, Record<string, string>> = {}): Plan {
  const plan = createInitialPlanState("plan").plans[0]!;
  return {
    ...plan,
    pinned: courses.map(({ code, sectionCode }) => ({
      courseCode: code,
      sectionCode,
      chosen: chosen[code] ?? {},
    })) as Plan["pinned"],
  };
}

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** Holds the preview like the route does, showing the first option to start. */
async function mount(
  courses: Course[],
  result: GenerationResult,
  props: Partial<GeneratePanelContentProps> = {},
) {
  const applied = vi.fn<(candidate: CandidateTimetable | null) => void>();

  function Harness() {
    const [preview, setPreview] = React.useState(result.candidates[0] ?? null);
    return (
      <GeneratePanelBody
        activePlan={planFor(courses)}
        courses={courses}
        term="winter"
        blockedWindows={[]}
        blockoutMode={false}
        workerState="done"
        workerError={null}
        result={result}
        sort="score"
        sortedCandidates={result.candidates}
        previewKey={preview && candidateKey(preview)}
        renderLockedChoices={() => null}
        renderRuleEditor={() => null}
        onRun={() => {}}
        onToggleBlockout={() => {}}
        onPreviewCandidate={setPreview}
        onApplyPreview={() => applied(preview)}
        onDiscardPreview={() => setPreview(null)}
        onSaveVariation={() => "Copy"}
        onSortChange={() => {}}
        {...props}
      />
    );
  }

  await React.act(() => root.render(<Harness />));
  return applied;
}

const options = () => [...host.querySelectorAll<HTMLButtonElement>("[data-option]")];
const pressed = () => options().findIndex((row) => row.getAttribute("aria-pressed") === "true") + 1;
const button = (label: string) => {
  const match = [...host.querySelectorAll("button")].find(
    (entry) => (entry.getAttribute("aria-label") ?? entry.textContent)?.includes(label),
  );
  if (!match) throw new Error(`No button "${label}"`);
  return match;
};
const click = (label: string) => React.act(() => button(label).click());
const sectionNames = (candidate: CandidateTimetable | null | undefined) =>
  candidate?.selections.map((selection) => selection.sectionName);

const threeDays = [
  course("CSC209H1", [section("LEC0101", 1, 10), section("LEC0201", 2, 12), section("LEC0301", 4, 15)]),
];
const lateStart: RuleConfig[] = [
  { id: "early", kind: "earliest-start", mode: "soft", weight: 1, millisofday: 11 * HOUR },
];

it("lists figures only, with a full description for screen readers", async () => {
  await mount(threeDays, generate([{ course: threeDays[0]! }], { term: "winter", rules: [] }));

  expect(options()).toHaveLength(3);
  expect(host.querySelectorAll('[role="grid"], [data-slot="week-grid"]')).toHaveLength(0);
  for (const row of options()) {
    const description = document.getElementById(row.getAttribute("aria-describedby")!)!;
    expect(description.textContent).toMatch(/^1 day on campus, starts \d\d:00\.$/);
    expect(row.textContent).toMatch(/1day\d\d:00start0 minwalking0 minlongest gap/);
    expect(row.textContent).not.toMatch(/Compare|instead of|LEC0/);
  }
});

it("shows waitlists on the row and gives a warning in full only once selected", async () => {
  const warning = "CSC209H1 LEC0101 and MAT246H1 LEC0101 may overlap. Check the dates.";
  const result = generate([{ course: threeDays[0]! }], { term: "winter", rules: [] });
  const waitlisted = [
    course("CSC209H1", threeDays[0]!.sections.map((entry) => ({
      ...entry, currentEnrolment: 30, waitlistInd: "Y", currentWaitlist: 2,
    }))),
  ];
  result.candidates[1]!.possibleConflicts = ["CSC209H1 LEC0101 and MAT246H1 LEC0101"];
  await mount(waitlisted, result);

  const row = options()[1]!;
  const visible = () => [...row.children].filter((child) => !child.classList.contains("sr-only"))
    .map((child) => child.textContent).join(" ");
  expect(visible()).toContain("1 waitlisted");
  expect(visible()).toContain("Check");
  expect(visible()).not.toContain("may overlap");
  expect(document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).toContain(warning);
  expect(host.querySelector('[aria-label="Things to check"]')).toBeNull();
  await React.act(() => row.click());
  expect(host.querySelector('[aria-label="Things to check"]')!.textContent).toBe(warning);
});

it("compares the selected option with the one above, and stays open down the list", async () => {
  const taught = [
    course("CSC209H1", threeDays[0]!.sections.map((entry, index) => ({
      ...entry, instructors: [{ firstName: "Prof", lastName: ["Park", "Vale", "Reid"][index]! }],
    }))),
  ];
  const result = generate([{ course: taught[0]! }], { term: "winter", rules: [] });
  await mount(taught, result);
  // Nothing ranks above the first option.
  expect(host.textContent).not.toContain("Compare with");

  await React.act(() => options()[1]!.click());
  const toggle = button("Compare with option 1");
  expect(toggle.textContent).toContain("1 section change");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector("table")).toBeNull();
  await React.act(() => toggle.click());
  expect(host.querySelector('[aria-label="Trade-offs"]')!.textContent).toMatch(/starts .+ (later|earlier)/);

  const cells = () => [...host.querySelectorAll("table tbody td")].map((cell) => cell.textContent);
  const expected = (index: number) => {
    const name = result.candidates[index]!.selections[0]!.sectionName;
    const { meetingTimes: [meeting], instructors: [teacher] } =
      taught[0]!.sections.find((entry) => entry.name === name)!;
    const hour = meeting!.start.millisofday / HOUR;
    const day = ["", "Mon", "Tue", "Wed", "Thu", "Fri"][meeting!.start.day];
    return `${name}${day} ${hour}:00–${hour + 1}:00Prof ${teacher!.lastName}`;
  };
  expect(host.querySelector("table tbody th")!.textContent).toBe("CSC209H1 LEC");
  expect(cells()).toEqual([expected(0), expected(1)]);

  await React.act(() => options()[2]!.click());
  expect(button("Compare with option 2").getAttribute("aria-expanded")).toBe("true");
  expect(cells()).toEqual([expected(1), expected(2)]);
});

it("previews with the arrow keys and applies the option on screen", async () => {
  const result = generate([{ course: threeDays[0]! }], { term: "winter", rules: [] });
  const applied = await mount(threeDays, result);
  const press = (key: string) =>
    React.act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });

  options()[0]!.focus();
  await press("ArrowDown");
  expect(pressed()).toBe(2);
  expect(document.activeElement).toBe(options()[1]);
  await press("End");
  expect(pressed()).toBe(3);
  await press("ArrowDown");
  expect(pressed()).toBe(3);

  await click("Apply option 3");
  expect(applied).toHaveBeenCalledWith(result.candidates[2]);
});

it("switches to an exact combination and says when a linked section moves too", async () => {
  const link = (number: string) => [{ teachMethod: "LEC", sectionNumber: number }];
  const linked = [
    course("CSC209H1", [
      section("LEC0101", 1, 10, { instructors: [{ firstName: "Alex", lastName: "Park" }] }),
      section("LEC0201", 1, 10, { instructors: [{ firstName: "Morgan", lastName: "Vale" }] }),
      section("TUT0101", 3, 10, { linkedMeetingSections: link("0101") as never }),
      section("TUT0201", 3, 10, { linkedMeetingSections: link("0201") as never }),
    ]),
  ];
  const result = generate([{ course: linked[0]! }], { term: "winter", rules: [] });
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0]!.variantCount).toBe(2);
  const applied = await mount(linked, result);

  expect(host.textContent).toContain("1 of 2");
  await click("CSC209H1 LEC");
  expect(button("LEC0201").textContent).toContain("Morgan Vale");
  expect(button("LEC0201").textContent).toContain("Also switches to TUT0201");
  await React.act(() =>
    [...host.querySelectorAll("button")]
      .find((entry) => entry.textContent?.startsWith("LEC0201"))!
      .click(),
  );

  // Still the same option, now on its other combination.
  expect(pressed()).toBe(1);
  expect(host.textContent).toContain("2 of 2");
  await click("Apply option 1");
  expect(sectionNames(applied.mock.calls[0]![0])).toEqual(["LEC0201", "TUT0201"]);
});

it("shows delivery, topic, week and seat differences for the same time", async () => {
  const early = section("LEC0101", 1, 10, { deliveryModes: [{ mode: "INPER", session: WINTER_2027 }] });
  const late = section("LEC0201", 1, 10, {
    subTitle: "Databases",
    deliveryModes: [{ mode: "SYNC", session: WINTER_2027 }],
    currentEnrolment: 27,
    meetingTimes: early.meetingTimes.map(m => ({ ...m, repetitionTime: "SECOND_AND_FOURTH_WEEK" })),
  });
  const c = course("CSC209H1", [early, late]);
  await mount([c], generate([{ course: c }], { term: "winter", rules: [] }));
  expect(options()).toHaveLength(1);
  await click("CSC209H1 LEC");
  const description = button("LEC0201").textContent;
  expect(description).toContain("Sync online");
  expect(description).toContain("Databases");
  expect(description).toContain("Biweekly (weeks 2 & 4)");
  expect(description).toContain("3 seats left");
});

it("compares starred options side by side and previews from the comparison", async () => {
  await mount(threeDays, generate([{ course: threeDays[0]! }], { term: "winter", rules: [] }));

  await click("Star option 1");
  expect(button("Star another option to compare").disabled).toBe(true);
  await click("Star option 3");
  await click("Compare 2 starred options");

  const table = host.querySelector("table")!;
  expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(2);
  expect(table.textContent).toContain("CSC209H1 LEC");
  await click("Preview option 3");
  expect(button("Apply option 3")).toBeTruthy();
  await click("All options");
  expect(pressed()).toBe(3);
  await click("Compare 2 starred options");
  await click("Remove option 1 from the comparison");
  await click("Remove option 3 from the comparison");
  await click("Star option 1");
  expect(host.querySelector("table")).toBeNull();
  expect(options()).toHaveLength(3);
});

it("breaks the score into what each rule cost", async () => {
  const early = [course("CSC209H1", [section("LEC0101", 1, 9)])];
  const plan = planFor(early);
  plan.prefs = { ...plan.prefs, generator: { ...plan.prefs.generator!, rules: lateStart } };
  await mount(early, generate([{ course: early[0]! }], { term: "winter", rules: lateStart }), {
    activePlan: plan,
  });

  await click("Why it scores 33");
  expect(host.querySelector("dl")!.textContent).toContain("Earliest start");
  expect(host.querySelector("dl")!.textContent).toContain("-67");
});

it("names each clash in a fallback option and suggests a way out", async () => {
  const clashing = [
    course("CSC209H1", [section("LEC0101", 1, 10), section("LEC0201", 2, 10)]),
    course("MAT246H1", [section("LEC0101", 1, 10)]),
  ];
  const result = generate(
    [{ course: clashing[0]!, locked: { LEC: "LEC0101" } }, { course: clashing[1]! }],
    { term: "winter", allowConflicts: true, rules: [] },
  );
  await mount(clashing, result, {
    activePlan: planFor(clashing, { CSC209H1: { LEC: "LEC0101" } }),
  });

  const clashes = host.querySelector('[aria-label="Clashes"]')!;
  expect(clashes.textContent).toContain("CSC209H1 LEC0101 and MAT246H1 LEC0101Mon 10:00–11:00");
  expect(clashes.textContent).toContain("Set CSC209H1 LEC to Auto. LEC0201 avoids this clash.");
  expect(options()[0]!.getAttribute("aria-label")).toContain("1 clash");
  expect(host.textContent).toContain("Applying keeps 1 clash in your plan.");
});

it("tells apart an F and an S offering with the same section names", () => {
  const key = (sectionCode?: "F" | "S") =>
    candidateKey({
      selections: [{ courseCode: "CSC209H1", teachMethod: "LEC", sectionName: "LEC0101", ...(sectionCode && { sectionCode }) }],
    } as CandidateTimetable);
  expect(key("F")).not.toBe(key("S"));
  expect(key()).toBe("CSC209H1:LEC:LEC0101");
});

it("puts results ahead of the controls so they show in a short mobile panel", async () => {
  await mount(threeDays, generate([{ course: threeDays[0]! }], { term: "winter", rules: [] }));
  const follows = options()[0]!.compareDocumentPosition(button("Generate winter timetable"));
  expect(follows & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

// The engine leaves `infeasible` out when it stops early with nothing found.
it("does not call a search that ran out of budget impossible", async () => {
  const onRunFallback = vi.fn();
  const stats = { enumerated: 500_000, pruned: 0, feasible: 0, exhaustive: false };
  await mount(threeDays, { candidates: [], stats }, { onRunFallback });
  expect(host.textContent).toContain("The search stopped before finding a timetable");
  expect(host.textContent).toContain("One may still exist");
  expect(host.textContent).not.toContain("No timetable fits");
  await click("Show options with clashes");
  expect(onRunFallback).toHaveBeenCalledOnce();
});

it("does not offer clashes when a course has no sections to try", async () => {
  const none = [course("CSC209H1", [section("LEC0101", 1, 10, { openLimitInd: "C" })])];
  await mount(none, generate([{ course: none[0]! }], { term: "winter", rules: [] }), {
    onRunFallback: () => {},
  });
  expect(host.textContent).toContain("No selectable sections for CSC209H1");
  expect(host.textContent).not.toContain("Show options with clashes");
});

it("gives the reason when no timetable is possible", async () => {
  await mount(threeDays, {
    candidates: [],
    stats: { enumerated: 4, pruned: 4, feasible: 0, exhaustive: true },
    infeasible: { reason: "CSC209H1 never fits.", conflictingCourses: ["CSC209H1"] },
  });
  expect(host.textContent).toContain("No timetable fits");
  expect(host.textContent).toContain("CSC209H1 never fits.");
  expect(host.textContent).not.toContain("Show options with clashes");
});
