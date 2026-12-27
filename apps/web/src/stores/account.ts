import { create } from "zustand";

export interface AccountUser {
  id: string;
  email: string;
  /** Addresses to try for a profile picture, best first. */
  pictures: string[];
}

export type SyncStatus =
  | "saving"
  | "saved"
  /** Couldn't reach the account. It keeps trying. */
  | "offline"
  /** Needs a reload, because a newer version of the app saved this account. */
  | "outdated";

export type AccountDialog = "sign-in" | "account";

interface AccountStore {
  /** `null` while signed out, and until the page has asked. */
  user: AccountUser | null;
  /** Distinguish an unchecked session from a confirmed guest or explicit logout. */
  sessionStatus: "loading" | "checked" | "signed-out";
  methods: { google: boolean; email: boolean };
  sync: SyncStatus;
  /** The session ended on its own, so this browser's copy still has an owner. */
  expired: boolean;
  dialog: AccountDialog | null;
  /** Shown when the sign-in dialog opens, after a failed trip to Google. */
  signInError: string | null;
  /** What had focus before the dialog opened. */
  returnFocus: HTMLElement | null;
  openDialog: (dialog: AccountDialog, returnFocus?: HTMLElement | null) => void;
  closeDialog: () => void;
}

/** Who is signed in and how syncing is going. Kept in memory only. */
export const useAccountStore = create<AccountStore>()((set) => ({
  user: null,
  sessionStatus: "loading",
  methods: { google: false, email: false },
  sync: "saved",
  expired: false,
  dialog: null,
  signInError: null,
  returnFocus: null,
  openDialog: (dialog, returnFocus = null) => set({ dialog, returnFocus }),
  closeDialog: () => set({ dialog: null, signInError: null }),
}));

export function useCanSignIn(): boolean {
  return useAccountStore(({ methods }) => methods.google || methods.email);
}
