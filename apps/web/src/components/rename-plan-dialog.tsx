import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePlanStore, type Plan } from "@/stores/plan";

export function RenamePlanDialog({
  plan,
  open,
  onOpenChange,
  returnFocusRef,
}: {
  plan: Plan;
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
        <DialogTitle className="text-base">Rename plan</DialogTitle>
        <DialogDescription className="sr-only">
          Choose a new name for {plan.name}.
        </DialogDescription>
        <RenameForm plan={plan} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  // Another tab or a sync can switch the open plan while this is being typed.
  const [planId] = React.useState(plan.id);
  const [name, setName] = React.useState(plan.name);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();

        if (name.trim()) {
          usePlanStore.getState().renamePlan(planId, name);
          onDone();
        }
      }}
    >
      <Input
        aria-label="Plan name"
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!name.trim()}>
          Rename
        </Button>
      </div>
    </form>
  );
}
