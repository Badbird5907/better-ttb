// @vitest-environment happy-dom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { CompletedCoursesManager } from "./manager";

vi.mock("@/lib/use-catalog", () => ({ useCatalogForSessions() {} }));

afterEach(() => {
  vi.unstubAllGlobals();
  useCompletedCoursesStore.getState().clearAll();
});

async function renderManager() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const paste = (text: string) => React.act(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text", text);
    container.querySelector("input")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
  });
  await React.act(() => root.render(<CompletedCoursesManager />));
  const confirm = () => [...container.querySelectorAll("button")].find((b) => /^(Add|Replace|Save) [^%]*$/.test(b.textContent!));
  const cleanup = async () => {
    await React.act(() => root.unmount());
    container.remove();
  };
  return { container, paste, confirm, cleanup };
}

it("counts both courses and grades in a mixed import", async () => {
  useCompletedCoursesStore.setState({ courses: { CSC108H5: null } });
  const { paste, confirm, container, cleanup } = await renderManager();
  try {
    await paste("CSC108H5 72\nMAT135H5 75");
    expect(confirm()?.textContent).toBe("Save 2 changes");
    await React.act(() => confirm()!.click());
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Added 1 course. Added 1 grade.");
  } finally {
    await cleanup();
  }
});

it("requires approval again only for retakes whose saved or proposed mark changed", async () => {
  const store = useCompletedCoursesStore;
  store.setState({ courses: { CSC108H5: 49, CSCA08H3: 40, MAT135H5: 42 } });
  const { container, paste, confirm, cleanup } = await renderManager();
  try {
    await paste("CSC108H5 72\nCSCA08H3 78\nMAT135H5 75");
    const rows = () => [...container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
    expect(rows()).toHaveLength(3);
    expect(container.textContent).toContain("Tick it to replace that grade.");
    expect(confirm()?.textContent).toBe("Add selected");
    expect(confirm()?.disabled).toBe(true);
    await React.act(() => rows().forEach((row) => row.click()));
    await paste("CSC108H5 91");
    await React.act(() => store.getState().setCourse("MAT135H5", 45));
    expect(rows().filter((row) => row.getAttribute("aria-checked") === "true").map((row) => row.textContent))
      .toEqual([expect.stringContaining("Replace 40% with 78%")]);
    expect(confirm()?.textContent).toBe("Replace 1 grade");
    await React.act(() => {
      container.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(store.getState().courses).toEqual({ CSC108H5: 49, CSCA08H3: 78, MAT135H5: 45 });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Replaced 1 grade.");
  } finally {
    await cleanup();
  }
});
