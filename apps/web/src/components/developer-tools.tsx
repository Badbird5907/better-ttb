import { useLocation, useNavigate } from "@tanstack/react-router";
import { EyeOff, RotateCcw, FilePlus2, Wrench, X } from "lucide-react";
import * as React from "react";

import { DEMO_KEY, DEMO_MODE, TOOLS_KEY, konamiListener, tabFlag } from "@/lib/demo/mode";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";

export function DeveloperTools() {
  const navigate = useNavigate();
  const requested = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get("devtools") === "1",
  });
  const [visible, setVisible] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    function unlock() {
      setVisible(true);
      try {
        sessionStorage.setItem(TOOLS_KEY, "1");
      } catch {
        // The wrench still works for this page if storage is unavailable.
      }
    }
    if (requested) unlock();
    else if (DEMO_MODE || tabFlag(TOOLS_KEY)) setVisible(true);
    const listen = konamiListener(unlock);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, [requested]);

  async function switchWorkspace(action: "resume" | "reset" | "empty" | "exit") {
    setBusy(true);
    setError(false);
    try {
      if (action === "exit") {
        sessionStorage.removeItem(DEMO_KEY);
      } else {
        const { prepareDemo } = await import("@/lib/demo/workspace");
        prepareDemo(action);
        sessionStorage.setItem(DEMO_KEY, "1");
      }
      // Drop transient course/program deep links when changing workspaces.
      const url = new URL(window.location.href);
      url.search = "";
      url.hash = "";
      if (url.pathname === "/tree" && (action === "resume" || action === "reset")) {
        url.searchParams.set("course", "CSC263H1");
      }
      window.location.replace(url.href);
    } catch {
      setBusy(false);
      setError(true);
    }
  }

  if (!visible) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={DEMO_MODE ? "Developer tools, Demo Mode active" : "Developer tools"}
          title="Developer tools"
          className="fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-neutral-800 px-3 text-white shadow-lg ring-1 ring-white/15 transition-colors hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:bottom-4 print:hidden"
        >
          {DEMO_MODE && (
            <span className="flex items-center gap-1.5 pl-0.5 text-xs font-medium">
              <span className="size-1.5 rounded-full bg-amber-300" />
              Demo
            </span>
          )}
          <Wrench className="size-5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={10}
        collisionPadding={12}
        aria-label="Developer tools"
        className="max-h-[var(--radix-popover-content-available-height)] w-76 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl p-0 shadow-xl"
      >
        <div className="flex items-center justify-between border-b py-2 pr-2 pl-4">
          <h2 className="text-sm font-semibold">Developer tools</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setOpen(false)}>
            <X />
          </Button>
        </div>
        <div className="space-y-1.5 p-4">
          <label className="flex items-center justify-between gap-2 text-sm font-medium">
            Demo Mode
            <Switch
              checked={DEMO_MODE}
              disabled={busy}
              onCheckedChange={(checked) => void switchWorkspace(checked ? "resume" : "exit")}
            />
          </label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {DEMO_MODE
              ? "Using sample data in this tab. Sync and sharing are off. Switch off to return to your plans."
              : "Try sample plans, grades and courses in this tab. Your own data stays untouched."}
          </p>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              Couldn’t switch workspaces. Check your connection and browser storage.
            </p>
          )}
        </div>
        <div className="border-t p-1.5">
          {DEMO_MODE ? (
            <>
              <Button
                disabled={busy}
                className="w-full justify-start"
                variant="ghost"
                size="sm"
                onClick={() => void switchWorkspace("reset")}
              >
                <RotateCcw /> Reset demo data
              </Button>
              <Button
                disabled={busy}
                className="w-full justify-start"
                variant="ghost"
                size="sm"
                onClick={() => void switchWorkspace("empty")}
              >
                <FilePlus2 /> Start with an empty demo
              </Button>
            </>
          ) : (
            <Button
              className="w-full justify-start"
              variant="ghost"
              size="sm"
              onClick={() => {
                setVisible(false);
                setOpen(false);
                try {
                  sessionStorage.removeItem(TOOLS_KEY);
                } catch {
                  /* Session storage blocked. */
                }
                if (requested) {
                  const url = new URL(window.location.href);
                  url.searchParams.delete("devtools");
                  void navigate({ href: url.pathname + url.search + url.hash, replace: true, resetScroll: false });
                }
              }}
            >
              <EyeOff /> Hide wrench
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
