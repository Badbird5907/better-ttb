import { Bug, Check, MessageSquare, Send } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FEEDBACK_INBOX, FEEDBACK_MAX_LENGTH, FEEDBACK_TYPES, normalizeEmailDomain, type FeedbackType } from "@/lib/feedback";

export function FeedbackDialog({ initialEmail, onClose, returnFocusRef }: {
  initialEmail: string;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const [type, setType] = React.useState<FeedbackType>("feedback");
  const [email, setEmail] = React.useState(initialEmail);
  const [message, setMessage] = React.useState("");
  const [challenge, setChallenge] = React.useState<string>();
  const [code, setCode] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState("");
  const address = email.trim();
  const bug = type === "bug";
  const needsCode = !initialEmail || normalizeEmailDomain(address) !== normalizeEmailDomain(initialEmail);
  // PR previews have neither an email binding nor access to the accounts DB.
  const preview = import.meta.env.VITE_WORKER_PREVIEW;
  const action = preview ? "Open email app" : challenge ? "Verify and send" :
    needsCode ? "Email me a code" : bug ? "Send bug report" : "Send feedback";

  function edit() {
    setChallenge(undefined);
    setCode("");
    setError("");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !message.trim()) return;
    if (preview) {
      const subject = encodeURIComponent(`[Better TTB] ${FEEDBACK_TYPES[type]}`);
      window.location.href = `mailto:${FEEDBACK_INBOX}?cc=${encodeURIComponent(address)}&subject=${subject}&body=${encodeURIComponent(message.trim())}`;
      return;
    }
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, email: address, message: message.trim(), ...(challenge && { challenge, code }) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 202) {
        const data = await response.json() as { challenge: string };
        setChallenge(data.challenge);
      } else if (response.status === 200 && (await response.json() as { sent: boolean }).sent) {
        setSent(true);
      } else if (response.status === 422) {
        setError("That code is incorrect or expired. Try again or go back to request a new code.");
      } else if (response.status === 429) {
        setError("Too many attempts. Please wait a minute and try again.");
      } else if (response.status === 400) {
        setError("Check your email address and message.");
      } else if (response.status === 503) {
        setError("Email sending is unavailable on this site.");
      } else {
        throw new Error("Delivery failed");
      }
    } catch {
      edit();
      setError("We couldn’t confirm delivery. Check your inbox before trying again." +
        (challenge ? " If you retry, request a new code." : ""));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent
        className="ph-no-capture ph-mask max-h-[92dvh] overflow-y-auto p-4 sm:max-w-md sm:p-6"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>
            {sent ? "Thanks for your feedback" : challenge ? "Check your email" : "Send feedback"}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {sent ? `We sent a copy to ${address}.`
              : challenge ? `Enter the six-digit code we sent to ${address}. It expires in 10 minutes.`
              : preview ? `This preview opens a draft to ${FEEDBACK_INBOX} in your email app, with you copied.`
              : `We’ll send your message to ${FEEDBACK_INBOX} and copy you.`}
          </DialogDescription>
        </DialogHeader>
        {sent ? (
          <DialogFooter>
            <Button autoFocus onClick={onClose}><Check /> Done</Button>
          </DialogFooter>
        ) : (
          <form className="grid min-w-0 gap-4 text-sm" onSubmit={submit}>
            {challenge ? (
              <label className="grid gap-2 font-medium">
                Verification code
                <Input
                  autoFocus required inputMode="numeric" autoComplete="one-time-code"
                  pattern="[0-9]{6}" maxLength={6} value={code}
                  onChange={(event) => setCode(event.target.value)} disabled={pending}
                />
              </label>
            ) : (
              <>
                <div role="group" aria-label="Message type" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                  {(["feedback", "bug"] as const).map((kind) => (
                    <Button
                      type="button" key={kind} variant="ghost" disabled={pending}
                      aria-pressed={type === kind} onClick={() => setType(kind)}
                      className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-pressed:ring-1 aria-pressed:ring-border"
                    >
                      {kind === "bug" ? <Bug /> : <MessageSquare />}
                      {FEEDBACK_TYPES[kind]}
                    </Button>
                  ))}
                </div>
                <label className="grid gap-2 font-medium">
                  Your email
                  <Input type="email" required autoComplete="email" maxLength={254} value={email}
                    onChange={(event) => setEmail(event.target.value)} disabled={pending} />
                </label>
                <label className="grid gap-2 font-medium">
                  {bug ? "What went wrong?" : "Your feedback"}
                  <textarea
                    className="min-h-32 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-base font-normal shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
                    placeholder={bug ? "What did you do, what happened, and what did you expect?" : "What’s working well? What could we improve?"}
                    required maxLength={FEEDBACK_MAX_LENGTH} value={message}
                    onChange={(event) => setMessage(event.target.value)} disabled={pending}
                  />
                </label>
                {!preview && needsCode && (
                  <p className="-mt-2 text-xs text-muted-foreground">We’ll email you a code to confirm your address. No account needed.</p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error} You can also <a className="underline" href={`mailto:${FEEDBACK_INBOX}`}>email us directly</a>.
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={challenge ? edit : onClose} disabled={pending}>
                {challenge ? "Back" : "Cancel"}
              </Button>
              <Button type="submit" disabled={pending || !address || !message.trim() || (!!challenge && code.length !== 6)}>
                <Send />
                {pending ? "Sending…" : action}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
