import type * as React from "react";

import { CompletedCoursesManager } from "@/components/completed-courses/manager";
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
        className="max-h-[85vh] overflow-y-auto sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>My completed courses</DialogTitle>
          <DialogDescription>
            These courses are highlighted green in prerequisite views. Grade is
            optional and is only used for prerequisites requiring a minimum %.
          </DialogDescription>
        </DialogHeader>

        <CompletedCoursesManager />
      </DialogContent>
    </Dialog>
  );
}
