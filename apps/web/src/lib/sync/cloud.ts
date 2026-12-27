import type { Cloud } from "@/lib/sync/engine";

/** The session ended, or belongs to a different account than this page thinks. */
export class SignedOutError extends Error {}

/** Browsers refuse `keepalive` requests above 64 KB. */
const KEEPALIVE_LIMIT = 60_000;
const TIMEOUT_MS = 15_000;

interface LibraryResponse {
  rev: number;
  data: unknown;
}

export const cloud: Cloud = {
  read: async (userId, rev) => {
    const query = new URLSearchParams({ user: userId, rev: String(rev) });

    return parse(await request(`/api/library?${query}`));
  },
  write: async (userId, rev, data) => {
    const body = JSON.stringify({ userId, rev, data });
    const response = await request("/api/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
      // Lets a save finish if the page is closed.
      keepalive: body.length < KEEPALIVE_LIMIT,
    });

    return { ...(await parse(response)), saved: response.ok };
  },
};

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

  if (response.status === 401) {
    throw new SignedOutError();
  }
  // 409 carries the newer version to merge with.
  if (!response.ok && response.status !== 409) {
    throw new Error(`Sync failed with HTTP ${response.status}`);
  }

  return response;
}

async function parse(response: Response): Promise<LibraryResponse> {
  const body = (await response.json()) as LibraryResponse;

  if (!Number.isSafeInteger(body.rev)) {
    throw new Error("Unexpected sync response");
  }

  return body;
}
