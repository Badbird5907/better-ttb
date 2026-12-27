import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configuredSignInMethods, createAuth } from "@/server/auth";
import type { AuthEmail } from "@/server/auth-email";
import { limitAuthRequest } from "@/server/auth-limits";
import type { Env } from "@/server/env";
import { MAX_LIBRARY_BYTES, parseLibraryWrite, writeLibrary } from "@/server/library";
import { createLocalD1 } from "@/server/local-d1";
import { profilePictures } from "@/server/profile-pictures";

const MIGRATIONS = fileURLToPath(new URL("../../migrations-accounts", import.meta.url));
const ORIGIN = "https://ttb.example";

let env: Env;
let inbox: Array<{ to: string } & AuthEmail>;
let auth: ReturnType<typeof createAuth>;

beforeEach(() => {
  inbox = [];
  env = {
    ACCOUNTS_DB: createLocalD1(":memory:", MIGRATIONS),
    AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-for-this",
    AUTH_EMAIL_FROM: "login@ttb.example",
    EMAIL: {} as SendEmail,
  } as Env;
  auth = createAuth(env, async (to, email) => void inbox.push({ to, ...email }));
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    }),
  );
}

const lastCode = () => /^\d{6}/.exec(inbox.at(-1)?.subject ?? "")?.[0] ?? "";
const cookies = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
const whoami = (response: Response) =>
  auth.api.getSession({ headers: new Headers({ Cookie: cookies(response) }) });

describe("signing in", () => {
  it("creates an account from an email code", async () => {
    await post("/email-otp/send-verification-otp", { email: "New@Mail.utoronto.ca", type: "sign-in" });
    expect(inbox[0]!.to).toBe("new@mail.utoronto.ca");

    const response = await post("/sign-in/email-otp", { email: "new@mail.utoronto.ca", otp: lastCode() });

    expect(response.status).toBe(200);
    expect((await whoami(response))?.user).toMatchObject({ email: "new@mail.utoronto.ca", emailVerified: true });
    expect(response.headers.getSetCookie().join()).toMatch(/__Secure-.*HttpOnly/i);
  });

  it("stops accepting a code after five wrong tries", async () => {
    await post("/email-otp/send-verification-otp", { email: "a@b.ca", type: "sign-in" });
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";

    for (let index = 0; index < 5; index += 1) {
      await post("/sign-in/email-otp", { email: "a@b.ca", otp: wrong });
    }

    expect((await post("/sign-in/email-otp", { email: "a@b.ca", otp: code })).ok).toBe(false);
  });

  it("makes a password account confirm its email first", async () => {
    const credentials = { email: "a@b.ca", password: "correct horse" };
    const signUp = await post("/sign-up/email", { ...credentials, name: "" });

    expect(signUp.status).toBe(200);
    expect(cookies(signUp)).not.toContain("session_token");
    expect((await post("/sign-in/email", credentials)).status).toBe(403);

    const verified = await post("/email-otp/verify-email", { email: "a@b.ca", otp: lastCode() });

    expect((await whoami(verified))?.user.email).toBe("a@b.ca");
    expect((await post("/sign-in/email", credentials)).status).toBe(200);
  });

  it("drops a password set by someone who never confirmed the email", async () => {
    await post("/sign-up/email", { email: "victim@b.ca", password: "attacker password", name: "" });
    await post("/email-otp/send-verification-otp", { email: "victim@b.ca", type: "sign-in" });
    await post("/sign-in/email-otp", { email: "victim@b.ca", otp: lastCode() });

    const attempt = await post("/sign-in/email", { email: "victim@b.ca", password: "attacker password" });

    expect(attempt.status).toBe(401);
  });

  it("doesn't reveal that an email already has an account", async () => {
    await post("/email-otp/send-verification-otp", { email: "a@b.ca", type: "sign-in" });
    await post("/sign-in/email-otp", { email: "a@b.ca", otp: lastCode() });

    const response = await post("/sign-up/email", { email: "a@b.ca", password: "correct horse", name: "" });

    expect(response.status).toBe(200);
    expect(inbox.at(-1)!.subject).toBe("You already have a Better TTB account");
  });

  it("resets a password and signs out other sessions", async () => {
    await post("/email-otp/send-verification-otp", { email: "a@b.ca", type: "sign-in" });
    await post("/sign-in/email-otp", { email: "a@b.ca", otp: lastCode() });
    await post("/email-otp/request-password-reset", { email: "a@b.ca" });
    await post("/email-otp/reset-password", { email: "a@b.ca", otp: lastCode(), password: "new password" });

    const { results } = await env.ACCOUNTS_DB!.prepare('SELECT id FROM "session"').all();

    expect(results).toHaveLength(0);
    expect((await post("/sign-in/email", { email: "a@b.ca", password: "new password" })).status).toBe(200);
  });

  it("rejects requests from other sites", async () => {
    const response = await post(
      "/sign-in/email",
      { email: "a@b.ca", password: "whatever1" },
      { Origin: "https://evil.example", Cookie: "x=1" },
    );

    expect(response.status).toBe(403);
  });

  it("deletes the synced plans along with the account", async () => {
    await post("/email-otp/send-verification-otp", { email: "a@b.ca", type: "sign-in" });
    const signedIn = await post("/sign-in/email-otp", { email: "a@b.ca", otp: lastCode() });
    const { user } = (await whoami(signedIn))!;
    await writeLibrary(env.ACCOUNTS_DB!, user.id, { rev: 0, data: { plans: [] } });

    expect((await post("/delete-user", {}, { Cookie: cookies(signedIn) })).status).toBe(200);

    const { results } = await env.ACCOUNTS_DB!.prepare("SELECT * FROM library").all();
    expect(results).toHaveLength(0);
  });
});

describe("signing in with Google", () => {
  beforeEach(() => {
    auth = createAuth(
      { ...env, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
      async (to, email) => void inbox.push({ to, ...email }),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Goes to Google and back, as someone whose picture there is `picture`. */
  async function signInWithGoogle(picture: string, email = "a@b.ca") {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { sub: "g1", email, email_verified: true, name: "A", picture };

    vi.stubGlobal("fetch", async () =>
      Response.json({
        access_token: "token",
        token_type: "Bearer",
        id_token: `${encode({ alg: "none" })}.${encode(claims)}.x`,
      }),
    );

    const start = await post("/sign-in/social", { provider: "google", callbackURL: "/" });
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get("state");

    return auth.handler(
      new Request(`${ORIGIN}/api/auth/callback/google?code=code&state=${state}`, {
        headers: { Cookie: cookies(start) },
      }),
    );
  }

  it("keeps the picture up to date", async () => {
    expect((await whoami(await signInWithGoogle("https://lh3.googleusercontent.com/old")))?.user.image).toBe(
      "https://lh3.googleusercontent.com/old",
    );
    expect((await whoami(await signInWithGoogle("https://lh3.googleusercontent.com/new")))?.user.image).toBe(
      "https://lh3.googleusercontent.com/new",
    );
  });

  it("keeps the account's own email when the one at Google changes", async () => {
    const before = await whoami(await signInWithGoogle("https://lh3.googleusercontent.com/old"));
    await post("/email-otp/send-verification-otp", { email: "taken@b.ca", type: "sign-in" });
    await post("/sign-in/email-otp", { email: "taken@b.ca", otp: lastCode() });

    const after = await whoami(await signInWithGoogle("https://lh3.googleusercontent.com/new", "taken@b.ca"));

    expect(after?.user).toMatchObject({
      id: before!.user.id,
      email: "a@b.ca",
      image: "https://lh3.googleusercontent.com/new",
    });
  });

  it("adds the picture to an account made with an email code", async () => {
    await post("/email-otp/send-verification-otp", { email: "a@b.ca", type: "sign-in" });
    const before = await whoami(await post("/sign-in/email-otp", { email: "a@b.ca", otp: lastCode() }));
    const after = await whoami(await signInWithGoogle("https://lh3.googleusercontent.com/a"));

    expect(before?.user.image).toBeFalsy();
    expect(after?.user).toMatchObject({ id: before!.user.id, image: "https://lh3.googleusercontent.com/a" });
  });
});

describe("profilePictures", () => {
  // The hash from Gravatar's documentation.
  const gravatar =
    "https://gravatar.com/avatar/84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee?d=404&s=96";
  const email = " MyEmailAddress@example.com ";

  it("tries Google first, then Gravatar", async () => {
    const image = "https://lh3.googleusercontent.com/a/x=s96-c";

    expect(await profilePictures({ email, image })).toEqual([image, gravatar]);
    expect(await profilePictures({ email, image: null })).toEqual([gravatar]);
  });

  it("ignores a picture that isn't from Google", async () => {
    for (const image of [
      "https://evil.example/pixel.gif",
      "https://googleusercontent.com.evil.example/a",
      "http://lh3.googleusercontent.com/a",
      "nonsense",
    ]) {
      expect(await profilePictures({ email, image })).toEqual([gravatar]);
    }
  });
});

describe("configuredSignInMethods", () => {
  it("offers only what is set up", () => {
    expect(configuredSignInMethods(env)).toEqual({ google: false, email: true });
    expect(configuredSignInMethods({ ...env, BETTER_AUTH_SECRET: "" })).toEqual({ google: false, email: false });
    expect(
      configuredSignInMethods({ ...env, AUTH_EMAIL_FROM: "", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" }),
    ).toEqual({ google: true, email: false });
  });
});

describe("limitAuthRequest", () => {
  const request = (path: string, body: unknown) =>
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "cf-connecting-ip": "1.2.3.4" },
      body: JSON.stringify(body),
    });

  it("counts by address and by email, with emails limited separately", async () => {
    const keys: string[] = [];
    const limiter = (name: string, success = true) =>
      ({
        limit: async ({ key }: { key: string }) => {
          keys.push(`${name} ${key}`);
          return { success };
        },
      }) as RateLimit;
    const limited = { ...env, AUTH_RATE_LIMIT: limiter("auth"), AUTH_EMAIL_RATE_LIMIT: limiter("email", false) };

    expect(await limitAuthRequest(limited, request("/sign-in/email", { email: " A@b.ca" }))).toBeNull();
    expect(
      (await limitAuthRequest(limited, request("/email-otp/send-verification-otp", { email: "a@b.ca" })))?.status,
    ).toBe(429);
    expect(keys).toEqual([
      "auth ip:/api/auth/sign-in/email:1.2.3.4",
      "auth try:a@b.ca",
      "auth ip:/api/auth/email-otp/send-verification-otp:1.2.3.4",
      "email send:a@b.ca",
    ]);
  });
});

describe("parseLibraryWrite", () => {
  it("rejects anything that isn't a library", () => {
    const valid = { userId: "u", rev: 0, data: { version: 1, plans: [] } };

    expect(parseLibraryWrite(JSON.stringify(valid))).toEqual(valid);
    expect(parseLibraryWrite("{")).toEqual({ error: "invalid" });
    expect(parseLibraryWrite(JSON.stringify({ ...valid, rev: -1 }))).toEqual({ error: "invalid" });
    expect(parseLibraryWrite(JSON.stringify({ ...valid, data: { version: 1 } }))).toEqual({ error: "invalid" });
    expect(parseLibraryWrite(" ".repeat(MAX_LIBRARY_BYTES + 1))).toEqual({ error: "too_large" });
  });
});
