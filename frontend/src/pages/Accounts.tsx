import { FormEvent, useState } from "react";
import { auth } from "../api";
import { PageHeader } from "../ui";

// Create a new dashboard account. The backend requires an existing session
// (there is no public signup) and the account inherits the same access as
// every other user until roles land in SCRUM-236.
export default function Accounts() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setSuccess("");
    if (password !== confirm) { setError("The two passwords do not match."); return; }
    if (password.length < 12 || password.length > 128) { setError("Use a password of 12 to 128 characters."); return; }
    setBusy(true);
    try {
      const created = await auth.register(email.trim(), password);
      setSuccess(`Account created for ${created.email}. Share the password with them privately; it is not shown here.`);
      setEmail(""); setPassword(""); setConfirm(""); setVisible(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the account. Please try again.");
    } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader
        eyebrow="DASHBOARD ADMIN"
        title="Create a dashboard account"
        subtitle="Give another staff member access. The account signs in with the password you choose here."
      />
      <section className="login-card" aria-labelledby="create-account-heading" style={{ maxWidth: 570, margin: "24px auto 0" }}>
        <div className="login-card-title">
          <span className="login-lock" aria-hidden="true">
            <svg width="23" height="25" viewBox="0 0 24 26" fill="none" stroke="currentColor" strokeWidth="1.7">
              <rect x="4" y="11" width="16" height="12" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4M12 16v3" />
            </svg>
          </span>
          <div>
            <h2 id="create-account-heading">New account</h2>
            <p>Same access as other dashboard users (roles are not yet implemented)</p>
          </div>
        </div>
        {success && <p className="login-notice" role="status">{success}</p>}
        <form onSubmit={submit} aria-busy={busy} autoComplete="off">
          <label htmlFor="new-email">Email address</label>
          <input id="new-email" type="email" autoComplete="off" maxLength={254} required value={email} onChange={e => setEmail(e.target.value)} disabled={busy} placeholder="colleague@umbc.edu" />
          <label htmlFor="new-password">Temporary password (12-128 characters)</label>
          <div className="login-password">
            <input id="new-password" type={visible ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={e => setPassword(e.target.value)} disabled={busy} aria-describedby={error ? "create-error" : undefined} />
            <button type="button" className="login-reveal" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}>{visible ? "Hide" : "Show"}</button>
          </div>
          <label htmlFor="new-password-confirm">Confirm password</label>
          <input id="new-password-confirm" type={visible ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} required value={confirm} onChange={e => setConfirm(e.target.value)} disabled={busy} />
          {error && <p className="login-error" id="create-error" role="alert">{error}</p>}
          <button className="login-submit" type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}<span aria-hidden="true">→</span></button>
        </form>
        <div className="login-account-note">
          <strong>Share passwords out of band</strong>
          <p>The password is hashed with Argon2id on the server; it is never shown again. Pass it to the new user over a trusted channel and ask them to change it after their first sign-in once password reset ships.</p>
        </div>
      </section>
    </>
  );
}
