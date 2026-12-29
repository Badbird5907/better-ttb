// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import type { DegreeProgram, ProgramCatalog } from "@better-ttb/shared";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CURRENT_CALENDAR, programInYear } from "@/lib/degree/calendar";
import { resetProgramCatalogCache } from "@/lib/degree/use-programs";
import FirstVisitDialog from "./first-visit-dialog";

vi.mock("@posthog/react", () => ({ usePostHog: () => ({ capture: () => {} }) }));

const publicFile = (path: string) =>
  readFileSync(new URL("../../public" + path, import.meta.url), "utf8");

const engineering: ProgramCatalog = JSON.parse(publicFile("/programs/engineering.json"));
const [template] = engineering.programs;

// UTM publishes Geography as an Arts major (ERMAJ1666) and a Science major
// (ERMAJ2070), and UTSC does the same for International Development Studies.
const geography = ([["Arts", "arts"], ["Science", "science"]] as const).map(([label, degree]): DegreeProgram => ({
  ...template!, id: `AEGEO${label.toUpperCase()}`, code: null, title: `Geography - Major (${label})`,
  name: "Geography", type: "major", degree,
}));

let root: Root;
const option = (id: string) => document.querySelector<HTMLElement>(`[role="option"][data-value="${id}"]`)!;
const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (path: string) => new Response(
    path === "/programs/engineering.json"
      ? JSON.stringify({ ...engineering, programs: [...geography, ...engineering.programs] })
      : publicFile(path),
  ));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await React.act(async () => root.render(
    <FirstVisitDialog source="first_visit" onDismiss={() => {}} returnFocusRef={{ current: null }} />,
  ));
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  document.body.replaceChildren();
  resetProgramCatalogCache();
  vi.unstubAllGlobals();
});

const click = (element: HTMLElement) => React.act(async () => element.click());
const faculty = (code: string) => click(document.querySelector<HTMLElement>(`button[value="${code}"]`)!);
const query = (text: string) => React.act(async () => {
  const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("tells the Arts and Science versions of a program apart, before and after choosing", async () => {
  await faculty("APSC");
  await query("geography");
  expect(option("AEGEOARTS").textContent).toBe("Geography Major · Arts");
  expect(option("AEGEOSCIENCE").textContent).toBe("Geography Major · Science");
  await query("geography science");
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
  await click(option("AEGEOSCIENCE"));
  expect(dialogText()).toContain("Geography · Major · Science");
});

it("keeps the program type for Engineering and the code for Arts & Science", async () => {
  await faculty("APSC");
  await query("ece");
  expect(option("AEELEBASC").textContent).toBe("Electrical Engineering Degree");
  await query("nanoengineering minor");
  expect(option("AEMINNANO").textContent).toBe("Minor in Nanoengineering Minor");
  await click(document.querySelector<HTMLElement>('button[aria-label="Faculty"]')!);
  await faculty("ARTSC");
  await query("cs major");
  expect(option(programInYear("ASMAJ1689", CURRENT_CALENDAR)).textContent).toBe("Computer Science Major ASMAJ1689");
});
