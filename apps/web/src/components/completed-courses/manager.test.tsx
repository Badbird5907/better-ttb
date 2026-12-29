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

it("requires approval again only for retakes whose saved or proposed mark changed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const store = useCompletedCoursesStore;
  store.setState({ courses: { CSC108H5: 49, CSCA08H3: 40, MAT135H5: 42 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const paste = (text: string) => React.act(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text", text);
    container.querySelector("input")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
  });
  try {
    await React.act(() => root.render(<CompletedCoursesManager />));
    await paste("CSC108H5 72\nCSCA08H3 78\nMAT135H5 75");
    const rows = () => [...container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
    expect(rows()).toHaveLength(3);
    await React.act(() => rows().forEach((row) => row.click()));
    await paste("CSC108H5 91");
    await React.act(() => store.getState().setCourse("MAT135H5", 45));
    expect(rows().filter((row) => row.getAttribute("aria-checked") === "true").map((row) => row.textContent))
      .toEqual([expect.stringContaining("Replace 40% with 78%")]);
    await React.act(() => {
      container.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(store.getState().courses).toEqual({ CSC108H5: 49, CSCA08H3: 78, MAT135H5: 45 });
  } finally {
    await React.act(() => root.unmount());
    container.remove();
  }
});
