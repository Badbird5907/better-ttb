import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { courseHistory } from "@/server/course-history";
import { bindings } from "@/server/env";

export const Route = createFileRoute("/api/course-history")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const code = params.get("code")?.toUpperCase();
        const term = params.get("term");
        const offering = params.get("offering");
        if (
          !code ||
          !/^[A-Z0-9]{6,12}$/.test(code) ||
          (term !== "F" && term !== "S" && term !== "Y") ||
          (offering !== null && !/^20\d{2}[59][FSY]$/.test(offering))
        ) {
          return Response.json({ error: "invalid_offering" }, { status: 400 });
        }
        const history = await courseHistory(bindings.DB, code, term, offering);
        return Response.json(history, {
          headers: { "Cache-Control": "public, max-age=1800" },
        });
      },
    },
  },
});
