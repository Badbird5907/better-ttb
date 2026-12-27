import { usePostHog } from "@posthog/react";
import { ArrowLeft } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { loadAccount } from "@/lib/sync/session";
import { useAccountStore } from "@/stores/account";

type Step =
  | { kind: "email" }
  | { kind: "password" }
  | { kind: "create" }
  | { kind: "forgot" }
  | { kind: "code"; purpose: "sign-in" | "verify" | "reset" };

interface AuthError {
  code?: string | undefined;
  status: number;
}

const RESEND_SECONDS = 60;
const MIN_PASSWORD = 8;

const ERRORS: Record<string, string> = {
  INVALID_OTP: "That code isn't right. Check it and try again.",
  OTP_EXPIRED: "That code has expired. Send a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong tries. Send a new code.",
  INVALID_EMAIL: "That doesn't look like an email address.",
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
  PASSWORD_TOO_SHORT: `Use at least ${MIN_PASSWORD} characters.`,
  PASSWORD_TOO_LONG: "That password is too long.",
};

function describeError({ code, status }: AuthError): string {
  return (
    ERRORS[code ?? ""] ??
    (status === 429
      ? "Too many tries. Wait a minute, then try again."
      : "Something went wrong. Check your connection and try again.")
  );
}

export default function SignInForm() {
  const posthog = usePostHog();
  const methods = useAccountStore((state) => state.methods);
  const closeDialog = useAccountStore((state) => state.closeDialog);
  const [step, setStep] = React.useState<Step>({ kind: "email" });
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState(useAccountStore.getState().signInError);
  const [busy, setBusy] = React.useState(false);
  const errorId = React.useId();

  function goTo(next: Step) {
    setStep(next);
    setError(null);
    setCode("");
    if (next.kind !== "code") {
      setPassword("");
    }
  }

  /** Runs a request, showing its error. Resolves to whether it worked. */
  async function attempt(
    request: () => Promise<{ error: AuthError | null }>,
    onError?: (error: AuthError) => boolean,
  ): Promise<boolean> {
    setBusy(true);
    setError(null);

    try {
      const { error: failure } = await request();

      if (failure && !onError?.(failure)) {
        setError(describeError(failure));
      }
      return !failure;
    } catch {
      setError(describeError({ status: 0 }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function finish(method: "code" | "password") {
    setBusy(true);

    if (await loadAccount()) {
      posthog.capture("signed_in", { method });
      closeDialog();
    } else {
      setBusy(false);
      setError("You're signed in, but we couldn't load your account. Reload the page.");
    }
  }

  function requestCode(purpose: "sign-in" | "verify" | "reset") {
    return attempt(() =>
      purpose === "reset"
        ? authClient.emailOtp.requestPasswordReset({ email })
        : authClient.emailOtp.sendVerificationOtp({
            email,
            type: purpose === "verify" ? "email-verification" : "sign-in",
          }),
    );
  }

  async function signInWithPassword() {
    const signedIn = await attempt(
      () => authClient.signIn.email({ email, password }),
      ({ code: reason }) => {
        // The server sends a fresh code whenever this happens.
        if (reason === "EMAIL_NOT_VERIFIED") {
          goTo({ kind: "code", purpose: "verify" });
          return true;
        }
        return false;
      },
    );

    if (signedIn) {
      await finish("password");
    }
  }

  async function submitCode(purpose: "sign-in" | "verify" | "reset") {
    const otp = code.replace(/\D/g, "");

    if (purpose === "sign-in") {
      if (await attempt(() => authClient.signIn.emailOtp({ email, otp }))) {
        await finish("code");
      }
    } else if (purpose === "verify") {
      if (await attempt(() => authClient.emailOtp.verifyEmail({ email, otp }))) {
        await finish("password");
      }
    } else if (
      await attempt(() => authClient.emailOtp.resetPassword({ email, otp, password }))
    ) {
      await signInWithPassword();
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();

    switch (step.kind) {
      case "email":
        if (await requestCode("sign-in")) {
          goTo({ kind: "code", purpose: "sign-in" });
        }
        break;
      case "password":
        await signInWithPassword();
        break;
      case "create":
        if (await attempt(() => authClient.signUp.email({ email, password, name: "" }))) {
          goTo({ kind: "code", purpose: "verify" });
        }
        break;
      case "forgot":
        if (await requestCode("reset")) {
          goTo({ kind: "code", purpose: "reset" });
        }
        break;
      case "code":
        await submitCode(step.purpose);
        break;
    }
  }

  function continueWithGoogle() {
    const { pathname, search } = window.location;
    const success = new URLSearchParams(search);
    success.set("sign-in", "google");
    const failed = new URLSearchParams(search);
    failed.set("sign-in", "failed");

    void attempt(() =>
      authClient.signIn.social({
        provider: "google",
        callbackURL: `${pathname}?${success}`,
        errorCallbackURL: `${pathname}?${failed}`,
      }),
    );
  }

  const errorMessage = (
    <p id={errorId} role="alert" className="text-sm text-destructive empty:hidden">
      {error}
    </p>
  );
  const fieldError = error ? { "aria-invalid": true, "aria-describedby": errorId } : {};

  if (step.kind === "code") {
    return (
      <form onSubmit={submit} className="grid gap-4">
        <p className="text-sm">
          We sent a 6-digit code to <span className="font-medium break-all">{email}</span>.
        </p>
        <Field label="Code">
          <Input
            // A new step is a new form, so focus follows it.
            autoFocus
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            className="text-lg tracking-[0.3em] tabular-nums md:text-lg"
            {...fieldError}
          />
        </Field>
        {step.purpose === "reset" && (
          <PasswordField isNew label="New password" value={password} onChange={setPassword} />
        )}
        {errorMessage}
        <Button type="submit" disabled={busy}>
          {step.purpose === "reset" ? "Save password and sign in" : "Sign in"}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TextButton onClick={() => goTo({ kind: "email" })}>
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back
          </TextButton>
          <ResendButton disabled={busy} onResend={() => requestCode(step.purpose)} />
        </div>
        {step.purpose === "verify" && (
          <p className="text-xs text-muted-foreground">
            Already have an account with this email? Then we sent a note about signing in
            instead of a code.
          </p>
        )}
      </form>
    );
  }

  // Focusing a field on a phone opens the keyboard over the Google button.
  const hasTouch = window.matchMedia("(pointer: coarse)").matches;
  const usesPassword = step.kind === "password" || step.kind === "create";

  return (
    <div className="grid gap-4">
      {methods.google && step.kind !== "forgot" && (
        <Button type="button" variant="outline" disabled={busy} onClick={continueWithGoogle}>
          <GoogleLogo />
          Continue with Google
        </Button>
      )}
      {methods.google && methods.email && step.kind !== "forgot" && (
        <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
          or
        </p>
      )}
      {!methods.email && errorMessage}
      {methods.email && (
        // Keyed so each step starts with focus on what's left to fill in.
        <form key={step.kind} onSubmit={submit} className="grid gap-4">
          <Field label="Email">
            <Input
              autoFocus={!hasTouch && !(usesPassword && email)}
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              {...fieldError}
            />
          </Field>
          {usesPassword && (
            <PasswordField
              autoFocus={!hasTouch && email !== ""}
              isNew={step.kind === "create"}
              label="Password"
              value={password}
              onChange={setPassword}
            />
          )}
          {step.kind === "password" && (
            <div className="-my-2">
              <TextButton onClick={() => goTo({ kind: "forgot" })}>Forgot password?</TextButton>
            </div>
          )}
          {errorMessage}
          <Button type="submit" disabled={busy}>
            {
              {
                email: "Email me a code",
                password: "Sign in",
                create: "Create account",
                forgot: "Email me a reset code",
              }[step.kind]
            }
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {step.kind === "email" ? (
              <TextButton onClick={() => goTo({ kind: "password" })}>
                Use a password instead
              </TextButton>
            ) : (
              <TextButton onClick={() => goTo({ kind: "email" })}>
                Use an email code instead
              </TextButton>
            )}
            {step.kind === "password" && (
              <TextButton onClick={() => goTo({ kind: "create" })}>
                Create an account
              </TextButton>
            )}
            {step.kind === "create" && (
              <TextButton onClick={() => goTo({ kind: "password" })}>
                I have an account
              </TextButton>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function PasswordField({
  label,
  isNew,
  autoFocus = false,
  value,
  onChange,
}: {
  label: string;
  isNew: boolean;
  autoFocus?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const hintId = React.useId();

  return (
    <div className="grid gap-1.5">
      <Field label={label}>
        <Input
          autoFocus={autoFocus}
          type="password"
          required
          minLength={isNew ? MIN_PASSWORD : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={isNew ? "new-password" : "current-password"}
          aria-describedby={isNew ? hintId : undefined}
        />
      </Field>
      {isNew && (
        <p id={hintId} className="text-xs text-muted-foreground">
          At least {MIN_PASSWORD} characters.
        </p>
      )}
    </div>
  );
}

function ResendButton({
  disabled,
  onResend,
}: {
  disabled: boolean;
  onResend: () => Promise<boolean>;
}) {
  const [wait, setWait] = React.useState(RESEND_SECONDS);

  React.useEffect(() => {
    if (wait === 0) {
      return;
    }

    const timer = setTimeout(() => setWait(wait - 1), 1_000);
    return () => clearTimeout(timer);
  }, [wait]);

  return (
    <TextButton
      disabled={disabled || wait > 0}
      onClick={async () => {
        if (await onResend()) {
          setWait(RESEND_SECONDS);
        }
      }}
    >
      {wait > 0 ? (
        <span className="tabular-nums">Send a new code in {wait}s</span>
      ) : (
        "Send a new code"
      )}
    </TextButton>
  );
}

function TextButton(props: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="inline-flex min-h-8 items-center gap-1 rounded-sm text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none"
      {...props}
    />
  );
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.5 5.5 0 0 1-2.4 3.600v3h3.900c2.3-2.1 3.5-5.2 3.5-8.800Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 6-1.1 8-2.900l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.300v3.100A12 12 0 0 0 12 24Z"
      />
      <path fill="#FBBC05" d="M5.3 14.300a7.2 7.2 0 0 1 0-4.600V6.600h-4a12 12 0 0 0 0 10.800l4-3.100Z" />
      <path
        fill="#EA4335"
        d="M12 4.800c1.8 0 3.3.6 4.6 1.800l3.4-3.400A12 12 0 0 0 1.3 6.600l4 3.100c.9-2.9 3.6-4.9 6.7-4.900Z"
      />
    </svg>
  );
}
