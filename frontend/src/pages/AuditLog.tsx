// pages/AuditLog.tsx — SCRUM-46: admin-only activity log.
// Filter by action / user / date range, 50 rows per page, times in the
// viewer's zone, plain-English action labels, no student IDs on screen.

import { useEffect, useMemo, useState } from "react";
import { api, type AuditFilters, type AuditPage } from "../api";
import { PageHeader, StatusPill, Toast, formatLocalDateTime, friendlyError, type ToastState } from "../ui";

export default function AuditLogPage() {
  const [data, setData] = useState<AuditPage | null>(null);
  const [filters, setFilters] = useState<AuditFilters>({ page: 1 });
  const [toast, setToast] = useState<ToastState>(null);

  useEffect(() => {
    api.auditLog(filters).then(setData).catch((e) => setToast({ kind: "error", message: friendlyError(e) }));
  }, [filters]);

  const setFilter = (key: keyof AuditFilters, value: string | number | undefined) =>
    setFilters((prev) => ({ ...prev, [key]: value === "" ? undefined : value, page: 1 }));

  const totalPages = useMemo(() => Math.max(1, Math.ceil((data?.total ?? 0) / (data?.page_size ?? 50))), [data]);

  return (
    <>
      <PageHeader eyebrow="Admin" title="Audit log" subtitle="Every write to the dashboard: who did it, what changed, and when." />

      <section className="filters reveal" style={{ ["--i" as string]: 1 }} aria-label="Filters">
        <div className="filter">
          <label htmlFor="al-action">Action</label>
          <select id="al-action" value={filters.action ?? ""} onChange={(e) => setFilter("action", e.target.value)}>
            <option value="">All actions</option>
            {(data?.actions ?? []).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div className="filter">
          <label htmlFor="al-user">User ID</label>
          <input id="al-user" type="number" min="1" value={filters.user_id ?? ""} onChange={(e) => setFilter("user_id", e.target.value ? Number(e.target.value) : undefined)} />
        </div>
        <div className="filter">
          <label htmlFor="al-from">From</label>
          <input id="al-from" type="date" value={filters.start ?? ""} onChange={(e) => setFilter("start", e.target.value)} />
        </div>
        <div className="filter">
          <label htmlFor="al-to">To</label>
          <input id="al-to" type="date" value={filters.end ?? ""} onChange={(e) => setFilter("end", e.target.value)} />
        </div>
        <button type="button" className="filter-reset" onClick={() => setFilters({ page: 1 })} disabled={!filters.action && !filters.user_id && !filters.start && !filters.end}>Reset</button>
      </section>

      <section className="panel reveal" style={{ ["--i" as string]: 2 }}>
        <div className="panel-head">
          <div><h2 className="panel-title">Entries</h2><p className="panel-sub">{data?.total ?? 0} total. Showing page {data?.page ?? 1} of {totalPages}.</p></div>
        </div>
        {data?.rows.length === 0 ? (
          <p className="kpi-hint">No entries match these filters.</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th></tr></thead>
            <tbody>
              {(data?.rows ?? []).map((row) => (
                <tr key={row.id}>
                  <td>{formatLocalDateTime(row.created_at)}</td>
                  <td>{row.user_email ?? "—"}</td>
                  <td><StatusPill value={row.action_label} /></td>
                  <td>{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="upload-footer">
          <span className="kpi-hint">Student IDs are hashed on arrival; this log never contains raw campus IDs.</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn-ghost" disabled={(filters.page ?? 1) <= 1} onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) - 1 }))}>Previous</button>
            <button type="button" className="btn-ghost" disabled={(filters.page ?? 1) >= totalPages} onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) + 1 }))}>Next</button>
          </div>
        </div>
      </section>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </>
  );
}
