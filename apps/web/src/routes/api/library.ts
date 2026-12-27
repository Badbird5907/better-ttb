import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { getSignedInUser } from "@/server/auth";
import { bindings } from "@/server/env";
import { parseLibraryWrite, readLibrary, writeLibrary } from "@/server/library";

/** Everything one account syncs, as a single versioned document. */
export const Route = createFileRoute("/api/library")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { user, cookies } = await getSignedInUser(request);

        if (!user) {
          return respond({ error: "signed_out" }, 401, cookies);
        }

        const { searchParams } = new URL(request.url);

        // Another tab may have switched accounts since this page loaded.
        if (searchParams.get("user") !== user.id) {
          return respond({ error: "different_account" }, 401, cookies);
        }

        const rev = Number(searchParams.get("rev")) || 0;

        return respond(await readLibrary(bindings.ACCOUNTS_DB!, user.id, rev), 200, cookies);
      },
      PUT: async ({ request }) => {
        const { user, cookies } = await getSignedInUser(request);

        if (!user) {
          return respond({ error: "signed_out" }, 401, cookies);
        }

        const write = parseLibraryWrite(await request.text());

        if ("error" in write) {
          return respond({ error: write.error }, write.error === "too_large" ? 413 : 400, cookies);
        }

        if (write.userId !== user.id) {
          return respond({ error: "different_account" }, 401, cookies);
        }

        const result = await writeLibrary(bindings.ACCOUNTS_DB!, user.id, write);

        return respond(result.library, result.saved ? 200 : 409, cookies);
      },
    },
  },
});

function respond(body: unknown, status: number, headers: Headers): Response {
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { status, headers });
}
