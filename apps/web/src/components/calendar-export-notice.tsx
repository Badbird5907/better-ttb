import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

/** Calendar apps rarely show a file's own description, so say here what it lacks. */
export function CalendarExportNotice({
  omissions,
  open,
  onOpenChange,
  returnFocusRef,
}: {
  omissions: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Focused on close: the dialog has no trigger of its own to go back to. */
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-4 sm:max-w-sm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogTitle className="text-base">Some classes are not in the calendar file</DialogTitle>
        <DialogDescription asChild>
          <div className="space-y-2">
            {omissions.map((omission) => (
              <p key={omission}>{omission}</p>
            ))}
          </div>
        </DialogDescription>
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            OK
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
