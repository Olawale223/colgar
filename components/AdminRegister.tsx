"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppLink } from "@/components/AppLink";
import styles from "./AdminLogin.module.css";

type SetupDetails = {
  email: string;
  secret: string;
  enrollmentUri: string;
};

export function AdminRegister({ inviteToken }: { inviteToken: string }) {
  const [token, setToken] = useState("");
  const [setup, setSetup] = useState<SetupDetails | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [complete, setComplete] = useState(false);
  const [inviteExpired, setInviteExpired] = useState(false);

  async function initialize(inviteToken: string) {
    setToken(inviteToken);
    if (!/^[A-Za-z0-9_-]{43}$/.test(inviteToken)) {
      setError("This account setup link is invalid or has expired. Ask an administrator for a new invitation.");
      setInviteExpired(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    setInviteExpired(false);
    try {
      const response = await fetch("/api/admin/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", token: inviteToken })
      });
      const result = await response.json() as SetupDetails & { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Account setup could not be started.");
        setInviteExpired(response.status === 410);
        return;
      }
      setSetup(result);
      window.history.replaceState(null, "", "/admin/register");
    } catch (requestError) {
      console.error("Colgar account setup request failed.", requestError);
      setError("Account setup could not be reached. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void initialize(inviteToken);
  }, [inviteToken]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setError("");
    setSubmitting(true);
    const formData = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/admin/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "complete",
          token,
          password: formData.get("password"),
          confirmPassword: formData.get("confirmPassword"),
          code: formData.get("code")
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Account setup could not be completed.");
        return;
      }
      setComplete(true);
    } catch (requestError) {
      console.error("Colgar account registration failed.", requestError);
      setError("Account setup could not be reached. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main" className={styles.main}>
      <section className={styles.card}>
        <span className="eyebrow">Colgar Foundation · Staff</span>
        <h1>Create your account</h1>
        {complete ? (
          <>
            <p>Your staff account is ready. Sign in with your new password and authenticator code.</p>
            <AppLink className={styles.submitButton} href="/admin/login">Continue to sign in</AppLink>
          </>
        ) : loading ? (
          <p role="status">Validating your invitation…</p>
        ) : error && !setup ? (
          <>
            <p className={styles.error} role="alert">{error}</p>
            {inviteExpired ? (
              <p>Staff accounts are created by an administrator. Ask them to send you a fresh setup link.</p>
            ) : (
              <button className={styles.submitButton} type="button" onClick={() => void initialize(inviteToken)}>
                Try account setup again
              </button>
            )}
            <AppLink className={styles.returnLink} href="/admin/login">← Back to sign in</AppLink>
          </>
        ) : setup ? (
          <>
            <p>Set up the invited account for <strong>{setup.email}</strong>.</p>
            <div className={styles.notice}>
              <strong>1. Add your authenticator</strong>
              <p>Open the link on a device with an authenticator app, or enter this setup key manually:</p>
              <a className={styles.returnLink} href={setup.enrollmentUri}>Open authenticator app</a>
              <code className={styles.secret}>{setup.secret}</code>
            </div>
            <form className={styles.form} onSubmit={submit}>
              <label className={styles.label} htmlFor="new-password">Password</label>
              <input className={styles.input} id="new-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
              <label className={styles.label} htmlFor="confirm-password">Confirm password</label>
              <input className={styles.input} id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
              <label className={styles.label} htmlFor="setup-code">Authenticator code</label>
              <input className={styles.input} id="setup-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
              {error && <p className={styles.error} role="alert">{error}</p>}
              <button className={styles.submitButton} type="submit" disabled={submitting}>
                {submitting ? "Creating account…" : "Create account"}
              </button>
            </form>
          </>
        ) : null}
      </section>
    </main>
  );
}
