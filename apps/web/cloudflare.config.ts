import { bindings, defineConfig } from "cf/config";

/**
 * Pull request previews only, deployed by `pnpm deploy:preview`. Production is
 * deployed by Alchemy (see alchemy.run.ts), so keep the bindings in step.
 *
 * Previews read and write the live database and KV namespace. They have no
 * ADMIN_TOKEN, so the admin scrape endpoint rejects every request, and cron
 * triggers never run on a preview. Accounts are off too: there is no
 * ACCOUNTS_DB, so unreviewed code can't reach people's saved plans.
 */
export default defineConfig({
  accountId: "17b9ede6e77357f4ccea0f728476081d",
  worker: {
    name: "better-ttb-web-prod",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-08-01",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ id: "b2547a73-051b-4035-acde-a852f3045e66" }),
      KV: bindings.kv({ id: "83b6e36a92b14e11958f1530d8723e8b" }),
      // Its own namespace, so previews don't use up production's limit.
      COURSE_REFRESH_RATE_LIMIT: bindings.rateLimit({
        namespace: "1002",
        simple: { limit: 20, period: 60 },
      }),
      SESSIONS: bindings.text("20269,20271,20269-20271"),
    },
  },
});
