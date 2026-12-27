import { identifyVisit } from "@/lib/ridge-client";
import { cloud, SignedOutError } from "@/lib/sync/cloud";
import {
  clearDevice,
  followOtherTabs,
  forgetSyncRecord,
  hasUnsyncedChanges,
  onDeviceChange,
  readDeviceLibrary,
  readSyncRecord,
  writeDeviceLibrary,
  writeSyncRecord,
} from "@/lib/sync/device";
import { syncLibrary, type Device } from "@/lib/sync/engine";
import { NewerLibraryError } from "@/lib/sync/library";
import { useAccountStore, type AccountUser } from "@/stores/account";

/** Groups a burst of clicks into one save. */
const SAVE_DELAY_MS = 1_500;
/** How often an open page looks for changes from other devices. */
const CHECK_INTERVAL_MS = 30_000;

const device: Device = {
  readLibrary: readDeviceLibrary,
  writeLibrary: writeDeviceLibrary,
  readRecord: readSyncRecord,
  writeRecord: writeSyncRecord,
};

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Starts keeping this page in step with the account, if there is one. */
export function startAccountSync(): () => void {
  const stopFollowing = followOtherTabs();
  const stopWatching = onDeviceChange(() => {
    if (!useAccountStore.getState().user) {
      return;
    }

    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  });
  const onVisibility = () => {
    // Coming back is when another device's changes matter. Leaving is the last
    // chance to save.
    void (document.visibilityState === "visible" ? checkNow() : saveNow());
  };
  const onOnline = () => void checkNow();
  const interval = setInterval(() => {
    if (document.visibilityState === "visible") {
      void checkNow();
    }
  }, CHECK_INTERVAL_MS);

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  reportFailedRedirect();
  void loadAccount();

  return () => {
    stopFollowing();
    stopWatching();
    clearTimeout(saveTimer);
    clearInterval(interval);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
  };
}

/** Google sends people back with an error in the address when it didn't work. */
function reportFailedRedirect(): void {
  const url = new URL(window.location.href);

  if (url.searchParams.get("sign-in") !== "failed") {
    return;
  }

  const cancelled = url.searchParams.get("error") === "access_denied";

  ["sign-in", "error", "error_description"].forEach((name) => url.searchParams.delete(name));
  window.history.replaceState(window.history.state, "", url);

  if (!cancelled) {
    useAccountStore.setState({
      dialog: "sign-in",
      signInError: "Signing in with Google didn't work. Try again, or use another way.",
    });
  }
}

/** Asks who is signed in, then syncs. Call after signing in. */
export async function loadAccount(): Promise<AccountUser | null> {
  try {
    const response = await fetch("/api/account");

    if (!response.ok) {
      return null;
    }

    const { user, methods, ridgeEnabled } = (await response.json()) as {
      ridgeEnabled?: boolean;
      user: AccountUser | null;
      methods: { google: boolean; email: boolean };
    };

    const previous = useAccountStore.getState();
    useAccountStore.setState({ user, methods, sessionStatus: "checked", expired: !user && readSyncRecord() !== null });

    // First confirmed visit (including guests), then a fresh event on sign-in.
    // Repeated account checks, plan sync and sign-out do not identify again.
    const newSignIn = user && user.id !== previous.user?.id;
    if (ridgeEnabled && (previous.sessionStatus === "loading" || newSignIn)) {
      void identifyVisit(user?.id);
    }

    if (user) {
      await checkNow();
    }

    return user;
  } catch {
    // Offline. The page works from this browser's copy, and `checkNow` retries.
    return null;
  }
}

async function saveNow(): Promise<void> {
  if (useAccountStore.getState().user && hasUnsyncedChanges()) {
    await checkNow();
  }
}

/** Sends and fetches changes. Resolves to whether the account is up to date. */
async function checkNow(): Promise<boolean> {
  const { user } = useAccountStore.getState();

  if (!user) {
    // The first request may have failed because the page opened offline.
    if (readSyncRecord() && !useAccountStore.getState().expired) {
      await loadAccount();
    }
    return false;
  }

  clearTimeout(saveTimer);

  try {
    await oneTabAtATime(async () => {
      if (hasUnsyncedChanges()) {
        useAccountStore.setState({ sync: "saving" });
      }
      await syncLibrary(user.id, device, cloud);
    });
    useAccountStore.setState({ sync: "saved" });
    return true;
  } catch (error) {
    if (error instanceof SignedOutError) {
      // Signed out elsewhere, or another tab switched accounts.
      useAccountStore.setState({ user: null, expired: readSyncRecord() !== null });
    } else if (error instanceof NewerLibraryError) {
      useAccountStore.setState({ sync: "outdated" });
    } else {
      console.warn("Sync failed", error);
      useAccountStore.setState({ sync: "offline" });
    }
    return false;
  }
}

/**
 * Signs out and clears this browser's copy, so the next person here doesn't see
 * it. Refuses while something hasn't reached the account, unless `discard`.
 */
export async function signOut({ discard = false } = {}): Promise<"done" | "unsaved" | "failed"> {
  if (!discard && !(await checkNow()) && hasUnsyncedChanges()) {
    return "unsaved";
  }

  const { authClient } = await import("@/lib/auth-client");
  const { error } = await authClient.signOut();

  if (error) {
    return "failed";
  }

  await oneTabAtATime(async () => {
    useAccountStore.setState({ user: null, sessionStatus: "signed-out", expired: false, sync: "saved" });
    clearDevice();
  });
  return "done";
}

/** After the account itself is gone. Plans stay in this browser. */
export function leaveDeletedAccount(): void {
  forgetSyncRecord();
  useAccountStore.setState({ user: null, expired: false, sync: "saved" });
}

/** Two tabs merging at once would each miss what the other wrote. */
async function oneTabAtATime(run: () => Promise<void>): Promise<void> {
  if (navigator.locks) {
    await navigator.locks.request("better-ttb:sync", run);
  } else {
    await run();
  }
}
