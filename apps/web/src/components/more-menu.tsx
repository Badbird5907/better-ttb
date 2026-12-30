import { CircleUserRound, GraduationCap, ListRestart, MessageSquarePlus, MoreHorizontal, Share2 } from "lucide-react";
import * as React from "react";

import { AccountAvatar } from "@/components/account/account-avatar";
import { describeSync } from "@/components/account/sync-label";
import { useReopenSetup } from "@/components/first-visit";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { FacultyOptions } from "@/components/faculty-menu";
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
import { useTermStore } from "@/stores/term";
import { useTheme } from "@/lib/use-theme";
import { useAccountStore, useCanSignIn } from "@/stores/account";

const THEME_LABELS: Record<Theme, string> = {
  light: "Light",
  dark: "Dark",
  system: "Match system",
};

/** The account, settings and rarely used actions that would otherwise crowd the header. */
export function MoreMenu({
  onShare,
  sharing = false,
  triggerRef,
}: {
  onShare?: () => void;
  sharing?: boolean;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const reopenSetup = useReopenSetup();
  const faculty = useTermStore((state) => state.faculty);
  const setFaculty = useTermStore((state) => state.setFaculty);
  const { theme, setTheme } = useTheme();
  const user = useAccountStore((state) => state.user);
  const sync = useAccountStore((state) => state.sync);
  const openDialog = useAccountStore((state) => state.openDialog);
  const canSignIn = useCanSignIn();
  const syncStopped = user !== null && (sync === "offline" || sync === "outdated");
  const [feedbackOpen, setFeedbackOpen] = React.useState(false);
  const [coursesOpen, setCoursesOpen] = React.useState(false);
  const ownTriggerRef = React.useRef<HTMLButtonElement>(null);
  const buttonRef = triggerRef ?? ownTriggerRef;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="relative"
          >
            {user ? (
              <AccountAvatar user={user} />
            ) : canSignIn ? (
              <CircleUserRound className="size-5" />
            ) : (
              <MoreHorizontal />
            )}
            {syncStopped && (
              <span
                aria-hidden="true"
                className="absolute right-0.5 bottom-0.5 size-2.5 rounded-full border-2 border-background bg-amber-500"
              />
            )}
            <span className="sr-only">More{syncStopped && ", not syncing"}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {user ? (
            <>
              <DropdownMenuItem
                onSelect={() => openDialog("account", buttonRef.current)}
                className="items-start"
              >
                <CircleUserRound className="mt-0.5" />
                <span className="min-w-0">
                  <span className="sr-only">Account: </span>
                  <span className="block truncate">{user.email}</span>
                  <span className="block text-xs text-muted-foreground">
                    {describeSync(sync)}
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : (
            canSignIn && (
              <>
                <SignInItem returnFocusRef={buttonRef} />
                <DropdownMenuSeparator />
              </>
            )
          )}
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
          {reopenSetup && (
            <DropdownMenuItem onSelect={() => reopenSetup(buttonRef.current)}>
              <ListRestart />
              Reopen setup wizard
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Campus or faculty
          </DropdownMenuLabel>
          <FacultyOptions value={faculty} onChange={setFaculty} />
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
          <DropdownMenuItem onSelect={() => setFeedbackOpen(true)}>
            <MessageSquarePlus />
            Feedback &amp; bug reports
          </DropdownMenuItem>
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Better TTB by Evan Yu
          </p>
        </DropdownMenuContent>
      </DropdownMenu>

      {feedbackOpen && (
        <FeedbackDialog
          initialEmail={user?.email ?? ""}
          onClose={() => setFeedbackOpen(false)}
          returnFocusRef={buttonRef}
        />
      )}
      <CompletedCoursesDialog
        open={coursesOpen}
        onOpenChange={setCoursesOpen}
        returnFocusRef={buttonRef}
      />
    </>
  );
}

/** Says where plans are kept while signed out, and offers to sync them. */
export function SignInItem({
  returnFocusRef,
}: {
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const expired = useAccountStore((state) => state.expired);
  const openDialog = useAccountStore((state) => state.openDialog);

  return (
    <DropdownMenuItem
      onSelect={() => openDialog("sign-in", returnFocusRef.current)}
      className="items-start"
    >
      <CircleUserRound className="mt-0.5" />
      <span>
        <span className="block">{expired ? "Sign in again" : "Sign in to sync"}</span>
        <span className="block text-xs text-muted-foreground">
          {expired
            ? "You were signed out. New changes are only in this browser."
            : "Plans are only saved in this browser."}
        </span>
      </span>
    </DropdownMenuItem>
  );
}
