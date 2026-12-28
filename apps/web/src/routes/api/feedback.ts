import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { submitFeedback } from "@/server/feedback";

export const Route = createFileRoute("/api/feedback")({
  server: {
    handlers: {
      POST: ({ request }) => submitFeedback(request),
    },
  },
});
