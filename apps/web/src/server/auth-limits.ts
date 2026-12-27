import type { Env } from "@/server/env";

/** Requests that make us send an email. */
const SENDS_EMAIL = new Set([
  "/api/auth/sign-up/email",
  "/api/auth/email-otp/send-verification-otp",
  "/api/auth/email-otp/request-password-reset",
  "/api/auth/forget-password/email-otp",
  "/api/auth/send-verification-email",
]);

/**
 * Limits sign-in attempts by address and by the email being tried. The first is
 * loose because a whole residence can share one address. The second is what
 * slows down guessing one person's password or flooding their inbox.
 *
 * Returns the response to send when the request is over a limit.
 */
export async function limitAuthRequest(env: Env, request: Request): Promise<Response | null> {
  const { pathname } = new URL(request.url);

  if (request.method !== "POST" || pathname === "/api/auth/sign-out") {
    return null;
  }

  const ip = request.headers.get("cf-connecting-ip");
  const email = await requestedEmail(request);
  const checks = [
    ...(ip ? [env.AUTH_RATE_LIMIT?.limit({ key: `ip:${pathname}:${ip}` })] : []),
    ...(email
      ? [
          SENDS_EMAIL.has(pathname)
            ? env.AUTH_EMAIL_RATE_LIMIT?.limit({ key: `send:${email}` })
            : env.AUTH_RATE_LIMIT?.limit({ key: `try:${email}` }),
        ]
      : []),
  ];
  const results = await Promise.all(checks);

  return results.every((result) => result?.success ?? true)
    ? null
    : Response.json(
        { code: "TOO_MANY_REQUESTS", message: "Too many attempts" },
        { status: 429, headers: { "Retry-After": "60" } },
      );
}

async function requestedEmail(request: Request): Promise<string | null> {
  try {
    const { email } = (await request.clone().json()) as { email?: unknown };

    return typeof email === "string" ? email.trim().toLowerCase().slice(0, 320) : null;
  } catch {
    return null;
  }
}
