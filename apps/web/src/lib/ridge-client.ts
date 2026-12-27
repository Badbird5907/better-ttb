import { DEMO_MODE } from "@/lib/demo/mode";
import { RIDGE_ENDPOINT } from "@/lib/ridge";
import { useAccountStore } from "@/stores/account";

/** The SDK runs only after the server confirms this is the configured live site. */
export async function identifyVisit(accountId?: string): Promise<void> {
  const publishableKey = import.meta.env.VITE_PUBLIC_RIDGE_PUBLISHABLE_KEY;
  if (DEMO_MODE || !publishableKey?.startsWith("pk_live_")) return;

  try {
    const { createRidge } = await import("@useridge/js");
    if (useAccountStore.getState().user?.id !== accountId) return;
    const ridge = createRidge({ publishableKey, endpoint: RIDGE_ENDPOINT });
    const { proof, eventId } = await ridge.identify();

    // Guests have an event only. Never re-use a guest proof or attach a scan
    // that finished after the user signed out or switched accounts.
    if (!accountId || useAccountStore.getState().user?.id !== accountId) return;
    const response = await fetch("/api/link-browser", {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proof, eventId }),
    });
    if (!response.ok) throw new Error();
  } catch {
    // Linking is optional. Never retry a one-use proof or report SDK errors to analytics.
    console.warn("Ridge identification or linking was unsuccessful.");
  }
}
