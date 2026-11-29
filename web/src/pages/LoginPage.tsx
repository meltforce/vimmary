import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CheckIcon, WarningIcon } from "../components/icons.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { InlineError } from "../components/states.tsx";
import { ApiError, fetchLoginMethods, fetchSession, login } from "../api.ts";
import "./login.css";

/** The `error` codes pkg/auth puts on the redirect back to this page. */
const ERRORS: Record<string, string> = {
  invalid_state: "The sign-in took too long or was started in another tab. Try again.",
  oidc_unavailable: "The sign-in provider cannot be reached right now.",
  oidc_denied: "The sign-in provider refused the request.",
  oidc_failed: "The sign-in provider's answer could not be verified. Try again.",
  no_account: "There is no vimmary account for this login, or it is disabled. Ask the admin for access.",
  identity_in_use: "That login is already linked to another vimmary account.",
  login_failed: "Signing in failed. Try again.",
};

/** Only a local path is a valid return target, never another origin. */
function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/login")) return "/";
  return next;
}

/**
 * The login page renders outside Layout: the header's nav would fetch the inbox
 * count, which answers 401 without a session. Only the wordmark is drawn.
 */
export default function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const errorCode = params.get("error");
  // Set by sign-out: without it the redirect below would sign the user straight
  // back in: the provider (tsidp) signs a known browser in without asking.
  const signedOut = params.has("signed_out");

  const methods = useQuery({ queryKey: ["auth", "methods"], queryFn: fetchLoginMethods, retry: false });
  const session = useQuery({ queryKey: ["auth", "me"], queryFn: fetchSession, retry: false });

  // With OIDC as the only method the page has nothing to ask, so it hands over
  // to the provider at once. An error code stops it, or a refusal would loop.
  const only = methods.data?.length === 1 && methods.data[0].type === "oidc" ? methods.data[0] : null;
  const autoStart = only && !errorCode && !signedOut && session.data === null ? only.start_url : null;
  useEffect(() => {
    if (autoStart) window.location.replace(`${autoStart}?next=${encodeURIComponent(next)}`);
  }, [autoStart, next]);

  const errorText = errorCode ? (ERRORS[errorCode] ?? `Signing in failed (${errorCode}).`) : "";

  return (
    <div className="shell">
      <header className="header">
        <a href="/" className="wordmark">
          vimmary
        </a>
      </header>
      <main className="login">
        <div className="login-col">
          <div className="label">{window.location.host}</div>
          <h1>Sign in</h1>

          {errorText ? (
            <div role="alert" className="login-note is-error">
              <WarningIcon size={16} />
              <p>
                <strong>Sign-in failed.</strong> {errorText}
              </p>
            </div>
          ) : null}
          {signedOut && !errorCode ? (
            <div role="status" className="login-note">
              <CheckIcon size={16} />
              <p>You are signed out.</p>
            </div>
          ) : null}

          {session.data ? (
            <Handover text={<>Signed in as <strong>{session.data.login}</strong>.</>} href={next} action="Continue" />
          ) : autoStart && only ? (
            <div aria-busy="true" className="login-wait">
              <span className="login-wait-bar" aria-hidden>
                <span />
              </span>
              <span>Taking you to {only.display_name}…</span>
            </div>
          ) : methods.isPending || session.isPending ? (
            <div aria-busy="true" aria-label="Loading sign-in methods" className="login-loading">
              <Skel w="100%" h={48} />
            </div>
          ) : methods.error ? (
            <div style={{ marginTop: 12 }}>
              <InlineError error={methods.error} onRetry={() => methods.refetch()} />
            </div>
          ) : methods.data === null ? (
            <Handover
              text="This instance has no login. It identifies you through Tailscale."
              href="/"
              action="Open vimmary"
            />
          ) : (
            <Methods methods={methods.data} next={next} />
          )}
        </div>
      </main>
    </div>
  );
}

/** A sentence and the one way on: already signed in, or nothing to sign in to. */
function Handover({ text, href, action }: { text: ReactNode; href: string; action: string }) {
  return (
    <div className="login-handover">
      <p>{text}</p>
      <a className="btn btn-primary" href={href}>
        {action}
      </a>
    </div>
  );
}

function Methods({ methods, next }: { methods: Awaited<ReturnType<typeof fetchLoginMethods>> & object; next: string }) {
  const oidc = methods.filter((m) => m.type === "oidc");
  const password = methods.some((m) => m.type === "password");
  return (
    <>
      {oidc.map((m) => (
        <a key={m.start_url} className="btn btn-primary login-oidc" href={`${m.start_url}?next=${encodeURIComponent(next)}`}>
          <svg
            width={16}
            height={16}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M10 17l5-5-5-5M15 12H3M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5" />
          </svg>
          Sign in with {m.display_name}
        </a>
      ))}
      {oidc.length > 0 && password ? <div className="login-or">or with a password</div> : null}
      {password ? <PasswordForm next={next} primary={oidc.length === 0} /> : null}
    </>
  );
}

function PasswordForm({ next, primary }: { next: string; primary: boolean }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
      // A full load, so every query starts over with the new session.
      window.location.assign(next);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      setError(
        status === 401
          ? "Wrong username or password."
          : status === 403
            ? "This account is disabled or has no access."
            : status === 429
              ? "Too many failed attempts. Wait a few minutes and try again."
              : (err as Error).message,
      );
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={primary ? "login-form is-first" : "login-form"}>
      <div className="login-field">
        <label htmlFor="login-username">Username</label>
        <input
          id="login-username"
          className="input"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          autoFocus
        />
      </div>
      <div className="login-field">
        <label htmlFor="login-password">Password</label>
        <input
          id="login-password"
          className="input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-error" : undefined}
          required
        />
        {error ? (
          <p id="login-error" className="login-error" role="alert">
            <svg
              width={14}
              height={14}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16v.5" />
            </svg>
            {error}
          </p>
        ) : null}
      </div>
      {/* The one way in is the ink button; beside a provider button it is the
          second choice and drawn as one. */}
      <button
        type="submit"
        className={primary ? "btn btn-primary login-submit" : "btn login-submit"}
        disabled={busy || !username || !password}
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
