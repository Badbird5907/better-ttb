import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { configuredSignInMethods, getSignedInUser } from "@/server/auth";
import { bindings } from "@/server/env";

export const Route = createFileRoute("/api/account")({
  server: {
    handlers: {
      /** Who is signed in, and which ways to sign in to offer. */
      GET: async ({ request }) => {
        const methods = configuredSignInMethods(bindings);
        const { origin } = new URL(request.url);

        // Sign-in only works on the origin the cookies and Google redirect are for.
        if (bindings.AUTH_URL && new URL(bindings.AUTH_URL).origin !== origin) {
          return respond({ user: null, methods: { google: false, email: false } });
        }

        const { user, cookies } = await getSignedInUser(request);

        // Local development and previews must never send production events.
        const ridgeEnabled = Boolean(
          bindings.AUTH_URL && bindings.RIDGE_SECRET_KEY?.startsWith("sk_live_"),
        );
        return respond({ user, methods, ridgeEnabled }, cookies);
      },
    },
  },
});

function respond(body: unknown, headers = new Headers()): Response {
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { headers });
}
