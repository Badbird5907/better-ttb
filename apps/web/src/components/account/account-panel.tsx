import * as React from "react";

import { AccountAvatar } from "@/components/account/account-avatar";
import { describeSync } from "@/components/account/sync-label";
import { Button } from "@/components/ui/button";
import { leaveDeletedAccount, signOut } from "@/lib/sync/session";
import { useAccountStore } from "@/stores/account";

type Notice = "unsaved" | "sign-out-failed" | "delete" | "delete-stale" | "delete-failed";

/** Signing out and deleting the account. */
export function AccountPanel() {
  const user = useAccountStore((state) => state.user);
  const sync = useAccountStore((state) => state.sync);
  const closeDialog = useAccountStore((state) => state.closeDialog);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function leave(discard: boolean) {
    setBusy(true);

    const result = await signOut({ discard }).catch(() => "failed" as const);

    setBusy(false);
    if (result === "done") {
      closeDialog();
    } else {
      setNotice(result === "unsaved" ? "unsaved" : "sign-out-failed");
    }
  }

  async function deleteAccount() {
    setBusy(true);

    const { error } = await import("@/lib/auth-client")
      .then(({ authClient }) => authClient.deleteUser())
      .catch(() => ({ error: { code: "NETWORK" } }));

    setBusy(false);
    if (!error) {
      leaveDeletedAccount();
      closeDialog();
    } else {
      setNotice(error.code === "SESSION_NOT_FRESH" ? "delete-stale" : "delete-failed");
    }
  }

  if (!user) {
    return <p className="text-sm">You&apos;re signed out.</p>;
  }

  return (
    <div className="grid gap-5">
      <div className="flex items-center gap-3">
        <AccountAvatar user={user} className="size-10 text-base" />
        <div className="grid min-w-0 gap-1">
          <p className="font-medium break-all">{user.email}</p>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {describeSync(sync)}
          </p>
        </div>
      </div>

      {notice === "unsaved" ? (
        <Confirm
          message="Your latest changes haven't reached your account. If you sign out now, you'll lose them."
          action="Sign out anyway"
          busy={busy}
          onConfirm={() => void leave(true)}
          onCancel={() => setNotice(null)}
        />
      ) : notice === "delete" ? (
        <Confirm
          message="This deletes your account and everything synced to it, for good. The plans on this device stay in this browser."
          action="Delete account"
          busy={busy}
          onConfirm={() => void deleteAccount()}
          onCancel={() => setNotice(null)}
        />
      ) : (
        <>
          {notice && (
            <p role="alert" className="text-sm text-destructive">
              {
                {
                  "sign-out-failed": "Couldn't sign out. Check your connection and try again.",
                  "delete-failed":
                    "Couldn't delete your account. Check your connection and try again.",
                  "delete-stale":
                    "To delete your account, sign out and back in first. This makes sure it's you.",
                }[notice]
              }
            </p>
          )}
          <div className="grid gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void leave(false)}
            >
              Sign out
            </Button>
            <p className="text-xs text-muted-foreground">
              Removes your plans from this browser. They stay in your account.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-3 justify-self-start text-destructive hover:text-destructive"
            onClick={() => setNotice("delete")}
          >
            Delete account
          </Button>
        </>
      )}
    </div>
  );
}

function Confirm({
  message,
  action,
  busy,
  onConfirm,
  onCancel,
}: {
  message: string;
  action: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alertdialog" aria-label={action} className="grid gap-4">
      <p className="text-sm">{message}</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" autoFocus onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={busy}
          onClick={onConfirm}
        >
          {action}
        </Button>
      </div>
    </div>
  );
}
