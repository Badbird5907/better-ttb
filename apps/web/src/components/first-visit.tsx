import * as React from "react";

import { workspaceStorage } from "@/lib/demo/mode";

export type SetupSource = "first_visit" | "more_menu";

const DISMISSED_KEY = "better-ttb:faculty-setup:v1";
const FirstVisitDialog = React.lazy(() => import("./first-visit-dialog"));

// Wait for the initial storage check as well as the dialog itself. Routes can
// still render and load data while deferring actions that open another dialog.
const Setup = React.createContext<{
  pending: boolean;
  reopen: (trigger: HTMLElement | null) => void;
} | null>(null);
export const useSetupPending = () => React.useContext(Setup)?.pending ?? false;
export const useReopenSetup = () => React.useContext(Setup)?.reopen;

type Write = (action: () => void) => void;
const SetupWrite = React.createContext<Write>((action) => action());
export const useSetupWrite = () => React.useContext(SetupWrite);

export function FirstVisit({ children, skipAutoOpen = false, onPlanCreated }: {
  children?: React.ReactNode;
  skipAutoOpen?: boolean;
  onPlanCreated?: () => void;
}) {
  // A shared plan can be viewed and saved without dismissing setup for future visits.
  const [source, setSource] = React.useState<SetupSource | "closed" | null>(skipAutoOpen ? "closed" : null);
  const [warning, setWarning] = React.useState(false);
  const returnFocusRef = React.useRef<HTMLElement | null>(null);

  function reopen(trigger: HTMLElement | null) {
    returnFocusRef.current = trigger;
    setSource("more_menu");
  }

  React.useEffect(() => {
    if (source !== null) return;
    try {
      setSource(workspaceStorage().getItem(DISMISSED_KEY) === "1" ? "closed" : "first_visit");
    } catch {
      setSource("first_visit");
    }
  }, [source]);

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
    setSource("closed");
    try {
      workspaceStorage().setItem(DISMISSED_KEY, "1");
    } catch {
      setWarning(true);
    }
    if (created) onPlanCreated?.();
  }

  return (
    <Setup.Provider value={{ pending: source !== "closed", reopen }}>
      <SetupWrite.Provider value={write}>
        {children}
        {source && source !== "closed" && (
          <React.Suspense fallback={null}>
            <FirstVisitDialog source={source} onDismiss={dismiss} returnFocusRef={returnFocusRef} />
          </React.Suspense>
        )}
      </SetupWrite.Provider>
      {warning && (
        <div role="alert" className="fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md">
          <span>Browser storage is full or blocked. Some changes may be lost on reload. Free up space or enable storage, then check your settings.</span>
          <button type="button" className="underline" onClick={() => setWarning(false)}>Dismiss</button>
        </div>
      )}
    </Setup.Provider>
  );
}
