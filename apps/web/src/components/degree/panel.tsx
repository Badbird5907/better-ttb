import { ChevronDown, ChevronRight } from "lucide-react";
import * as React from "react";

import { useDegreePlanStore } from "@/stores/degree";

/** A collapsible card that sits alongside the program cards. */
export function Panel({
  id,
  title,
  summary,
  children,
}: {
  id: string;
  title: string;
  summary?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  const open = useDegreePlanStore((state) => !state.collapsedPanels.includes(id));
  const togglePanel = useDegreePlanStore((state) => state.togglePanel);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section
      id={panelDomId(id)}
      className="scroll-mt-4 rounded-lg border bg-card text-card-foreground shadow-sm"
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => togglePanel(id)}
          className="group flex w-full items-center gap-2 rounded-lg p-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Chevron className="mx-0.5 size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
          <span className="text-sm font-semibold">{title}</span>
          <span className="ml-auto text-right text-xs text-muted-foreground tabular-nums">
            {summary}
          </span>
        </button>
      </h2>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

/**
 * Scrolls to a card and moves focus to its first control, so a keyboard or
 * screen-reader user continues from there instead of from the link they used.
 */
export function jumpTo(id: string, control = "button"): void {
  const target = document.getElementById(id);
  target?.scrollIntoView({ block: "start" });
  target?.querySelector<HTMLElement>(control)?.focus({ preventScroll: true });
}

export function panelDomId(id: string): string {
  return `degree-panel-${id}`;
}
