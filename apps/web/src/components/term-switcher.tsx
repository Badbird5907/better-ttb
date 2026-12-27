import { ToggleGroup } from "radix-ui";

import { formatCredits } from "@/lib/credits";
import { TERMS, TERM_LABELS, isTerm } from "@/lib/term";
import { usePlanCredits } from "@/lib/use-active-plan";
import { cn } from "@/lib/utils";
import { useTermStore } from "@/stores/term";

/** App-wide fall/winter switch, with the active plan's credits in each term. */
export function TermSwitcher({ className }: { className?: string }) {
  const term = useTermStore((state) => state.term);
  const setTerm = useTermStore((state) => state.setTerm);
  const credits = usePlanCredits();

  return (
    <ToggleGroup.Root
      type="single"
      value={term}
      // Radix reports "" when the pressed item is clicked again; one term is
      // always active, so that is ignored.
      onValueChange={(value) => {
        if (isTerm(value)) {
          setTerm(value);
        }
      }}
      aria-label="Term"
      className={cn("flex h-8 shrink-0 items-center rounded-md bg-muted p-0.5", className)}
    >
      {TERMS.map((entry) => (
        <ToggleGroup.Item
          key={entry}
          value={entry}
          title={
            credits
              ? `${TERM_LABELS[entry]}: ${formatCredits(credits[entry])} credits`
              : TERM_LABELS[entry]
          }
          className="flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs"
        >
          {TERM_LABELS[entry]}
          {/* Holds its width while the catalog loads, so the header doesn't shift. */}
          <span
            className={cn(
              "hidden text-xs font-normal tabular-nums text-muted-foreground lg:inline",
              !credits && "invisible",
            )}
          >
            {formatCredits(credits?.[entry] ?? 0)}
          </span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
