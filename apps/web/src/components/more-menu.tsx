import { GraduationCap, MoreHorizontal, Share2 } from "lucide-react";
import * as React from "react";

import { CompletedCoursesDialog } from "@/components/completed-courses-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { THEMES, isTheme, type Theme } from "@/lib/theme";
import { useTheme } from "@/lib/use-theme";

const THEME_LABELS: Record<Theme, string> = {
  light: "Light",
  dark: "Dark",
  system: "Match system",
};

/** Settings and rarely used actions that would otherwise crowd the header. */
export function MoreMenu({
  onShare,
  sharing = false,
  triggerRef,
}: {
  onShare?: () => void;
  sharing?: boolean;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const { theme, setTheme } = useTheme();
  const [coursesOpen, setCoursesOpen] = React.useState(false);
  const ownTriggerRef = React.useRef<HTMLButtonElement>(null);
  const buttonRef = triggerRef ?? ownTriggerRef;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={buttonRef} type="button" variant="ghost" size="icon-sm">
            <MoreHorizontal />
            <span className="sr-only">More</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {onShare && (
            <DropdownMenuItem className="md:hidden" disabled={sharing} onSelect={onShare}>
              <Share2 />
              Share plan
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setCoursesOpen(true)}>
            <GraduationCap />
            Completed courses
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Theme
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => {
              if (isTheme(value)) {
                setTheme(value);
              }
            }}
          >
            {THEMES.map((entry) => (
              <DropdownMenuRadioItem key={entry} value={entry}>
                {THEME_LABELS[entry]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Better TTB by Evan Yu
          </p>
        </DropdownMenuContent>
      </DropdownMenu>

      <CompletedCoursesDialog
        open={coursesOpen}
        onOpenChange={setCoursesOpen}
        returnFocusRef={buttonRef}
      />
    </>
  );
}
