import type { Env } from "@/server/env";

/** How long a code works. */
export const CODE_MINUTES = 10;

export interface AuthEmail {
  subject: string;
  text: string;
  html: string;
}

const PURPOSES: Record<string, string> = {
  "sign-in": "sign in to Better TTB",
  "email-verification": "finish creating your Better TTB account",
  "forget-password": "reset your Better TTB password",
};

export function codeEmail(code: string, type: string): AuthEmail {
  const purpose = PURPOSES[type] ?? "continue in Better TTB";

  return {
    subject: `${code} is your Better TTB code`,
    text: `Use this code to ${purpose}:\n\n${code}\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`,
    html: layout(
      `<p>Use this code to ${purpose}:</p>
<p style="font-size:32px;font-weight:600;letter-spacing:6px;margin:24px 0">${code}</p>
<p style="color:#666">It works for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
    ),
  };
}

export function accountExistsEmail(): AuthEmail {
  const message =
    "Someone tried to create a Better TTB account with this email, but you already have one.";
  const next =
    "To sign in, ask for an email code, or continue with Google if you did before. If this wasn't you, you can ignore this email.";

  return {
    subject: "You already have a Better TTB account",
    text: `${message}\n\n${next}`,
    html: layout(`<p>${message}</p><p>${next}</p>`),
  };
}

export async function sendAuthEmail(env: Env, to: string, email: AuthEmail): Promise<void> {
  if (!env.EMAIL || !env.AUTH_EMAIL_FROM) {
    throw new Error("Email sending is not configured");
  }

  try {
    await env.EMAIL.send({
      from: { email: env.AUTH_EMAIL_FROM, name: "Better TTB" },
      to,
      ...email,
    });
  } catch (error) {
    // Sent in the background, so this log is the only trace of a failure. Leave
    // the address and code out of it.
    console.error("Sign-in email failed", {
      code: (error as { code?: unknown }).code,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function layout(body: string): string {
  return `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#111;max-width:480px;margin:0 auto;padding:24px">${body}</body></html>`;
}
