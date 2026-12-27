import * as React from "react";

import { AccountPanel } from "@/components/account/account-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccountStore } from "@/stores/account";

// Loaded on demand, since most visits never need it. The account panel isn't: it
// has to open offline, to say what hasn't been saved.
const SignInForm = React.lazy(() =>
  import("@/components/account/sign-in-form").catch(() => ({ default: LoadFailed })),
);

/** The sign-in and account dialogs, opened from anywhere through the store. */
export function AccountDialogs() {
  const dialog = useAccountStore((state) => state.dialog);
  const closeDialog = useAccountStore((state) => state.closeDialog);
  // Keeps the content in place while the dialog animates out.
  const [shown, setShown] = React.useState(dialog);

  if (dialog && dialog !== shown) {
    setShown(dialog);
  }

  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => !open && closeDialog()}>
      <DialogContent
        className="top-[12dvh] max-h-[80dvh] translate-y-0 overflow-y-auto sm:max-w-sm"
        onCloseAutoFocus={(event) => {
          const { returnFocus } = useAccountStore.getState();

          if (returnFocus?.isConnected) {
            event.preventDefault();
            returnFocus.focus();
          }
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>{shown === "account" ? "Account" : "Sign in"}</DialogTitle>
          <DialogDescription className={shown === "account" ? "sr-only" : undefined}>
            {shown === "account"
              ? "Sync status, signing out and deleting your account."
              : "Your plans, completed courses and programs will sync to every device you sign in on. What's already in this browser gets added to your account."}
          </DialogDescription>
        </DialogHeader>
        {shown === "account" ? (
          <AccountPanel />
        ) : (
          <React.Suspense fallback={<div className="h-40" />}>
            <SignInForm />
          </React.Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LoadFailed() {
  return (
    <p role="alert" className="text-sm text-destructive">
      Couldn&apos;t load the sign-in form. Check your connection, then reload the page.
    </p>
  );
}
