import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSignedInUser } from "@/server/auth";
import { bindings } from "@/server/env";
import { linkBrowser } from "./ridge";

vi.mock("@/server/auth", () => ({ getSignedInUser: vi.fn() }));
vi.mock("@/server/env", () => ({ bindings: {} }));

const origin = "https://frontend.example";
const input = { proof: "mock-proof-for-tests", eventId: "event-1" };
const verified = {
  valid: true,
  replayed: false,
  eventId: input.eventId,
  browserId: "brw_" + "x".repeat(24),
};
const request = (body: unknown = input, from = origin, target = origin) =>
  new Request(target + "/api/link-browser", {
    method: "POST",
    headers: { Origin: from, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// Exercise the real server SDK against a mock transport. No Ridge traffic.
const transport = vi.fn<typeof fetch>();
beforeEach(() => {
  bindings.AUTH_URL = origin + "/auth";
  bindings.RIDGE_SECRET_KEY = ["sk", "live", "mock"].join("_");
  vi.stubGlobal("fetch", transport);
  vi.mocked(getSignedInUser).mockResolvedValue({
    user: { id: "session-user", email: "student@example.org", pictures: [] },
    emailVerified: true,
    cookies: new Headers({ "Set-Cookie": "renewed=1; HttpOnly" }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("authenticated Ridge verification", () => {
  it("verifies once and links the verified browser to the session email", async () => {
    transport
      .mockResolvedValueOnce(Response.json(verified))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const req = request();
    const result = await linkBrowser(req);
    expect(result.status).toBe(204);
    expect(result.headers.get("Set-Cookie")).toContain("renewed=1");
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(vi.mocked(getSignedInUser)).toHaveBeenCalledWith(req, { fresh: true });
    expect(
      transport.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))]),
    ).toEqual([
      ["https://edge.useridge.dev/v1/verify", { ...input, origin }],
      [
        "https://edge.useridge.dev/v1/link",
        { browserId: verified.browserId, accountId: "student@example.org" },
      ],
    ]);
  });

  it.each([
    ["student@example.org", false],
    ["  ", true],
    ["student@" + "a".repeat(60) + "." + "b".repeat(60) + ".org", true],
  ] as const)(
    "skips unverified or unsupported addresses before consuming a proof",
    async (email, emailVerified) => {
      vi.mocked(getSignedInUser).mockResolvedValueOnce({
        user: { id: "session-user", email, pictures: [] },
        emailVerified,
        cookies: new Headers(),
      });
      expect((await linkBrowser(request())).status).toBe(422);
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it("rejects a replay without linking or retrying", async () => {
    transport.mockResolvedValueOnce(Response.json({ ...verified, replayed: true }));
    expect((await linkBrowser(request())).status).toBe(409);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...verified, valid: false },
    { ...verified, browserId: "" },
    { ...verified, eventId: "mismatched" },
    { ...verified, replayed: undefined },
  ])("fails closed on invalid verification data", async (value) => {
    transport.mockResolvedValueOnce(Response.json(value));
    expect((await linkBrowser(request())).status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("does not disclose verification errors or resend rejected proofs", async () => {
    transport.mockResolvedValueOnce(Response.json({ error: "private detail" }, { status: 401 }));
    const response = await linkBrowser(request());
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("does not re-verify on a link failure", async () => {
    transport.mockResolvedValueOnce(Response.json(verified)).mockRejectedValueOnce(new Error());
    expect((await linkBrowser(request())).status).toBe(502);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("rejects guest, cross-origin, unconfigured and client-supplied identity requests locally", async () => {
    expect((await linkBrowser(request(input, "https://other.example"))).status).toBe(403);
    expect((await linkBrowser(request(input, origin, "https://other.example"))).status).toBe(403);
    vi.mocked(getSignedInUser).mockResolvedValueOnce({
      user: null,
      emailVerified: false,
      cookies: new Headers(),
    });
    expect((await linkBrowser(request())).status).toBe(401);
    for (const body of [
      null,
      {},
      { ...input, eventId: "" },
      { ...input, accountId: "override" },
      { ...input, email: "other@example.org" },
      { ...input, browserId: "spoof" },
      { ...input, origin },
    ]) {
      expect((await linkBrowser(request(body))).status).toBe(400);
    }
    delete bindings.AUTH_URL;
    expect((await linkBrowser(request())).status).toBe(503);
    bindings.AUTH_URL = origin;
    delete bindings.RIDGE_SECRET_KEY;
    expect((await linkBrowser(request())).status).toBe(503);
    expect(transport).not.toHaveBeenCalled();
  });
});
