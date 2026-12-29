import alchemy from "alchemy";
import {
  D1Database,
  DOStateStore,
  EmailSender,
  KVNamespace,
  RateLimit,
  TanStackStart,
} from "alchemy/cloudflare";

const app = await alchemy("better-ttb", {
  stage: process.env.STAGE ?? "prod",
  password: process.env.ALCHEMY_PASSWORD,
  stateStore: (scope) => new DOStateStore(scope),
});

// Already in ENAM. Alchemy rejects adding a location hint after creation.
const db = await D1Database("db", {
  name: "better-ttb-db",
  migrationsDir: "apps/web/migrations",
  adopt: true,
});

// Accounts and synced plans. Separate from the catalog so the scraper's bulk
// writes never hold up a save, and kept even if this resource is removed.
const accountsDb = await D1Database("accounts-db-enam", {
  name: "better-ttb-accounts-enam",
  primaryLocationHint: "enam",
  migrationsDir: "apps/web/migrations-accounts",
  adopt: true,
  delete: false,
});

const kv = await KVNamespace("kv", {
  title: "better-ttb-kv",
  adopt: true,
});

const courseRefreshRateLimit = RateLimit({
  namespace_id: 1001,
  simple: {
    limit: 20,
    period: 60,
  },
});

// Sign-in attempts, per address and per email. Loose, since a whole residence
// can share one address.
const authRateLimit = RateLimit({
  namespace_id: 1003,
  simple: { limit: 20, period: 60 },
});

// Sign-in emails, per recipient.
const authEmailRateLimit = RateLimit({
  namespace_id: 1004,
  simple: { limit: 3, period: 60 },
});

// Each way to sign in turns on once its settings exist. With no
// BETTER_AUTH_SECRET the app has no accounts and works from the browser alone.
const {
  BETTER_AUTH_SECRET,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  AUTH_EMAIL_FROM,
  RIDGE_SECRET_KEY,
} = process.env;

// Feedback also works when sign-in is Google-only.
const feedbackFrom = process.env.FEEDBACK_EMAIL_FROM || "feedback@evanyu.dev";

export const web = await TanStackStart("web", {
  cwd: "apps/web",
  adopt: true,
  compatibilityDate: "2026-08-01",
  bindings: {
    DB: db,
    KV: kv,
    COURSE_REFRESH_RATE_LIMIT: courseRefreshRateLimit,
    SESSIONS: "20269,20271,20269-20271",
    ADMIN_TOKEN: alchemy.secret(process.env.ADMIN_TOKEN ?? ""),
    ACCOUNTS_DB: accountsDb,
    AUTH_URL: "https://ttb.evanyu.dev",
    AUTH_RATE_LIMIT: authRateLimit,
    AUTH_EMAIL_RATE_LIMIT: authEmailRateLimit,
    ...(RIDGE_SECRET_KEY && { RIDGE_SECRET_KEY: alchemy.secret(RIDGE_SECRET_KEY) }),
    ...(BETTER_AUTH_SECRET && {
      BETTER_AUTH_SECRET: alchemy.secret(BETTER_AUTH_SECRET),
    }),
    ...(GOOGLE_CLIENT_ID &&
      GOOGLE_CLIENT_SECRET && {
        GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: alchemy.secret(GOOGLE_CLIENT_SECRET),
      }),
    ...(AUTH_EMAIL_FROM && { AUTH_EMAIL_FROM }),
    FEEDBACK_EMAIL_FROM: feedbackFrom,
    EMAIL: EmailSender({
      allowedSenderAddresses: [...new Set([feedbackFrom, ...(AUTH_EMAIL_FROM ? [AUTH_EMAIL_FROM] : [])])],
    }),
  },
  crons: ["*/10 * * * *"],
  domains: [
    {
      domainName: "ttb.evanyu.dev",
      adopt: true,
      // The domain is currently bound to the old `better-ttb-web-evanl`
      // worker; this transfers it to this stage's worker.
      overrideExistingOrigin: true,
    },
  ],
});

console.log({ url: web.url });
await app.finalize();
