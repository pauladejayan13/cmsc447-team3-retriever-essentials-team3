// pages/Stories.tsx — SCRUM-42/43 student stories + admin approval.
// Author side: draft, see your own, submit for review, revise after rejection.
// Admin side: see everything, approve or reject (with a note).

import { useEffect, useMemo, useState } from "react";
import { api, type AuthUser, type Department, type StoryRow } from "../api";
import { ConfirmDialog, PageHeader, StatusPill, Toast, formatLocalDateTime, friendlyError, type ToastState } from "../ui";

export default function Stories({ departments, user }: { departments: Department[]; user: AuthUser }) {
  // Contributors only draft for departments they're assigned to; admins see all.
  const writable = user.is_admin ? departments : departments.filter((d) => user.department_ids.includes(d.id));
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [filter, setFilter] = useState<"" | StoryRow["status"]>("");

  // Draft form
  const [deptId, setDeptId] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reject dialog
  const [rejectTarget, setRejectTarget] = useState<StoryRow | null>(null);
  const [rejectNote, setRejectNote] = useState("");

  const refresh = () => {
    api.listStories(filter || undefined).then(setStories).catch((e) => setError(friendlyError(e)));
  };
  useEffect(refresh, [filter]);

  const canDraft = !saving && deptId !== "" && title.trim() !== "" && body.trim() !== "" && confirmed;

  const saveDraft = async () => {
    if (!canDraft) return;
    setSaving(true);
    try {
      await api.createStory({
        department_id: Number(deptId),
        title: title.trim(),
        body: body.trim(),
        no_pii_confirmed: true,
      });
      setToast({ kind: "success", message: "Draft saved. Submit for review when you're ready." });
      setTitle(""); setBody(""); setConfirmed(false);
      refresh();
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setSaving(false);
    }
  };

  const submit = async (s: StoryRow) => {
    try { await api.submitStory(s.id); setToast({ kind: "success", message: `Submitted "${s.title}" for review.` }); refresh(); }
    catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  const approve = async (s: StoryRow) => {
    try { await api.approveStory(s.id); setToast({ kind: "success", message: `Approved "${s.title}".` }); refresh(); }
    catch (err) { setToast({ kind: "error", message: friendlyError(err) }); }
  };

  const confirmReject = async () => {
    if (!rejectTarget || !rejectNote.trim()) return;
    try {
      await api.rejectStory(rejectTarget.id, rejectNote.trim());
      setToast({ kind: "info", message: `Rejected "${rejectTarget.title}".` });
      refresh();
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setRejectTarget(null);
      setRejectNote("");
    }
  };

  const groups = useMemo(() => ({
    pending: stories.filter((s) => s.status === "pending"),
    draft:   stories.filter((s) => s.status === "draft"   && s.author_id === user.id),
    rejected: stories.filter((s) => s.status === "rejected" && s.author_id === user.id),
    approved: stories.filter((s) => s.status === "approved"),
  }), [stories, user.id]);

  return (
    <>
      <PageHeader
        eyebrow="Stories"
        title="Student stories"
        subtitle="Draft a success story, submit for review, and the dashboard shows approved ones only. No names or campus IDs."
      />

      <section className="panel reveal" style={{ ["--i" as string]: 1 }}>
        <div className="panel-head"><div><h2 className="panel-title">New draft</h2><p className="panel-sub">Save a draft now, submit for review later.</p></div></div>
        <div className="mapping">
          <div className="filter">
            <label htmlFor="st-dept">Department</label>
            <select id="st-dept" value={deptId} onChange={(e) => setDeptId(e.target.value)}>
              <option value="">Select…</option>
              {writable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="filter">
            <label htmlFor="st-title">Title</label>
            <input id="st-title" type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
        </div>
        <div className="filter" style={{ marginTop: 14 }}>
          <label htmlFor="st-body">Story</label>
          <textarea id="st-body" maxLength={2000} rows={6} value={body} onChange={(e) => setBody(e.target.value)} style={{ width: "100%" }} />
        </div>
        <label className="check-inline">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>I have removed all names and campus IDs from this story.</span>
        </label>
        <div className="upload-footer">
          <span className="kpi-hint">Approved stories are the only ones that reach the public dashboard.</span>
          <button type="button" className="btn-primary" disabled={!canDraft} onClick={saveDraft}>
            {saving ? "Saving…" : "Save draft"}
          </button>
        </div>
      </section>

      <Toast toast={toast} onClose={() => setToast(null)} />

      <section className="panel reveal" style={{ ["--i" as string]: 2, marginTop: 20 }}>
        <div className="panel-head">
          <div><h2 className="panel-title">Review queue</h2><p className="panel-sub">{user.is_admin ? "Everything you can act on." : "Your drafts and anything already approved."}</p></div>
          <div className="filter">
            <label htmlFor="st-filter">Filter</label>
            <select id="st-filter" value={filter} onChange={(e) => setFilter(e.target.value as any)}>
              <option value="">All</option>
              <option value="draft">Draft</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {stories.length === 0 ? (
          <p className="kpi-hint">No stories yet.</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>Title</th><th>Author</th><th>Status</th><th>Updated</th><th>Note</th><th aria-label="Actions"></th></tr></thead>
            <tbody>
              {stories.map((s) => (
                <tr key={s.id}>
                  <td>{s.title}</td>
                  <td>{s.author_email ?? "—"}</td>
                  <td><StatusPill value={s.status} /></td>
                  <td>{formatLocalDateTime(s.reviewed_at ?? s.submitted_at ?? s.created_at)}</td>
                  <td>{s.review_note ?? ""}</td>
                  <td>
                    {s.author_id === user.id && (s.status === "draft" || s.status === "rejected") && (
                      <button type="button" className="btn-ghost" onClick={() => submit(s)}>Submit</button>
                    )}
                    {user.is_admin && s.status === "pending" && (
                      <>
                        <button type="button" className="btn-ghost" onClick={() => approve(s)}>Approve</button>
                        <button type="button" className="btn-ghost" onClick={() => { setRejectTarget(s); setRejectNote(""); }}>Reject</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="kpi-hint" style={{ marginTop: 14 }}>
          Groups: {groups.draft.length} draft · {groups.pending.length} pending · {groups.approved.length} approved · {groups.rejected.length} rejected.
        </p>
      </section>

      <ConfirmDialog
        open={rejectTarget !== null}
        title={rejectTarget ? `Reject "${rejectTarget.title}"` : "Reject"}
        description="The author will see this note and can revise, then resubmit for review."
        confirmLabel="Reject story"
        destructive
        confirmDisabled={!rejectNote.trim()}
        onConfirm={confirmReject}
        onCancel={() => { setRejectTarget(null); setRejectNote(""); }}
      >
        <label htmlFor="reject-note" className="kpi-hint" style={{ display: "block", marginBottom: 6 }}>
          Reason (required)
        </label>
        <textarea
          id="reject-note"
          value={rejectNote}
          onChange={(e) => setRejectNote(e.target.value)}
          placeholder="e.g. remove the student's first name in paragraph 2"
          maxLength={500}
          autoFocus
        />
      </ConfirmDialog>
    </>
  );
}
