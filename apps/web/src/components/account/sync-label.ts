import type { SyncStatus } from "@/stores/account";

export function describeSync(sync: SyncStatus): string {
  return {
    saving: "Saving to your account",
    saved: "Synced to your account",
    offline: "Can't reach your account. Changes are saved in this browser for now.",
    outdated: "Reload the page to keep syncing. Better TTB has been updated.",
  }[sync];
}
