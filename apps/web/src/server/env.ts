import { env } from "cloudflare:workers";

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  COURSE_REFRESH_RATE_LIMIT: RateLimit;
  SESSIONS: string;
  ADMIN_TOKEN: string;
  /**
   * Accounts and synced plans. Its own database, because D1 runs one query at a
   * time: the catalog scraper's bulk writes would hold up everyone's saves.
   */
  ACCOUNTS_DB?: D1Database;
  /** The one origin people can sign in on. Unset only in local development. */
  AUTH_URL?: string;
  BETTER_AUTH_SECRET?: string;
  RIDGE_SECRET_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Sign-in codes come from this address. Email sign-in is off without it. */
  AUTH_EMAIL_FROM?: string;
  FEEDBACK_EMAIL_FROM?: string;
  EMAIL?: SendEmail;
  AUTH_RATE_LIMIT?: RateLimit;
  AUTH_EMAIL_RATE_LIMIT?: RateLimit;
}

export const bindings = env as Env;

const rateLimitBinding = (env as Partial<Env>).COURSE_REFRESH_RATE_LIMIT;
const configuredCourseRefreshRateLimit =
  rateLimitBinding && typeof rateLimitBinding.limit === "function"
    ? rateLimitBinding
    : null;

if (!configuredCourseRefreshRateLimit) {
  console.error("COURSE_REFRESH_RATE_LIMIT binding is not configured");
}

export function getCourseRefreshRateLimit(): RateLimit {
  if (!configuredCourseRefreshRateLimit) {
    throw new Error("COURSE_REFRESH_RATE_LIMIT binding is not configured");
  }
  return configuredCourseRefreshRateLimit;
}
