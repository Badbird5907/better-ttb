import { useEffect, type ReactNode } from "react";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from "@tanstack/react-router";
import { PostHogProvider } from "@posthog/react";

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

function RootComponent() {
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
      <Outlet />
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
            api_host: import.meta.env.DEV
              ? "/ingest"
              : import.meta.env.VITE_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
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
