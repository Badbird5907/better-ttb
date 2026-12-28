import * as React from "react";

import { workspaceStorage } from "@/lib/demo/mode";

const DISMISSED_KEY = "better-ttb:faculty-setup:v1";
const FirstVisitDialog = React.lazy(() => import("./first-visit-dialog"));

// Wait for the initial storage check as well as the dialog itself. Routes can
// still render and load data while deferring actions that open another dialog.
const SetupPending = React.createContext(false);
export const useSetupPending = () => React.useContext(SetupPending);

type Write = (action: () => void) => void;
const SetupWrite = React.createContext<Write>((action) => action());
export const useSetupWrite = () => React.useContext(SetupWrite);

export function FirstVisit({ children, onPlanCreated }: {
  children?: React.ReactNode;
  onPlanCreated?: () => void;
}) {
  const [open, setOpen] = React.useState<boolean | null>(null);
  const [warning, setWarning] = React.useState(false);

  React.useEffect(() => {
    try {
      setOpen(workspaceStorage().getItem(DISMISSED_KEY) !== "1");
    } catch {
      setOpen(true);
    }
  }, []);

  // Zustand applies each update in memory before attempting its synchronous
  // storage write. Finish the remaining steps without creating a second plan.
  const write: Write = (action) => {
    try {
      action();
    } catch (error) {
      if (!(error instanceof Error) || !["QuotaExceededError", "SecurityError"].includes(error.name)) throw error;
      setWarning(true);
    }
  };

  function dismiss(created = false) {
    setOpen(false);
    try {
      workspaceStorage().setItem(DISMISSED_KEY, "1");
    } catch {
      setWarning(true);
    }
    if (created) onPlanCreated?.();
  }

  return (
    <SetupPending.Provider value={open !== false}>
      <SetupWrite.Provider value={write}>
        {children}
        {open && (
          <React.Suspense fallback={null}>
            <FirstVisitDialog onDismiss={dismiss} />
          </React.Suspense>
        )}
      </SetupWrite.Provider>
      {warning && (
        <div role="alert" className="fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md">
          <span>Browser storage is full or blocked. Some changes may be lost on reload. Free up space or enable storage, then check your settings.</span>
          <button type="button" className="underline" onClick={() => setWarning(false)}>Dismiss</button>
        </div>
      )}
    </SetupPending.Provider>
  );
}
