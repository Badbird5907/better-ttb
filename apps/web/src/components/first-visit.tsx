import * as React from "react";

import { workspaceStorage } from "@/lib/demo/mode";

const DISMISSED_KEY = "better-ttb:faculty-setup:v1";
const FirstVisitDialog = React.lazy(() => import("./first-visit-dialog"));

export function FirstVisit({ onPlanCreated }: { onPlanCreated?: () => void }) {
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      setOpen(workspaceStorage().getItem(DISMISSED_KEY) !== "1");
    } catch {
      setOpen(true);
    }
  }, []);

  function dismiss(created = false) {
    setOpen(false);
    try {
      workspaceStorage().setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage may be blocked. Keep the dialog closed for this tab's lifetime.
    }
    if (created) onPlanCreated?.();
  }

  return open ? (
    <React.Suspense fallback={null}>
      <FirstVisitDialog onDismiss={dismiss} />
    </React.Suspense>
  ) : null;
}
