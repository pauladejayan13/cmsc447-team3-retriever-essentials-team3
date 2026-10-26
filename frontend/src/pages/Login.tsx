import { FormEvent, useState } from "react";
import { auth, AuthUser } from "../api";

export default function Login({ onLogin, notice }: { onLogin: (user: AuthUser) => void; notice?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const user = await auth.login(email.trim(), password);
      setPassword("");
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in. Please try again.");
    } finally { setBusy(false); }
  }

  return <div className="login-page">
    <header className="login-header">
      <div className="login-header-inner">
        <span className="login-wordmark">UMBC<span className="login-wordmark-dot">.</span></span>
        <span className="login-header-label">DEAN OF STUDENTS</span>
      </div>
    </header>
    <main className="login-main">
      <div className="login-heading">
        <span className="login-eyebrow">BASIC NEEDS IMPACT DASHBOARD</span>
        <h1>Log in to your dashboard</h1>
        <p>One place to understand how we support our students.</p>
      </div>
      <section className="login-card" aria-labelledby="account-heading">
        <div className="login-card-title">
          <span className="login-lock" aria-hidden="true"><svg width="23" height="25" viewBox="0 0 24 26" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="11" width="16" height="12" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4M12 16v3"/></svg></span>
          <div><h2 id="account-heading">Dashboard account</h2><p>For authorized staff and leadership</p></div>
        </div>
        {notice && <p className="login-notice" role="status">{notice}</p>}
        <form onSubmit={submit} aria-busy={busy}>
          <label htmlFor="login-email">Email address</label>
          <input id="login-email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={e => setEmail(e.target.value)} disabled={busy} placeholder="you@umbc.edu" />
          <label htmlFor="login-password">Password</label>
          <div className="login-password">
            <input id="login-password" type={visible ? "text" : "password"} autoComplete="current-password" maxLength={128} required value={password} onChange={e => setPassword(e.target.value)} disabled={busy} aria-describedby={error ? "login-error" : undefined} />
            <button type="button" className="login-reveal" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}>{visible ? "Hide" : "Show"}</button>
          </div>
          {error && <p className="login-error" id="login-error" role="alert">{error}</p>}
          <button className="login-submit" type="submit" disabled={busy}>{busy ? "Signing in…" : "Log In"}<span aria-hidden="true">→</span></button>
        </form>
        <details className="login-help"><summary>Need help signing in?</summary><p>Ask your dashboard administrator to create an account or help restore access. For local setup, follow the SCRUM-28 guide included with the project.</p></details>
        <div className="login-account-note"><strong>A separate dashboard account</strong><p>This class project does not use myUMBC single sign-on. Use your dashboard password, not your UMBC password.</p></div>
      </section>
      <p className="login-signout-note">Using a shared computer? Log out when you finish.</p>
    </main>
    <footer className="login-footer"><span>University of Maryland, Baltimore County</span><span>Basic Needs Impact · CMSC 447 project</span></footer>
  </div>;
}
