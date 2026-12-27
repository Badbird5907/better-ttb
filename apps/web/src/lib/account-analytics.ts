import type { usePostHog } from "@posthog/react";
import { useAccountStore } from "@/stores/account";

type Analytics = Pick<ReturnType<typeof usePostHog>, "identify" | "reset" | "capture" | "get_property">;

export function observeAccountAnalytics(posthog: Analytics, googleReturn: boolean) {
  return useAccountStore.subscribe((state, previous) => {
    if (state.sessionStatus === "loading") return;
    if (state.user?.id === previous.user?.id && state.sessionStatus === previous.sessionStatus) return;

    const id = state.user?.id;
    if (state.sessionStatus === "signed-out") posthog.capture("signed_out");
    const identified = posthog.get_property("$user_id");
    if (identified && identified !== id) posthog.reset();
    if (id) {
      posthog.identify(id);
      if (googleReturn) posthog.capture("signed_in", { method: "google" });
    }
    googleReturn = false;
  });
}
