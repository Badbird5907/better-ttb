import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { getAuth } from "@/server/auth";
import { limitAuthRequest } from "@/server/auth-limits";
import { bindings } from "@/server/env";

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});

async function handle(request: Request): Promise<Response> {
  const auth = getAuth();

  if (!auth) {
    return Response.json({ error: "accounts_unavailable" }, { status: 404 });
  }

  return (await limitAuthRequest(bindings, request)) ?? auth.handler(request);
}
