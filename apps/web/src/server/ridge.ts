import { createRidgeServerClient, type VerifyResponse } from "@useridge/api";

import { RIDGE_ENDPOINT } from "@/lib/ridge";
import { getSignedInUser } from "@/server/auth";
import { bindings } from "@/server/env";

function respond(status: number, headers = new Headers()) {
  headers.set("Cache-Control", "private, no-store");
  return new Response(null, { status, headers });
}

function isProof(value: unknown): value is { proof: string; eventId: string } {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return false;
  return (
    "proof" in value &&
    typeof value.proof === "string" &&
    value.proof.trim().length >= 16 &&
    value.proof.length <= 8192 &&
    "eventId" in value &&
    typeof value.eventId === "string" &&
    value.eventId.trim().length > 0 &&
    value.eventId.length <= 256
  );
}

export async function linkBrowser(request: Request): Promise<Response> {
  const { AUTH_URL, RIDGE_SECRET_KEY: secretKey } = bindings;
  if (!AUTH_URL || !secretKey?.startsWith("sk_live_")) return respond(503);

  // The deployment decides the proof audience. Neither a request header nor
  // the body can select a different origin or account.
  const origin = new URL(AUTH_URL).origin;
  if (new URL(request.url).origin !== origin || request.headers.get("Origin") !== origin) {
    return respond(403);
  }

  const { user, emailVerified, cookies } = await getSignedInUser(request, { fresh: true });
  if (!user) return respond(401, cookies);
  // Ridge uses accountId as the graph label. Never truncate an address to fit.
  const email = user.email.trim();
  if (!emailVerified || !email || email.length > 128) return respond(422, cookies);
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") {
    return respond(415, cookies);
  }

  const input: unknown = await request.json().catch(() => null);
  if (!isProof(input)) return respond(400, cookies);
  const { proof, eventId } = input;
  const ridge = createRidgeServerClient({ secretKey, endpoint: RIDGE_ENDPOINT });
  // SDK errors may include service response details. Never echo or log them.
  let result: VerifyResponse;
  try {
    result = await ridge.verifyProof({ proof, eventId, origin });
  } catch {
    return respond(403, cookies);
  }
  if (result?.replayed) return respond(409, cookies);
  if (
    result?.valid !== true ||
    result.replayed !== false ||
    result.eventId !== eventId ||
    typeof result.browserId !== "string" ||
    !result.browserId
  ) {
    return respond(403, cookies);
  }

  try {
    const link = await ridge.linkAccount({ browserId: result.browserId, accountId: email });
    return respond(link?.ok === true ? 204 : 502, cookies);
  } catch {
    return respond(502, cookies);
  }
}
