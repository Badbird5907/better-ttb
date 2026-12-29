import { FEEDBACK_INBOX, FEEDBACK_MAX_LENGTH, FEEDBACK_TYPES, normalizeEmailDomain } from "@/lib/feedback";
import { getSignedInUser } from "@/server/auth";
import { bindings } from "@/server/env";

const MAX_BYTES = 32 * 1024;
const CODE_MINUTES = 10;

async function digest(id: string, email: string, code: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([id, normalizeEmailDomain(email), code]));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function issueCode(db: D1Database, email: string) {
  const id = crypto.randomUUID();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
  await db.batch([
    db.prepare("DELETE FROM feedback_challenges WHERE expires_at <= unixepoch() OR attempts_left <= 0"),
    db.prepare(
      `INSERT INTO feedback_challenges (id, digest, expires_at, attempts_left)
       VALUES (?, ?, unixepoch() + ?, 5)`,
    ).bind(id, await digest(id, email, code), CODE_MINUTES * 60),
  ]);
  return { id, code };
}

async function consumeCode(db: D1Database, id: string, email: string, code: string) {
  // A single transaction consumes a match exactly once, or charges a failed attempt.
  const [match] = await db.batch([
    db.prepare(
      `DELETE FROM feedback_challenges
       WHERE id = ? AND digest = ? AND expires_at > unixepoch() AND attempts_left > 0`,
    ).bind(id, await digest(id, email, code)),
    db.prepare("UPDATE feedback_challenges SET attempts_left = attempts_left - 1 WHERE id = ? AND attempts_left > 0").bind(id),
  ]);
  return match!.meta.changes === 1;
}

function emailBody(text: string) {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return {
    text,
    html: `<!doctype html><html lang="en"><body style="font:16px/1.5 system-ui,sans-serif">${escaped.replaceAll("\n", "<br>")}</body></html>`,
  };
}

function validEmail(email: string) {
  return email.length <= 254 && email.indexOf("@") <= 64 &&
    /^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email);
}

// Group known aliases only for throttling. Proof and delivery use the actual address.
function recipientKey(email: string) {
  const address = email.toLowerCase();
  const [local, domain] = address.split("@");
  const untagged = local!.split("+")[0]!;
  switch (domain) {
    case "gmail.com":
    case "googlemail.com":
      return untagged.replaceAll(".", "") + "@gmail.com";
    case "outlook.com":
    case "hotmail.com":
    case "live.com":
      return untagged + "@" + domain;
    default:
      return address;
  }
}

export async function submitFeedback(request: Request): Promise<Response> {
  const { EMAIL, FEEDBACK_EMAIL_FROM, ACCOUNTS_DB, AUTH_URL, AUTH_EMAIL_RATE_LIMIT } = bindings;
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const respond = (status: number, body: object) => Response.json(body, { status, headers });
  const origin = new URL(request.url).origin;
  if (request.headers.get("Origin") !== origin || (AUTH_URL && new URL(AUTH_URL).origin !== origin)) {
    return respond(403, { error: "origin" });
  }
  if (!EMAIL || !FEEDBACK_EMAIL_FROM || !ACCOUNTS_DB) return respond(503, { error: "unavailable" });
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") {
    return respond(415, { error: "invalid" });
  }
  if (Number(request.headers.get("Content-Length")) > MAX_BYTES) return respond(413, { error: "size" });

  let input: Record<string, unknown>;
  try {
    const reader = request.body?.getReader();
    if (!reader) return respond(400, { error: "invalid" });
    const buffer = new Uint8Array(MAX_BYTES);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > MAX_BYTES) {
        await reader.cancel();
        return respond(413, { error: "size" });
      }
      buffer.set(value, size);
      size += value.length;
    }
    input = JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
  } catch {
    return respond(400, { error: "invalid" });
  }

  const { type, email, message, challenge, code } = input ?? {};
  if ((type !== "feedback" && type !== "bug") ||
      typeof email !== "string" || !validEmail(email) ||
      typeof message !== "string" || !message.trim() || message.length > FEEDBACK_MAX_LENGTH) {
    return respond(400, { error: "invalid" });
  }

  const verifying = challenge !== undefined || code !== undefined;
  if (verifying && (typeof challenge !== "string" || challenge.length !== 36 ||
      typeof code !== "string" || !/^\d{6}$/.test(code))) {
    return respond(400, { error: "invalid" });
  }

  try {
    const ip = request.headers.get("CF-Connecting-IP");
    const checks = await Promise.all([
      bindings.AUTH_RATE_LIMIT?.limit({ key: `feedback:ip:${ip ?? "local"}` }),
      AUTH_EMAIL_RATE_LIMIT?.limit({ key: `feedback:${challenge ? "verify" : "send"}:${recipientKey(email)}` }),
    ]);
    if (checks.some((check) => check && !check.success)) {
      headers.set("Retry-After", "60");
      return respond(429, { error: "limited" });
    }

    const from = { name: "Better TTB", email: FEEDBACK_EMAIL_FROM };
    const { user, emailVerified, cookies } = await getSignedInUser(request, { fresh: true });
    cookies.getSetCookie().forEach((cookie) => headers.append("Set-Cookie", cookie));

    // Only a verified recipient can receive user-written text through our sender.
    if (!emailVerified || !user || normalizeEmailDomain(user.email) !== normalizeEmailDomain(email)) {
      if (typeof challenge !== "string" || typeof code !== "string") {
        const issued = await issueCode(ACCOUNTS_DB, email);
        await EMAIL.send({
          from, to: email,
          subject: `${issued.code} is your Better TTB feedback code`,
          ...emailBody(
            `Enter ${issued.code} in Better TTB to send your report and receive a copy.\n\n` +
            `It expires in ${CODE_MINUTES} minutes. If you didn't request this code, ignore this email.`,
          ),
        });
        return respond(202, { challenge: issued.id });
      }
      if (!(await consumeCode(ACCOUNTS_DB, challenge, email, code))) {
        return respond(422, { error: "code" });
      }
    }

    const label = FEEDBACK_TYPES[type];
    await EMAIL.send({
      from, to: FEEDBACK_INBOX, cc: email, replyTo: email,
      subject: `[Better TTB] ${label}`,
      ...emailBody(`${label} from ${email}\n\n${message.trim()}`),
    });
    return respond(200, { sent: true });
  } catch {
    // Provider errors may contain the submitter’s email address.
    return respond(502, { error: "delivery" });
  }
}
