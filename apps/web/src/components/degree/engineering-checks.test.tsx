// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DegreeProgram, ProgramCatalog } from "@better-ttb/shared";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { readDeviceLibrary, writeDeviceLibrary } from "@/lib/sync/device";
import { addToAccount, EMPTY_LIBRARY, mergeLibraries, normalizeLibrary } from "@/lib/sync/library";
import { useDegreePlanStore } from "@/stores/degree";
import { ProgramCard } from "./program-card";

// The stores capture their storage during module initialization.
vi.hoisted(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
});

it("keeps the checked Engineering requirement through sync, insertion and reordering", async () => {
  const catalog: ProgramCatalog = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../../../public/programs/engineering.json"), "utf8"),
  );
  const id = "AECERCYSE";
  const original = catalog.programs.find((p) => p.id === id)!;
  const updated = structuredClone(original);
  const section = updated.completion!.sections[0]!;
  section.clauses.reverse();
  section.clauses.splice(1, 0, { ...section.clauses[1]!, text: "New requirement", req: null });

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (program: DegreeProgram) => React.act(() => root.render(
    <TooltipProvider>
      <ProgramCard program={program} defaultExpanded graph={null} onOpenCourse={() => {}} />
    </TooltipProvider>,
  ));
  const boxes = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'));
  try {
    useDegreePlanStore.getState().addProgram(id);
    await render(original);
    await React.act(() => boxes()[1]!.click());
    expect(host.textContent).toContain("1/2 requirements checked");
    const local = readDeviceLibrary();
    const remote = normalizeLibrary({ overrides: { [id]: ["0.1"], ASMAJ1165: ["0.1"] } });
    expect(remote.overrides).toEqual({ ASMAJ1165: ["0.1"] });
    const merged = mergeLibraries(EMPTY_LIBRARY, remote, local);
    expect(addToAccount(local, remote).library.overrides).toEqual(merged.overrides);
    await React.act(() => {
      useDegreePlanStore.getState().clearOverrides(id);
      writeDeviceLibrary(normalizeLibrary(JSON.parse(JSON.stringify(merged))));
    });

    await render(updated);
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(host.textContent).toContain("1/3 requirements checked");
    await React.act(() => boxes()[0]!.click());
    expect(readDeviceLibrary().overrides[id]).toBeUndefined();
  } finally {
    await React.act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
