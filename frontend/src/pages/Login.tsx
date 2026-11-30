import { FormEvent, useEffect, useRef, useState } from "react";
import { auth, AuthUser } from "../api";

type Mode = "signin" | "signup";

export default function Login({ onLogin, notice }: { onLogin: (user: AuthUser) => void; notice?: string }) {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Signin ↔ signup toggle. Pairs a blur with a subtle scale so the card
  // "materializes" through the swap rather than fading. Interruptible: if the
  // user double-clicks, pending timers are cancelled and the next transition
  // starts from the card's current rendered state (Apple fluid-interface rule).
  const [switching, setSwitching] = useState(false);
  const pending = useRef<number[]>([]);
  const clearPending = () => { pending.current.forEach(clearTimeout); pending.current = []; };
  useEffect(() => clearPending, []);

  const isSignup = mode === "signup";

  function switchMode(next: Mode) {
    if (next === mode) return;
    clearPending();
    setSwitching(true);
    setError("");
    setVisible(false);
    pending.current.push(window.setTimeout(() => {
      setMode(next);
      setPassword("");
      setConfirm("");
    }, 90));
    pending.current.push(window.setTimeout(() => setSwitching(false), 220));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (isSignup) {
      if (password !== confirm) { setError("The two passwords do not match."); return; }
      if (password.length < 12 || password.length > 128) { setError("Use a password of 12 to 128 characters."); return; }
    }
    setBusy(true);
    try {
      const user = isSignup
        ? await auth.register(email.trim(), password)
        : await auth.login(email.trim(), password);
      setPassword(""); setConfirm("");
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : (isSignup ? "Could not create the account. Please try again." : "Unable to sign in. Please try again."));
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
        <h1>{isSignup ? "Create your dashboard account" : "Log in to your dashboard"}</h1>
        <p>One place to understand how we support our students.</p>
      </div>
      <section className="login-card" aria-labelledby="account-heading" data-switching={switching ? "1" : "0"}>
        <div className="login-card-title">
          <span className="login-lock" aria-hidden="true"><svg width="23" height="25" viewBox="0 0 24 26" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="11" width="16" height="12" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4M12 16v3"/></svg></span>
          <div><h2 id="account-heading">{isSignup ? "New dashboard account" : "Dashboard account"}</h2><p>{isSignup ? "Choose an email and password you will remember" : "For authorized staff and leadership"}</p></div>
        </div>
        {notice && !isSignup && <p className="login-notice" role="status">{notice}</p>}
        <form onSubmit={submit} aria-busy={busy} autoComplete={isSignup ? "off" : undefined}>
          <label htmlFor="login-email">Email address</label>
          <input id="login-email" type="email" autoComplete={isSignup ? "off" : "username"} maxLength={254} required value={email} onChange={e => setEmail(e.target.value)} disabled={busy} placeholder="you@umbc.edu" />
          <label htmlFor="login-password">{isSignup ? "Password (12-128 characters)" : "Password"}</label>
          <div className="login-password">
            <input id="login-password" type={visible ? "text" : "password"} autoComplete={isSignup ? "new-password" : "current-password"} minLength={isSignup ? 12 : undefined} maxLength={128} required value={password} onChange={e => setPassword(e.target.value)} disabled={busy} aria-describedby={error ? "login-error" : undefined} />
            <button type="button" className="login-reveal" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}>{visible ? "Hide" : "Show"}</button>
          </div>
          {isSignup && <>
            <label htmlFor="login-confirm">Confirm password</label>
            <input id="login-confirm" type={visible ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} required value={confirm} onChange={e => setConfirm(e.target.value)} disabled={busy} />
          </>}
          {error && <p className="login-error" id="login-error" role="alert">{error}</p>}
          <button className="login-submit" type="submit" disabled={busy}>{busy ? (isSignup ? "Creating…" : "Signing in…") : (isSignup ? "Create account" : "Log In")}<span aria-hidden="true">→</span></button>
        </form>
        <p className="login-mode-switch">
          {isSignup
            ? <>Already have an account? <button type="button" className="login-mode-link" onClick={() => switchMode("signin")}>Sign in</button></>
            : <>Need an account? <button type="button" className="login-mode-link" onClick={() => switchMode("signup")}>Create one</button></>}
        </p>
        <details className="login-help"><summary>Need help signing in?</summary><p>Ask your dashboard administrator to create an account or help restore access. For local setup, follow the SCRUM-28 guide included with the project.</p></details>
        <div className="login-account-note"><strong>A separate dashboard account</strong><p>This class project does not use myUMBC single sign-on. Use your dashboard password, not your UMBC password.</p></div>
      </section>
      <p className="login-signout-note">Using a shared computer? Log out when you finish.</p>
    </main>
    <footer className="login-footer"><span>University of Maryland, Baltimore County</span><span>Basic Needs Impact · CMSC 447 project</span></footer>
  </div>;
}
