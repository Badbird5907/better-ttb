import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSignedInUser } from "./auth";
import { bindings } from "./env";
import { submitFeedback } from "./feedback";
import { createLocalD1 } from "./local-d1";

vi.mock("./auth", () => ({ getSignedInUser: vi.fn() }));
vi.mock("./env", () => ({ bindings: {} }));

const origin = "https://ttb.example";
const input = { type: "bug", email: "person+test@example.org", message: "The schedule is blank. <test> & details" };
const send = vi.fn(async (_message: EmailMessageBuilder) => ({ messageId: "test" }));
function post(fields: object = {}, source = origin) {
  return submitFeedback(new Request(origin + "/api/feedback", {
    method: "POST",
    headers: { Origin: source, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.5" },
    body: JSON.stringify({ ...input, ...fields }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  bindings.AUTH_URL = origin;
  bindings.FEEDBACK_EMAIL_FROM = "feedback@evanyu.dev";
  bindings.EMAIL = { send } as SendEmail;
  bindings.ACCOUNTS_DB = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations-accounts", import.meta.url)));
  bindings.AUTH_RATE_LIMIT = { limit: async () => ({ success: true }) };
  bindings.AUTH_EMAIL_RATE_LIMIT = { limit: async () => ({ success: true }) };
  vi.mocked(getSignedInUser).mockResolvedValue({
    user: null, emailVerified: false, cookies: new Headers(),
  });
});

async function verifyGuest() {
  const response = await post();
  expect(response.status).toBe(202);
  const data = await response.json() as { challenge: string };
  const mail = send.mock.calls[0]![0];
  expect(mail.to).toBe(input.email);
  expect(mail.text).not.toContain(input.message);
  const code = mail.subject.slice(0, 6);
  expect(code).toMatch(/^\d{6}$/);
  expect(data).toEqual({ challenge: expect.any(String) });
  return { challenge: data.challenge, code };
}

describe("feedback mail", () => {
  it("ignores domain case only for a verified address", async () => {
    vi.mocked(getSignedInUser).mockResolvedValue({
      user: { id: "1", email: "Alice@Example.org", pictures: [] },
      emailVerified: true,
      cookies: new Headers(),
    });
    expect((await post({ email: "Alice@example.org" })).status).toBe(200);
    expect((await post({ email: "alice@example.org" })).status).toBe(202);
  });

  it.each(["first!last@example.org", "first$last@example.org"])("allows %s for guests", async (email) => {
    expect((await post({ email })).status).toBe(202);
    expect(send.mock.calls[0]?.[0].to).toBe(email);
  });

  it("groups known aliases for both limits without sharing address verification", async () => {
    const limit = vi.fn(async (_options: { key: string }) => ({ success: true }));
    bindings.AUTH_EMAIL_RATE_LIMIT = { limit };
    const email = "A.Lice+demo@googlemail.com";
    const response = await post({ email });
    const { challenge } = await response.json() as { challenge: string };
    const mail = send.mock.calls[0]![0];
    expect(mail.to).toBe(email);
    const code = mail.subject.slice(0, 6);
    expect((await post({ challenge, code, email: "alice@gmail.com" })).status).toBe(422);
    expect((await post({ challenge, code, email })).status).toBe(200);
    expect(send.mock.calls[1]?.[0].cc).toBe(email);
    await post({ email: "alice+other@gmail.com" });
    await post({ email: "alice+other@outlook.com" });
    await post({ email: "alice+other@example.org" });
    expect(limit.mock.calls.map(([options]) => options.key)).toEqual([
      "feedback:send:alice@gmail.com",
      "feedback:verify:alice@gmail.com",
      "feedback:verify:alice@gmail.com",
      "feedback:send:alice@gmail.com",
      "feedback:send:alice@outlook.com",
      "feedback:send:alice+other@example.org",
    ]);
  });

  it("uses a verified account email directly, keeps the destination fixed and sets CC and Reply-To", async () => {
    vi.mocked(getSignedInUser).mockResolvedValue({
      user: { id: "1", email: input.email, pictures: [] },
      emailVerified: true,
      cookies: new Headers({ "Set-Cookie": "renewed=1" }),
    });
    const response = await post({ to: "other@example.org", bcc: "other@example.org", subject: "Override" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("renewed=1");
    expect(send).toHaveBeenCalledExactlyOnceWith({
      from: { name: "Better TTB", email: "feedback@evanyu.dev" },
      to: "contact@evanyu.dev",
      cc: input.email,
      replyTo: input.email,
      subject: "[Better TTB] Bug report",
      text: expect.stringContaining(input.message),
      html: expect.stringContaining("&lt;test&gt; &amp; details"),
    });
    expect((await post({ email: "another@example.org" })).status).toBe(202);
  });

  it("requires a code tied to the submitted address and accepts it only once", async () => {
    const proof = await verifyGuest();
    expect((await post({ ...proof, email: "other@example.org" })).status).toBe(422);
    const results = await Promise.all([post({ ...proof, type: "feedback" }), post({ ...proof, type: "feedback" })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toMatchObject({
      to: "contact@evanyu.dev", cc: input.email, replyTo: input.email, subject: "[Better TTB] Feedback",
    });
  });

  it("expires guest codes", async () => {
    const proof = await verifyGuest();
    await bindings.ACCOUNTS_DB!.exec("UPDATE feedback_challenges SET expires_at = unixepoch() - 1");
    expect((await post(proof)).status).toBe(422);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("limits incorrect guesses", async () => {
    const proof = await verifyGuest();
    for (let i = 0; i < 5; i++) {
      expect((await post({ ...proof, code: proof.code === "000000" ? "000001" : "000000" })).status).toBe(422);
    }
    expect((await post(proof)).status).toBe(422);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { type: "other" }, { email: "bad" }, { email: "a@example.org,other@example.org" },
    { email: "a..b@example.org" }, { email: ".a@example.org" }, { email: "a.@example.org" },
    { email: "a".repeat(65) + "@example.org" },
    { email: "a@example.org\r\nBcc: other@example.org" }, { code: "123456" },
    { message: "  " }, { message: "x".repeat(4001) }, { email: [input.email] },
  ])("rejects invalid fields before sending", async (fields) => {
    expect((await post(fields)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects foreign origins, oversized requests and excessive sends", async () => {
    expect((await post({}, "https://other.example")).status).toBe(403);
    expect((await post({ message: "x".repeat(33000) })).status).toBe(413);
    bindings.AUTH_EMAIL_RATE_LIMIT = { limit: async () => ({ success: false }) };
    expect((await post()).status).toBe(429);
    expect(send).not.toHaveBeenCalled();
  });

  it("never claims success if the binding is missing or rejects the report", async () => {
    const proof = await verifyGuest();
    send.mockRejectedValueOnce(new Error("private details"));
    const response = await post(proof);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private details");
    delete bindings.EMAIL;
    expect((await post()).status).toBe(503);
  });
});
