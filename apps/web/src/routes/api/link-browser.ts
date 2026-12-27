import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { linkBrowser } from "@/server/ridge";

export const Route = createFileRoute("/api/link-browser")({
  server: {
    handlers: {
      POST: ({ request }) => linkBrowser(request),
    },
  },
});
