"use client";

import { useState, type FormEvent } from "react";
import { AppLink } from "@/components/AppLink";
import styles from "./AdminLogin.module.css";

export function AdminLogin() {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    const formData = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: formData.get("email"),
          password: formData.get("password"),
          code: formData.get("code")
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Sign-in could not be completed.");
        return;
      }
      window.location.assign("/admin");
    } catch (submitError) {
      console.error("Colgar admin sign-in request failed.", submitError);
      setError("Sign-in could not be reached. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main" className={styles.main}>
      <section className={styles.card}>
        <span className="eyebrow">Colgar Foundation · Staff</span>
        <h1>Admin studio</h1>
        <p>Sign in with your approved staff account and authenticator app.</p>
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.label} htmlFor="staff-email">Email</label>
          <input className={styles.input} id="staff-email" name="email" type="email" autoComplete="username" required maxLength={254} />
          <label className={styles.label} htmlFor="staff-password">Password</label>
          <input className={styles.input} id="staff-password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
          <label className={styles.label} htmlFor="staff-code">Authenticator code</label>
          <input className={styles.input} id="staff-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.submitButton} type="submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className={styles.notice} role="note">Access to this workspace requires an active staff account, a password, and a current authenticator code.</p>
        <p>New to Admin Studio? <AppLink className={styles.inlineLink} href="/admin/register">Create your account with an invitation</AppLink>.</p>
        <AppLink className={styles.returnLink} href="/">← Return to Colgar</AppLink>
      </section>
    </main>
  );
}
