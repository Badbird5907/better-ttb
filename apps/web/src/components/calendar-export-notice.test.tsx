// @vitest-environment happy-dom
import { FALL_2026, type Course, type RepetitionTime } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { useCatalogStore } from "@/stores/catalog";
import { createInitialPlanState, DEFAULT_PLAN_SESSIONS, usePlanStore } from "@/stores/plan";
import { PlanMenu } from "./plan-menu";

const downloadText = vi.hoisted(() => vi.fn());
vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/download", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/download")>(),
  downloadText,
}));

// BIOA11H3 F: TTB codes the tutorial as weekly, and only this note says otherwise.
function bioa11(note: string): Course {
  const [first] = csc108Course.sections;
  return {
    ...csc108Course,
    code: "BIOA11H3",
    sectionCode: "F",
    notes: [{ name: "Course Note", type: "COURSE", content: note }],
    sections: [
      {
        ...first!,
        name: "TUT0001",
        teachMethod: "TUT",
        sectionNumber: "0001",
        cancelInd: "N",
        meetingTimes: [
          {
            start: { day: 1, millisofday: 9 * 3_600_000 },
            end: { day: 1, millisofday: 10 * 3_600_000 },
            building: {
              buildingCode: "",
              buildingRoomNumber: "",
              buildingRoomSuffix: "",
              buildingUrl: "",
              buildingName: null,
            },
            sessionCode: FALL_2026,
            repetitionTime: "ONCE_A_WEEK" satisfies RepetitionTime,
          },
        ],
      },
    ],
  };
}

let root: Root;

beforeEach(() => {
  downloadText.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function exportPlanWith(note: string) {
  const body = {
    courses: [bioa11(note)],
    total: 1,
    sessions: DEFAULT_PLAN_SESSIONS,
    scrapedAt: "",
    divisionalEnrolmentIndicators: {},
  };
  // Load through the store: that is where the app reads the course notes.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body))));
  await useCatalogStore.getState().loadCatalog([...DEFAULT_PLAN_SESSIONS]);

  const state = createInitialPlanState("plan");
  state.plans[0]!.pinned = [
    { courseCode: "BIOA11H3", sectionCode: "F", chosen: { TUT: "TUT0001" } },
  ];
  usePlanStore.setState(state);

  await React.act(() => root.render(<PlanMenu />));
  const trigger = document.querySelector("button")!;
  await React.act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((entry) =>
    entry.textContent?.includes("Export calendar"),
  )!;
  await React.act(() => item.click());
}

it("names a class that the calendar file leaves out", async () => {
  await exportPlanWith("Students attend tutorials every other week.");

  expect(downloadText).toHaveBeenCalledOnce();
  expect(downloadText.mock.calls[0]?.[2]).not.toContain("BEGIN:VEVENT");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("BIOA11H3 TUT0001 (fall)");
});

it("stays quiet when every class is in the calendar file", async () => {
  await exportPlanWith("Tutorials start the week of September 14th.");

  expect(downloadText.mock.calls[0]?.[2]).toContain("BEGIN:VEVENT");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
