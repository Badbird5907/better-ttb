import { waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";

import {
  CODE_MINUTES,
  accountExistsEmail,
  codeEmail,
  sendAuthEmail,
  type AuthEmail,
} from "@/server/auth-email";
import { bindings, type Env } from "@/server/env";
import { profilePictures } from "@/server/profile-pictures";

export interface SignInMethods {
  google: boolean;
  /** Codes and passwords. Both need email: a password account confirms its address. */
  email: boolean;
}

const DAY_SECONDS = 24 * 60 * 60;

/** Which ways to sign in this deployment is set up for. */
export function configuredSignInMethods(env: Env): SignInMethods {
  if (!env.ACCOUNTS_DB || !env.BETTER_AUTH_SECRET) {
    return { google: false, email: false };
  }

  return {
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    email: Boolean(env.EMAIL && env.AUTH_EMAIL_FROM),
  };
}

export function createAuth(
  env: Env,
  sendEmail: (to: string, email: AuthEmail) => Promise<void> = (to, email) =>
    sendAuthEmail(env, to, email),
) {
  const methods = configuredSignInMethods(env);

  return betterAuth({
    appName: "Better TTB",
    // Local development runs on whichever port is free.
    baseURL: env.AUTH_URL || {
      allowedHosts: ["localhost:*", "127.0.0.1:*"],
      protocol: "http",
    },
    secret: env.BETTER_AUTH_SECRET,
    database: env.ACCOUNTS_DB,
    session: {
      // Long enough to last between enrolment periods.
      expiresIn: 90 * DAY_SECONDS,
      updateAge: 7 * DAY_SECONDS,
      // Keeps most requests from reading the session out of D1.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    emailAndPassword: {
      enabled: methods.email,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      // The sign-up response is the same either way, so it doesn't reveal who
      // has an account. The person who owns the address gets told by email.
      onExistingUserSignUp: async ({ user }) => {
        waitUntil(sendEmail(user.email, accountExistsEmail()));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
    },
    socialProviders: methods.google
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!,
            clientSecret: env.GOOGLE_CLIENT_SECRET!,
            prompt: "select_account",
            // Picks up a new picture, and adds one to accounts made by email.
            overrideUserInfoOnSignIn: true,
          },
        }
      : {},
    account: { encryptOAuthTokens: true },
    user: { deleteUser: { enabled: true } },
    databaseHooks: {
      user: {
        update: {
          // Accounts keep the email they were made with. Otherwise a new one at
          // Google would be copied over, which fails if another account has it.
          before: async () => ({ data: { email: undefined } }),
        },
      },
    },
    plugins: methods.email
      ? [
          emailOTP({
            overrideDefaultEmailVerification: true,
            expiresIn: CODE_MINUTES * 60,
            allowedAttempts: 5,
            storeOTP: "hashed",
            sendVerificationOTP: ({ email, otp, type }) =>
              sendEmail(email, codeEmail(otp, type)),
          }),
        ]
      : [],
    // `limitAuthRequest` does this with Cloudflare's rate limiter instead. The
    // built-in one counts in memory, which Workers don't share, or in D1.
    rateLimit: { enabled: false },
    advanced: {
      // The default, except that Better Auth would turn the check off in tests.
      disableOriginCheck: false,
      backgroundTasks: { handler: waitUntil },
      ipAddress: { disableIpTracking: true },
    },
    telemetry: { enabled: false },
  });
}

let auth: ReturnType<typeof createAuth> | null = null;

/** `null` when this deployment has no accounts, such as a pull request preview. */
export function getAuth() {
  const methods = configuredSignInMethods(bindings);

  if (!methods.google && !methods.email) {
    return null;
  }

  auth ??= createAuth(bindings);
  return auth;
}

export interface SignedInUser {
  id: string;
  email: string;
  /** Addresses to try for a profile picture, best first. */
  pictures: string[];
}

/**
 * The signed-in user, with any cookies to pass on. Those renew the cached
 * session, so dropping them would send every later request to D1.
 */
export async function getSignedInUser(
  request: Request,
  { fresh = false } = {},
): Promise<{ user: SignedInUser | null; emailVerified: boolean; cookies: Headers }> {
  const session = await getAuth()?.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: fresh },
    returnHeaders: true,
  });
  const cookies = new Headers();

  session?.headers.getSetCookie().forEach((cookie) => cookies.append("Set-Cookie", cookie));

  const user = session?.response?.user;

  return {
    user: user
      ? { id: user.id, email: user.email, pictures: await profilePictures(user) }
      : null,
    emailVerified: user?.emailVerified === true,
    cookies,
  };
}
