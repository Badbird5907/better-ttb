import { useEffect, type ReactNode } from "react";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  useMatches,
  useRouter,
} from "@tanstack/react-router";
import { PostHogProvider, usePostHog } from "@posthog/react";

import { observeAccountAnalytics } from "@/lib/account-analytics";
import { FirstVisit } from "@/components/first-visit";
import { DeveloperTools } from "@/components/developer-tools";
import { DEMO_MODE } from "@/lib/demo/mode";
import { AccountDialogs } from "@/components/account/account-dialogs";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "better-ttb" },
      {
        name: "description",
        content: "A UofT timetable builder.",
      },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
    scripts: [{ children: THEME_INIT_SCRIPT }],
  }),
  component: RootComponent,
});

function AccountAnalytics() {
  const posthog = usePostHog();
  useEffect(() => {
    if (DEMO_MODE) return;
    const url = new URL(window.location.href);
    const googleReturn = url.searchParams.get("sign-in") === "google";
    if (googleReturn) {
      url.searchParams.delete("sign-in");
      window.history.replaceState(window.history.state, "", url);
    }

    return observeAccountAnalytics(posthog, googleReturn);
  }, [posthog]);
  return null;
}

function RootComponent() {
  const router = useRouter();
  const sharedPlan = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/p/$id"),
  });
  // Client-only: keep plans in sync with other tabs, and with the account.
  useEffect(() => {
    if (DEMO_MODE) return;
    let disposed = false;
    const unsubscribers: Array<() => void> = [];

    void Promise.all([import("@/stores/plan"), import("@/lib/sync/session")]).then(
      ([{ subscribeToPlanStorageSync }, { startAccountSync }]) => {
        if (!disposed) {
          unsubscribers.push(subscribeToPlanStorageSync(), startAccountSync());
        }
      },
    );

    return () => {
      disposed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, []);

  return (
    <RootDocument>
      <AccountAnalytics />
      <FirstVisit skipAutoOpen={sharedPlan} onPlanCreated={() => {
        const { pathname, search } = router.state.location;
        if (pathname === "/degree" && search.program) return;
        void router.navigate({ to: "/timetable" });
      }}>
        <Outlet />
      </FirstVisit>
      <AccountDialogs />
      <DeveloperTools />
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <PostHogProvider
          apiKey={import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN!}
          options={{
            api_host: "/ingest",
            ui_host: import.meta.env.VITE_PUBLIC_POSTHOG_HOST?.startsWith("https://eu.")
              ? "https://eu.posthog.com"
              : "https://us.posthog.com",
            defaults: "2025-05-24",
            capture_exceptions: true,
            debug: import.meta.env.DEV,
            ...(DEMO_MODE && {
              persistence: "memory" as const,
              opt_out_capturing_by_default: true,
              consent_persistence_name: "better-ttb-demo-consent",
              disable_session_recording: true,
            }),
          }}
        >
          <TooltipProvider>{children}</TooltipProvider>
        </PostHogProvider>
        <Scripts />
      </body>
    </html>
  );
}
