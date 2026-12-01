import { FormEvent, useState } from "react";
import { auth } from "../api";
import { PageHeader, Toast, friendlyError, type ToastState } from "../ui";

// Create a dashboard account. The backend requires an existing session (there
// is no public signup) and the account inherits the same access as every other
// user until role-based access ships.
export default function Accounts() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password !== confirm) { setToast({ kind: "error", message: "The two passwords do not match." }); return; }
    if (password.length < 12 || password.length > 128) { setToast({ kind: "error", message: "Use a password of 12 to 128 characters." }); return; }
    setBusy(true);
    try {
      const created = await auth.register(email.trim(), password);
      setToast({
        kind: "success",
        message: `Account created for ${created.email}. Share the password privately; it isn't shown again.`,
      });
      setEmail(""); setPassword(""); setConfirm(""); setVisible(false);
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="Create a dashboard account"
        subtitle="Give another staff member access. The account signs in with the password you set here."
      />

      <section className="panel reveal" style={{ ["--i" as string]: 1 }} aria-labelledby="create-account-heading">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="create-account-heading">New account</h2>
            <p className="panel-sub">Every account can read every dashboard page today. Role-based access will scope this down later.</p>
          </div>
        </div>

        <form onSubmit={submit} aria-busy={busy} autoComplete="off">
          <div className="mapping">
            <div className="filter">
              <label htmlFor="new-email">Email address</label>
              <input
                id="new-email" type="email" autoComplete="off"
                maxLength={254} required
                value={email} onChange={(e) => setEmail(e.target.value)}
                disabled={busy} placeholder="colleague@umbc.edu"
              />
            </div>
            <div className="filter">
              <label htmlFor="new-password">Temporary password (12-128 characters)</label>
              <div className="login-password">
                <input
                  id="new-password" type={visible ? "text" : "password"}
                  autoComplete="new-password" minLength={12} maxLength={128} required
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
                <button
                  type="button" className="login-reveal"
                  onClick={() => setVisible(!visible)}
                  aria-label={visible ? "Hide password" : "Show password"}
                  aria-pressed={visible}
                >{visible ? "Hide" : "Show"}</button>
              </div>
            </div>
            <div className="filter">
              <label htmlFor="new-password-confirm">Confirm password</label>
              <input
                id="new-password-confirm" type={visible ? "text" : "password"}
                autoComplete="new-password" minLength={12} maxLength={128} required
                value={confirm} onChange={(e) => setConfirm(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>

          <div className="upload-footer">
            <span className="kpi-hint">
              The password is hashed with Argon2id on the server; it's never shown again.
              Pass it to the new user over a trusted channel and ask them to change it after first sign-in.
            </span>
            <button className="btn-primary" type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create account"}
            </button>
          </div>
        </form>
      </section>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </>
  );
}
