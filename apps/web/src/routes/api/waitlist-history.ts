import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { bindings } from "@/server/env";
import { waitlistSamples } from "@/server/waitlist-outlook";

export const Route = createFileRoute("/api/waitlist-history")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const code = new URL(request.url).searchParams.get("code")?.toUpperCase();
        if (!code || !/^[A-Z0-9]{6,12}$/.test(code)) {
          return Response.json({ error: "invalid_code" }, { status: 400 });
        }
        return Response.json(await waitlistSamples(bindings.DB, code), {
          headers: { "Cache-Control": "public, max-age=900" },
        });
      },
    },
  },
});
