import { Link } from "@tanstack/react-router";
import { usePostHog } from "@posthog/react";
import { Copy, Layers, Share2 } from "lucide-react";
import * as React from "react";

import { AppNav } from "@/components/app-nav";
import { MoreMenu } from "@/components/more-menu";
import { PlanMenu } from "@/components/plan-menu";
import { TermSwitcher } from "@/components/term-switcher";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DEMO_MODE } from "@/lib/demo/mode";
import { useActivePlan } from "@/lib/use-active-plan";

/** The header frame every page shares: brand, page nav, and a slot on the right. */
export function HeaderBar({ children }: { children: React.ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b px-3 sm:px-4 lg:gap-6">
      <Link
        to="/"
        className="flex shrink-0 items-center gap-2 rounded-md font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Layers className="size-5" aria-hidden="true" />
        <span className="sr-only lg:not-sr-only">Better TTB</span>
      </Link>
      <AppNav />
      <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">{children}</div>
    </header>
  );
}

/**
 * The header for every page that works on the active plan. It is identical on
 * all of them: which plan, which term, share, and a menu for the rest.
 */
export function AppHeader() {
  const posthog = usePostHog();
  const activePlan = useActivePlan();
  const [demo, setDemo] = React.useState(false);
  React.useEffect(() => setDemo(DEMO_MODE), []);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareUrl, setShareUrl] = React.useState("");
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [sharing, setSharing] = React.useState(false);
  const shareButtonRef = React.useRef<HTMLButtonElement>(null);
  const moreButtonRef = React.useRef<HTMLButtonElement>(null);

  async function sharePlan() {
    if (sharing || DEMO_MODE) {
      return;
    }

    setSharing(true);
    setShareError(null);

    try {
      const response = await fetch("/api/share", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-PostHog-Session-Id": posthog.get_session_id() ?? "",
          "X-PostHog-Distinct-Id": posthog.get_distinct_id() ?? "",
        },
        body: JSON.stringify({ plan: activePlan }),
      });

      if (!response.ok) {
        throw new Error(`Share failed with HTTP ${response.status}`);
      }

      const body = (await response.json()) as { id?: unknown };

      if (typeof body.id !== "string") {
        throw new Error("Share response did not include an id");
      }

      const url = `${window.location.origin}/p/${body.id}`;
      setShareUrl(url);
      setShareOpen(true);
      posthog.capture("plan_shared", {
        pinned_course_count: activePlan.pinned.length,
      });
    } catch (error) {
      setShareError(error instanceof Error ? error.message : String(error));
      setShareOpen(true);
    } finally {
      setSharing(false);
    }
  }

  return (
    <>
      <HeaderBar>
        <PlanMenu />
        <TermSwitcher />
        <Button
          ref={shareButtonRef}
          type="button"
          variant="outline"
          size="sm"
          className="hidden md:inline-flex"
          onClick={sharePlan}
          disabled={sharing || demo}
          title={demo ? "Sharing is off in Demo Mode" : undefined}
        >
          <Share2 />
          <span className="sr-only lg:not-sr-only">Share</span>
        </Button>
        <MoreMenu
          onShare={() => void sharePlan()}
          sharing={sharing || demo}
          triggerRef={moreButtonRef}
        />
      </HeaderBar>

      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The Share button is hidden on mobile, where sharing is in the menu.
            const button = shareButtonRef.current?.offsetParent
              ? shareButtonRef.current
              : moreButtonRef.current;
            button?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Share plan</DialogTitle>
            <DialogDescription>
              Anyone with the URL can view the read-only plan summary.
            </DialogDescription>
          </DialogHeader>
          {shareError ? (
            <p className="text-sm text-destructive">{shareError}</p>
          ) : (
            <div className="flex gap-2">
              <Input readOnly value={shareUrl} />
              <Button
                type="button"
                variant="outline"
                onClick={() => void navigator.clipboard?.writeText(shareUrl)}
              >
                <Copy />
                Copy
              </Button>
            </div>
          )}
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
    </>
  );
}
