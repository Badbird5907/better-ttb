import { PostHog } from "posthog-node";

let posthogClient: PostHog | null = null;

export function getPostHogClient(): PostHog {
  if (!posthogClient) {
    const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST;
    posthogClient = new PostHog(
      import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN!,
      {
        ...(host ? { host } : {}),
        flushAt: 1,
        flushInterval: 0,
      },
    );
  }
  return posthogClient;
}
