import { fileURLToPath } from "node:url";

import { createLocalD1 } from "./local-d1";

interface StoredKvValue {
  value: string | ArrayBuffer;
  expiresAt: number | null;
}

const kvStore = new Map<string, StoredKvValue>();

export const env = {
  DB: createLocalD1(
    process.env.VITEST
      ? ":memory:"
      : fileURLToPath(new URL("../../.wrangler/local-catalog.sqlite", import.meta.url)),
    fileURLToPath(new URL("../../migrations", import.meta.url)),
  ),
  KV: createMemoryKv(),
  COURSE_REFRESH_RATE_LIMIT: {
    async limit(): Promise<{ success: boolean }> {
      return { success: true };
    },
  },
  SESSIONS: "20269,20271,20269-20271",
  ADMIN_TOKEN: "dev-admin-token",
  ACCOUNTS_DB: createLocalD1(
    process.env.VITEST
      ? ":memory:"
      : fileURLToPath(new URL("../../.wrangler/local-accounts.sqlite", import.meta.url)),
    fileURLToPath(new URL("../../migrations-accounts", import.meta.url)),
  ),
  BETTER_AUTH_SECRET: "local-development-only-not-a-real-secret",
  // Google sign-in needs real credentials, with
  // http://localhost:<port>/api/auth/callback/google as a redirect URI.
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  AUTH_EMAIL_FROM: "login@localhost",
  FEEDBACK_EMAIL_FROM: "feedback@localhost",
  EMAIL: {
    /** Simulate delivery for sign-in and feedback. Never print report text. */
    async send({ to, subject }: EmailMessageBuilder): Promise<EmailSendResult> {
      console.info(`[local email] to ${JSON.stringify(to)}: ${subject}`);
      return { messageId: "local" };
    },
  },
};

export function waitUntil(promise: Promise<unknown>): void {
  void promise.catch((error: unknown) => {
    console.warn("Local Worker background task failed", error);
  });
}

function createMemoryKv(): KVNamespace {
  return {
    async get(
      key: string,
      type?: "text" | "arrayBuffer",
    ): Promise<string | ArrayBuffer | null> {
      const entry = kvStore.get(key);

      if (!entry) {
        return null;
      }

      if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
        kvStore.delete(key);
        return null;
      }

      if (type === "arrayBuffer") {
        return typeof entry.value === "string"
          ? new TextEncoder().encode(entry.value).buffer
          : entry.value;
      }
      return typeof entry.value === "string"
        ? entry.value
        : new TextDecoder().decode(entry.value);
    },
    async put(
      key: string,
      value: string | ArrayBuffer,
      options?: { expirationTtl?: number },
    ): Promise<void> {
      kvStore.set(key, {
        value,
        expiresAt: options?.expirationTtl
          ? Date.now() + options.expirationTtl * 1000
          : null,
      });
    },
    async delete(key: string): Promise<void> {
      kvStore.delete(key);
    },
  } as unknown as KVNamespace;
}
