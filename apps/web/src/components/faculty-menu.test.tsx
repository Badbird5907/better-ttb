// @vitest-environment happy-dom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { useTermStore, type Faculty } from "@/stores/term";
import { BrowseFacultyMenu } from "./faculty-menu";

function ResultsHeader() {
  const [scope, setScope] = React.useState<Faculty>("ARTSC");
  return <BrowseFacultyMenu value={scope} onChange={setScope} />;
}

it("switches the filter bar dropdown across campuses without changing the saved faculty", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await React.act(() => root.render(<ResultsHeader />));
    const trigger = container.querySelector("button")!;
    expect(trigger.querySelector("svg")).toBeTruthy();

    for (const [current, next] of [
      ["Arts & Science", "Engineering"],
      ["Engineering", "UTM"],
      ["UTM", "UTSC"],
      ["UTSC", "Arts & Science"],
    ] as const) {
      expect(trigger.textContent).toContain(current);
      await React.act(() => {
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      });
      const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
      expect(items.find((item) => item.getAttribute("aria-checked") === "true")?.textContent).toBe(current);
      await React.act(() => items.find((item) => item.textContent === next)!.click());
      expect(trigger.textContent).toContain(next);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(useTermStore.getState().faculty).toBe("ARTSC");
    }
  } finally {
    await React.act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
