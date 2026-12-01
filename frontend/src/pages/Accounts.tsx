// pages/Accounts.tsx — SCRUM-29 / SCRUM-243: admin-only user management.
// Create accounts, change roles + department assignments, deactivate / reactivate,
// and issue a temporary password the admin pastes to the user privately.

import { FormEvent, useEffect, useState } from "react";
import { api, type AdminUser, type Department } from "../api";
import { ConfirmDialog, PageHeader, StatusPill, Toast, friendlyError, type ToastState } from "../ui";

const ROLES = ["admin", "contributor", "viewer"] as const;

export default function Accounts({ departments }: { departments: Department[] }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [toast, setToast] = useState<ToastState>(null);
  const [tempPassword, setTempPassword] = useState<{ email: string; temp: string } | null>(null);

  // Create-user form
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState("contributor");
  const [newDepts, setNewDepts] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = () => api.listAdminUsers().then(setUsers).catch((e) => setToast({ kind: "error", message: friendlyError(e) }));
  useEffect(() => { refresh(); }, []);

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (newPassword.length < 12) { setToast({ kind: "error", message: "Password must be 12+ characters." }); return; }
    setBusy(true);
    try {
      await api.createAdminUser({ email: newEmail.trim(), password: newPassword, role: newRole, department_ids: newDepts });
      setNewEmail(""); setNewPassword(""); setNewRole("contributor"); setNewDepts([]);
      setToast({ kind: "success", message: "Account created." });
      refresh();
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally { setBusy(false); }
  };

  const changeRole = async (u: AdminUser, role: string) => {
    try { await api.updateAdminUser(u.id, { role }); setToast({ kind: "success", message: `${u.email} is now ${role}.` }); refresh(); }
    catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  const toggleDept = async (u: AdminUser, deptId: number, checked: boolean) => {
    const next = checked ? [...u.department_ids, deptId] : u.department_ids.filter((d) => d !== deptId);
    try { await api.updateAdminUser(u.id, { department_ids: next }); refresh(); }
    catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  const toggleActive = async (u: AdminUser) => {
    try { await api.updateAdminUser(u.id, { is_active: !u.is_active }); setToast({ kind: "info", message: `${u.email} is now ${u.is_active ? "deactivated" : "active"}.` }); refresh(); }
    catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  const resetPassword = async (u: AdminUser) => {
    try {
      const r = await api.resetUserPassword(u.id);
      setTempPassword({ email: r.email, temp: r.temporary_password });
    } catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  return (
    <>
      <PageHeader eyebrow="Admin" title="Accounts" subtitle="Create users, assign roles and departments, deactivate or reset a password." />

      <section className="panel reveal" style={{ ["--i" as string]: 1 }}>
        <div className="panel-head"><div><h2 className="panel-title">New account</h2><p className="panel-sub">Share the password with the new user over a trusted channel.</p></div></div>
        <form onSubmit={createUser} autoComplete="off">
          <div className="mapping">
            <div className="filter">
              <label htmlFor="new-email">Email</label>
              <input id="new-email" type="email" maxLength={254} required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="colleague@umbc.edu" />
            </div>
            <div className="filter">
              <label htmlFor="new-pass">Temporary password (12+ chars)</label>
              <input id="new-pass" type="password" minLength={12} maxLength={128} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            <div className="filter">
              <label htmlFor="new-role">Role</label>
              <select id="new-role" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div className="filter">
              <label>Departments</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {departments.map((d) => (
                  <label key={d.id} className="check-inline" style={{ margin: 0 }}>
                    <input type="checkbox" checked={newDepts.includes(d.id)} onChange={(e) => setNewDepts(e.target.checked ? [...newDepts, d.id] : newDepts.filter((x) => x !== d.id))} />
                    <span>{d.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="upload-footer">
            <span className="kpi-hint">Admins can touch any department; contributors are scoped to the ones you pick; viewers see read-only aggregates only.</span>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
          </div>
        </form>
      </section>

      <section className="panel reveal" style={{ ["--i" as string]: 2, marginTop: 20 }}>
        <div className="panel-head"><div><h2 className="panel-title">Users</h2><p className="panel-sub">{users.length} account{users.length === 1 ? "" : "s"}.</p></div></div>
        <table className="data-table">
          <thead><tr><th>Email</th><th>Role</th><th>Departments</th><th>Status</th><th aria-label="Actions"></th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.email}</td>
                <td>
                  <select aria-label={`Role for ${u.email}`} value={u.role} onChange={(e) => changeRole(u, e.target.value)}>
                    {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </td>
                <td>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {departments.map((d) => (
                      <label key={d.id} className="check-inline" style={{ margin: 0, fontSize: 12 }}>
                        <input type="checkbox" aria-label={`${u.email} in ${d.name}`} checked={u.department_ids.includes(d.id)} onChange={(e) => toggleDept(u, d.id, e.target.checked)} />
                        <span>{d.name}</span>
                      </label>
                    ))}
                  </div>
                </td>
                <td><StatusPill value={u.is_active ? "approved" : "rejected"} /></td>
                <td>
                  <button type="button" className="btn-ghost" onClick={() => toggleActive(u)}>{u.is_active ? "Deactivate" : "Reactivate"}</button>
                  <button type="button" className="btn-ghost" onClick={() => resetPassword(u)}>Reset password</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <Toast toast={toast} onClose={() => setToast(null)} />

      <ConfirmDialog
        open={tempPassword !== null}
        title={tempPassword ? `Temporary password for ${tempPassword.email}` : "Temporary password"}
        description="Copy this now — it's not stored anywhere and won't be shown again. Give it to the user over a trusted channel."
        confirmLabel="Done"
        onConfirm={() => setTempPassword(null)}
        onCancel={() => setTempPassword(null)}
      >
        <code style={{ display: "block", padding: 10, background: "var(--surface-2)", borderRadius: 6, fontSize: 15, letterSpacing: "0.04em" }}>
          {tempPassword?.temp}
        </code>
      </ConfirmDialog>
    </>
  );
}
