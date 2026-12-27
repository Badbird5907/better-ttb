import type * as React from "react";

import {
  CompletedCoursesManager,
  CompletedCoursesTotal,
} from "@/components/completed-courses/manager";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The completed-courses editor, opened from the header menu. The dialog is only
 * a shell; everything lives in `CompletedCoursesManager`, which is also embedded
 * on the degree page.
 */
export function CompletedCoursesDialog({
  open,
  onOpenChange,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Focused on close: the dialog has no trigger of its own to go back to. */
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Pinned near the top so the search box stays put as the list below it
        // grows and shrinks.
        className="top-[8dvh] flex max-h-[84dvh] translate-y-0 flex-col sm:max-w-xl"
        onEscapeKeyDown={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("[data-keeps-escape]")
          ) {
            event.preventDefault();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Completed courses</DialogTitle>
          <DialogDescription>
            <CompletedCoursesTotal />{" "}
            <span className="sr-only">
              Used to check prerequisites and degree requirements.
            </span>
          </DialogDescription>
        </DialogHeader>

        <CompletedCoursesManager />
      </DialogContent>
    </Dialog>
  );
}
