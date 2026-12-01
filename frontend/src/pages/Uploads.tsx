// pages/Uploads.tsx — CSV/XLSX upload with server-side preview + mapping.
//
// Flow:
//   1. pick your department
//   2. drop the CSV/XLSX export (or download our template first)
//   3. we POST the file to /uploads/preview; the server parses it with pandas
//      and returns the column names + the first 10 rows so we can render a
//      mapping screen (real exports use names like "Visit Date" / "Poundage")
//   4. click Upload — we POST the file again with the chosen mapping;
//      the server validates each row and commits all-or-nothing.

import { useEffect, useMemo, useRef, useState } from "react";
import { api, type AuthUser, type Department, type MappingProfileRow, type UploadHistoryRow } from "../api";
import { ConfirmDialog, Icon, PageHeader, StatusPill, Tabs, Toast, formatLocalDateTime, friendlyError, type ToastState } from "../ui";

type UploadTab = "file" | "total" | "sheets" | "history";

// Standard columns an uploader can map source columns onto (SCRUM-14/FR-6).
// Only date / program / quantity are required. student_id is hashed on the
// server and never stored raw.
const TEMPLATE_COLUMNS = [
  { key: "date", label: "Date", required: true, hint: "YYYY-MM-DD" },
  { key: "program", label: "Program / service", required: true, hint: "e.g. Pantry visit, Farmers market, Event" },
  { key: "quantity", label: "Quantity", required: true, hint: "lbs, items, or attendee count" },
  { key: "unit", label: "Unit", required: false, hint: "lbs · items · visits · attendees" },
  { key: "clients", label: "Clients served", required: false, hint: "optional headcount for this row" },
  { key: "location", label: "Location", required: false, hint: "optional site/venue" },
  { key: "student_id", label: "Campus ID (optional)", required: false, hint: "hashed on upload, never stored" },
  { key: "population", label: "Population tag (optional)", required: false, hint: "veteran · grad · first-gen …" },
] as const;

type Row = Record<string, string>;

export default function Uploads({ departments, user }: { departments: Department[]; user: AuthUser }) {
  // Contributors only see their assigned departments in write dropdowns.
  const writable = user.is_admin ? departments : departments.filter((d) => user.department_ids.includes(d.id));
  const [deptId, setDeptId] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const [history, setHistory] = useState<UploadHistoryRow[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Section switcher. Default to file-upload since that's the most common path;
  // admins who don't use it can jump to Google Sheets. Recent uploads always
  // lives in its own tab so the main flow isn't a long scroll.
  const [tab, setTab] = useState<UploadTab>("file");
  const tabs: { id: UploadTab; label: string }[] = [
    { id: "file",    label: "Upload a file" },
    { id: "total",   label: "Record a total" },
    ...(user.is_admin ? [{ id: "sheets" as const, label: "Google Sheets" }] : []),
    { id: "history", label: "Recent uploads" },
  ];

  // SCRUM-255: saved column-mapping profiles per department.
  const [profiles, setProfiles] = useState<MappingProfileRow[]>([]);
  const [profileId, setProfileId] = useState<string>("");
  const [saveAs, setSaveAs] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  useEffect(() => {
    if (!deptId) { setProfiles([]); setProfileId(""); setConfirmDeleteId(null); return; }
    api.listMappingProfiles(Number(deptId))
      .then(setProfiles)
      .catch((e) => setToast({ kind: "error", message: friendlyError(e) }));
  }, [deptId]);
  const confirmedProfile = profiles.find((p) => p.id === confirmDeleteId);
  const selectedProfile = profiles.find((p) => String(p.id) === profileId);
  const deleteProfile = async () => {
    if (!confirmedProfile) return;
    try {
      await api.deleteMappingProfile(confirmedProfile.id);
      setProfiles((xs) => xs.filter((p) => p.id !== confirmedProfile.id));
      if (profileId === String(confirmedProfile.id)) setProfileId("");
      setConfirmDeleteId(null);
      setToast({ kind: "info", message: `Deleted mapping "${confirmedProfile.name}".` });
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    }
  };
  const applyProfile = () => {
    const p = profiles.find((x) => String(x.id) === profileId);
    if (!p) return;
    // Only pre-fill rows for columns the file actually has; leave the rest as the guess.
    const next: Record<string, string> = { ...mapping };
    Object.entries(p.mapping).forEach(([src, tgt]) => { if (headers.includes(src)) next[src] = tgt; });
    setMapping(next);
    setToast({ kind: "success", message: `Applied "${p.name}".` });
  };
  const saveProfile = async () => {
    if (!deptId || !saveAs.trim()) return;
    setSavingProfile(true);
    try {
      const saved = await api.saveMappingProfile({
        department_id: Number(deptId),
        name: saveAs.trim(),
        mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
      });
      setProfiles((xs) => [...xs.filter((p) => p.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setProfileId(String(saved.id));
      setSaveAs("");
      setToast({ kind: "success", message: `Saved mapping "${saved.name}".` });
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setSavingProfile(false);
    }
  };

  // SCRUM-244: inline form for a single aggregate total (untracked service).
  const [aggDept, setAggDept] = useState<string>("");
  const [aggProgram, setAggProgram] = useState("");
  const [aggUnit, setAggUnit] = useState("attendees");
  const [aggDate, setAggDate] = useState("");
  const [aggQty, setAggQty] = useState("");
  const [aggNote, setAggNote] = useState("");
  const [aggSubmitting, setAggSubmitting] = useState(false);
  const aggQtyNum = Number(aggQty);
  const aggValid = aggDept !== "" && aggProgram.trim() !== "" && aggDate !== "" && aggQty !== "" && aggQtyNum > 0;

  // Load recent-uploads history on mount (SCRUM-34).
  const refreshHistory = () => {
    api.listUploads()
      .then((list) => { setHistory(list); setHistoryError(null); })
      .catch((e) => setHistoryError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(refreshHistory, []);

  const resetPreview = () => {
    setFile(null); setHeaders([]); setRows([]); setTotalRows(0); setMapping({});
  };

  // ---- hand the file to the server for parsing ---------------------------
  const readFile = (picked: File) => {
    if (!/\.(csv|xlsx)$/i.test(picked.name)) {
      resetPreview();
      setToast({ kind: "error", message: `"${picked.name}" isn't a supported file type. Use .csv or .xlsx.` });
      return;
    }
    setFile(picked);
    setPreviewing(true);
    setToast(null);
    api.previewUpload(picked)
      .then((preview) => {
        setHeaders(preview.columns);
        setRows(preview.rows);
        setTotalRows(preview.row_count);
        // Guess mapping from column names — server is the source of truth,
        // this just saves the uploader a few clicks on common exports.
        const m: Record<string, string> = {};
        preview.columns.forEach((h) => { m[h] = guessMapping(h); });
        setMapping(m);
      })
      .catch((e) => {
        resetPreview();
        setToast({ kind: "error", message: friendlyError(e) });
      })
      .finally(() => setPreviewing(false));
  };

  // ---- validation summary shown above the Upload button -------------------
  const problems = useMemo(() => {
    const mapped: Record<string, number> = {};
    Object.values(mapping).forEach((t) => { if (t) mapped[t] = (mapped[t] ?? 0) + 1; });
    const missing = TEMPLATE_COLUMNS
      .filter((c) => c.required && !mapped[c.key])
      .map((c) => c.label);
    const duplicates = Object.entries(mapped)
      .filter(([, n]) => n > 1)
      .map(([k]) => TEMPLATE_COLUMNS.find((c) => c.key === k)?.label ?? k);
    return { missing, duplicates };
  }, [mapping]);

  const canUpload =
    !uploading && !previewing && deptId !== "" && file !== null && totalRows > 0
    && problems.missing.length === 0 && problems.duplicates.length === 0;

  const doUpload = async () => {
    const dept = departments.find((d) => String(d.id) === deptId);
    if (!dept || !file) return;
    setUploading(true);
    try {
      const result = await api.upload(file, dept.id, mapping);
      const extra = result.programs_created.length
        ? ` (created ${result.programs_created.length} new program${result.programs_created.length === 1 ? "" : "s"})`
        : "";
      setToast({ kind: "success", message: `${result.inserted.toLocaleString()} rows saved to ${dept.name}${extra}.` });
      resetPreview();
      refreshHistory();
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
      refreshHistory();
    } finally {
      setUploading(false);
    }
  };

  // ---- submit one aggregate total (SCRUM-244) -----------------------------
  const submitAggregate = async () => {
    if (!aggValid) return;
    setAggSubmitting(true);
    try {
      const result = await api.createAggregate({
        department_id: Number(aggDept),
        program: aggProgram.trim(),
        unit: aggUnit.trim() || "visits",
        occurred_on: aggDate,
        quantity: aggQtyNum,
        note: aggNote.trim() || undefined,
      });
      const extra = result.program_created ? ` (created program "${result.program}")` : "";
      setToast({ kind: "success", message: `Recorded ${aggQtyNum.toLocaleString()} ${result.unit} for ${aggProgram.trim()}${extra}.` });
      setAggProgram(""); setAggQty(""); setAggNote("");
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setAggSubmitting(false);
    }
  };

  // ---- admin delete of a bad upload (SCRUM-253) ---------------------------
  // In-page confirm via ConfirmDialog; no window.confirm.
  const [uploadToDelete, setUploadToDelete] = useState<UploadHistoryRow | null>(null);
  const confirmDeleteUpload = async () => {
    const u = uploadToDelete;
    if (!u) return;
    try {
      const result = await api.deleteUpload(u.id);
      setToast({ kind: "info", message: `Deleted ${result.rows_removed.toLocaleString()} rows from "${u.file_name}".` });
      refreshHistory();
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setUploadToDelete(null);
    }
  };

  // ---- download a blank template CSV ---------------------------------------
  const downloadTemplate = () => {
    const csv = TEMPLATE_COLUMNS.map((c) => c.key).join(",") + "\n2026-09-01,Pantry visit,6.5,lbs,,,,\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "bnid_upload_template.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        eyebrow="Uploads"
        title="Upload department data"
        subtitle="Export from PantrySoft, myUMBC, Qualtrics or a spreadsheet, then drop the file here. One upload per department per period."
        right={<button type="button" className="btn-ghost" onClick={downloadTemplate}><Icon.File /> Download template</button>}
      />

      <Tabs items={tabs} value={tab} onChange={setTab} ariaLabel="Upload sections" />

      {tab === "file" && (<div role="tabpanel" className="tabpanel">
      <section className="upload-grid reveal" style={{ ["--i" as string]: 1 }}>
        {/* ---------- step 1: department ---------- */}
        <div className="panel">
          <div className="panel-head"><div><h2 className="panel-title">1 · Department</h2><p className="panel-sub">Who is this data for?</p></div></div>
          <div className="filter">
            <label htmlFor="u-dept">Department</label>
            <select id="u-dept" value={deptId} onChange={(e) => setDeptId(e.target.value)}>
              <option value="">Select…</option>
              {writable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <p className="kpi-hint" style={{ marginTop: 14 }}>
            Pick the office whose data this file belongs to. Leadership accounts can upload for any office.
          </p>
        </div>

        {/* ---------- step 2: file ---------- */}
        <div className="panel">
          <div className="panel-head"><div><h2 className="panel-title">2 · File</h2><p className="panel-sub">CSV or Excel export, up to 10 MB.</p></div></div>
          <div
            className={"dropzone" + (dragOver ? " is-over" : "") + (file ? " has-file" : "")}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) readFile(f); }}
            onClick={() => inputRef.current?.click()}
            role="button" tabIndex={0}
          >
            <Icon.Upload />
            {file ? (
              <><strong>{file.name}</strong><span>{previewing ? "reading…" : totalRows ? `${totalRows.toLocaleString()} rows read` : "ready"}</span></>
            ) : (
              <><strong>Drop file here</strong><span>or click to browse · .csv .xlsx</span></>
            )}
            <input ref={inputRef} type="file" accept=".csv,.xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); }} />
          </div>
        </div>
      </section>

      {/* ---------- step 3: preview + mapping ---------- */}
      {headers.length > 0 && (
        <section className="panel reveal" style={{ ["--i" as string]: 2, marginTop: 20 }}>
          <div className="panel-head">
            <div><h2 className="panel-title">3 · Map columns</h2><p className="panel-sub">Tell us which of your columns is which. We guessed; fix anything wrong.</p></div>
          </div>
          {deptId && (
            <div className="mapping" style={{ marginBottom: 14 }}>
              <div className="filter">
                <label htmlFor="mp-select">Saved mapping</label>
                <select id="mp-select" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                  <option value="">— pick one —</option>
                  {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="filter" style={{ alignSelf: "end" }}>
                <button type="button" className="btn-ghost" disabled={!profileId} onClick={applyProfile}>Apply</button>
              </div>
              <div className="filter" style={{ alignSelf: "end" }}>
                {confirmDeleteId === selectedProfile?.id && selectedProfile ? (
                  <span className="upload-checks" style={{ gap: 8 }}>
                    <span className="check bad">Delete "{selectedProfile.name}"?</span>
                    <button type="button" className="btn-ghost" onClick={deleteProfile}>Yes</button>
                    <button type="button" className="btn-ghost" onClick={() => setConfirmDeleteId(null)}>No</button>
                  </span>
                ) : (
                  <button type="button" className="btn-ghost" disabled={!selectedProfile} onClick={() => selectedProfile && setConfirmDeleteId(selectedProfile.id)}>
                    Delete
                  </button>
                )}
              </div>
              <div className="filter">
                <label htmlFor="mp-save">Save mapping as</label>
                <input id="mp-save" type="text" maxLength={80} value={saveAs} onChange={(e) => setSaveAs(e.target.value)} placeholder="e.g. PantrySoft weekly" />
              </div>
              <div className="filter" style={{ alignSelf: "end" }}>
                <button type="button" className="btn-ghost" disabled={!saveAs.trim() || savingProfile} onClick={saveProfile}>
                  {savingProfile ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          )}
          <div className="mapping">
            {headers.map((h) => (
              <div key={h} className="map-row">
                <span className="map-src">{h}</span>
                <span className="map-arrow">→</span>
                <select value={mapping[h] ?? ""} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}>
                  <option value="">Ignore</option>
                  {TEMPLATE_COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
            ))}
          </div>

          <h3 className="panel-title" style={{ marginTop: 22 }}>Preview <span className="unit">first {rows.length} of {totalRows.toLocaleString()} rows</span></h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr>{headers.map((h) => <th key={h}>{h}{mapping[h] && <span className="unit"> → {mapping[h]}</span>}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}>{headers.map((h) => <td key={h}>{r[h] ?? ""}</td>)}</tr>)}</tbody>
            </table>
          </div>

          <div className="upload-footer">
            <div className="upload-checks">
              {problems.missing.length > 0 && <span className="check bad"><Icon.Alert /> Missing required: {problems.missing.join(", ")}</span>}
              {problems.duplicates.length > 0 && <span className="check bad"><Icon.Alert /> Two columns mapped to: {problems.duplicates.join(", ")}</span>}
              {canUpload && <span className="check ok"><Icon.Check /> {totalRows.toLocaleString()} rows ready · nothing commits unless every row passes</span>}
              {deptId === "" && <span className="check bad"><Icon.Alert /> Pick a department first</span>}
            </div>
            <button type="button" className="btn-primary" disabled={!canUpload} onClick={doUpload}>{uploading ? "Uploading…" : `Upload ${totalRows ? `${totalRows.toLocaleString()} rows` : ""}`}</button>
          </div>
        </section>
      )}
      </div>)}

      <Toast toast={toast} onClose={() => setToast(null)} />

      <ConfirmDialog
        open={uploadToDelete !== null}
        title={uploadToDelete ? `Delete "${uploadToDelete.file_name}"?` : "Delete upload"}
        description={uploadToDelete ? `This removes ${uploadToDelete.row_count.toLocaleString()} rows from ${uploadToDelete.department}. It can't be undone.` : undefined}
        confirmLabel="Delete upload"
        destructive
        onConfirm={confirmDeleteUpload}
        onCancel={() => setUploadToDelete(null)}
      />

      {/* ---------- Google Sheets sync — admin only (SCRUM-59) ---------- */}
      {tab === "sheets" && user.is_admin && (<div role="tabpanel" className="tabpanel">
        <SheetSyncPanel departments={departments} profiles={profiles} onDone={() => { refreshHistory(); setToast({ kind: "success", message: "Sheet sync completed." }); }} />
      </div>)}

      {/* ---------- aggregate total for untracked services (SCRUM-244) ---------- */}
      {tab === "total" && (<div role="tabpanel" className="tabpanel">
      <section className="panel reveal" style={{ ["--i" as string]: 3 }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Record an aggregate total</h2>
            <p className="panel-sub">For services that aren't tracked per visit — e.g. "230 attendees at the resource fair".</p>
          </div>
        </div>
        <div className="mapping">
          <div className="filter">
            <label htmlFor="agg-dept">Department</label>
            <select id="agg-dept" value={aggDept} onChange={(e) => setAggDept(e.target.value)}>
              <option value="">Select…</option>
              {writable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="filter">
            <label htmlFor="agg-program">Program / service</label>
            <input id="agg-program" type="text" value={aggProgram} onChange={(e) => setAggProgram(e.target.value)} placeholder="e.g. Resource fair" maxLength={120} />
          </div>
          <div className="filter">
            <label htmlFor="agg-unit">Unit</label>
            <select id="agg-unit" value={aggUnit} onChange={(e) => setAggUnit(e.target.value)}>
              <option value="attendees">attendees</option>
              <option value="visits">visits</option>
              <option value="items">items</option>
              <option value="lbs">lbs</option>
              <option value="usd">usd</option>
            </select>
          </div>
          <div className="filter">
            <label htmlFor="agg-date">Date</label>
            <input id="agg-date" type="date" value={aggDate} onChange={(e) => setAggDate(e.target.value)} />
          </div>
          <div className="filter">
            <label htmlFor="agg-qty">Total</label>
            <input id="agg-qty" type="number" min="0" step="any" value={aggQty} onChange={(e) => setAggQty(e.target.value)} placeholder="e.g. 230" />
          </div>
          <div className="filter">
            <label htmlFor="agg-note">Note (optional)</label>
            <input id="agg-note" type="text" value={aggNote} onChange={(e) => setAggNote(e.target.value)} placeholder="context" maxLength={200} />
          </div>
        </div>
        <div className="upload-footer">
          <span className="kpi-hint">Saved as a single aggregate entry (no student data is attached). Tracked in the activity log.</span>
          <button type="button" className="btn-primary" disabled={!aggValid || aggSubmitting} onClick={submitAggregate}>
            {aggSubmitting ? "Saving…" : "Record total"}
          </button>
        </div>
      </section>
      </div>)}

      {/* ---------- history (SCRUM-34) ---------- */}
      {tab === "history" && (<div role="tabpanel" className="tabpanel">
      <section className="panel reveal" style={{ ["--i" as string]: 3 }}>
        <div className="panel-head"><div><h2 className="panel-title">Recent uploads</h2><p className="panel-sub">Who uploaded what, and whether it passed validation.</p></div></div>
        {historyError && <div className="error-banner" role="alert"><Icon.Alert /> {historyError}</div>}
        {history.length === 0 && !historyError ? (
          <p className="kpi-hint">No uploads yet.</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>Department</th><th>File</th><th>Uploader</th><th className="num">Rows</th><th>When</th><th>Status</th>{user.is_admin && <th aria-label="Actions"></th>}</tr></thead>
            <tbody>
              {history.map((u) => (
                <tr key={u.id}>
                  <td>{u.department}</td>
                  <td>{u.file_name}</td>
                  <td>{u.uploader}</td>
                  <td className="num">{u.row_count.toLocaleString()}</td>
                  <td>{formatLocalDateTime(u.timestamp)}</td>
                  <td><StatusPill value={u.status} /></td>
                  {user.is_admin && (
                    <td>
                      {u.status === "accepted" && (
                        <button type="button" className="btn-ghost" aria-label={`Delete ${u.file_name}`} onClick={() => setUploadToDelete(u)}>Delete</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      </div>)}
    </>
  );
}

/** Admin-only panel that fires /sheets/sync against a saved mapping profile.
 *  Returns 503 until SHEETS_SYNC_ENABLED is on in config. */
function SheetSyncPanel({ departments, profiles, onDone }: {
  departments: Department[];
  profiles: MappingProfileRow[];
  onDone: () => void;
}) {
  const [deptId, setDeptId] = useState("");
  const [sheetId, setSheetId] = useState("");
  const [gid, setGid] = useState("0");
  const [profileId, setProfileId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const deptProfiles = profiles.filter((p) => String(p.department_id) === deptId);
  const canSync = !busy && deptId !== "" && sheetId.length >= 20 && gid !== "" && profileId !== "";

  const run = async () => {
    if (!canSync) return;
    setBusy(true); setMsg(null);
    try {
      const result = await api.syncSheet({
        department_id: Number(deptId),
        sheet_id: sheetId.trim(),
        gid: gid.trim(),
        profile_id: Number(profileId),
      });
      setMsg(`Ingested ${result.inserted} rows from the sheet.`);
      onDone();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel reveal" style={{ ["--i" as string]: 3, marginTop: 20 }}>
      <div className="panel-head"><div><h2 className="panel-title">Pull from Google Sheets</h2><p className="panel-sub">Reads a published Sheet tab and runs it through the same validation as an uploaded file. Turned off by default — ask the dashboard admin to enable it.</p></div></div>
      <div className="mapping">
        <div className="filter">
          <label htmlFor="sh-dept">Department</label>
          <select id="sh-dept" value={deptId} onChange={(e) => { setDeptId(e.target.value); setProfileId(""); }}>
            <option value="">Select…</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="filter">
          <label htmlFor="sh-id">Sheet ID</label>
          <input id="sh-id" type="text" value={sheetId} onChange={(e) => setSheetId(e.target.value)} placeholder="docs.google.com/spreadsheets/d/<THIS>/…" maxLength={80} />
        </div>
        <div className="filter">
          <label htmlFor="sh-gid">Tab (gid)</label>
          <input id="sh-gid" type="text" value={gid} onChange={(e) => setGid(e.target.value)} maxLength={20} />
        </div>
        <div className="filter">
          <label htmlFor="sh-profile">Mapping profile</label>
          <select id="sh-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Select…</option>
            {deptProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <div className="upload-footer">
        <span className="kpi-hint">{msg ?? "Runs the same validation and duplicate-check as an uploaded file."}</span>
        <button type="button" className="btn-primary" disabled={!canSync} onClick={run}>{busy ? "Syncing…" : "Sync sheet"}</button>
      </div>
    </section>
  );
}

/** Guess which template column an export column belongs to, from its name. */
function guessMapping(header: string): string {
  const h = header.toLowerCase();
  if (/date|day|when/.test(h)) return "date";
  if (/program|service|event|type/.test(h)) return "program";
  if (/lbs|pound|weight|qty|quantity|count|attend|amount/.test(h)) return "quantity";
  if (/unit/.test(h)) return "unit";
  if (/client|headcount/.test(h)) return "clients";
  if (/location|site|venue/.test(h)) return "location";
  if (/campus|student|id\b|umbc/.test(h)) return "student_id";
  if (/pop|veteran|cohort|group/.test(h)) return "population";
  return "";
}
