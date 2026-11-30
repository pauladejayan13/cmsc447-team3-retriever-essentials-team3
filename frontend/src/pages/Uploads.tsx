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
import { api, type AuthUser, type Department, type UploadHistoryRow } from "../api";
import { Icon, PageHeader } from "../ui";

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

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export default function Uploads({ departments, user }: { departments: Department[]; user: AuthUser }) {
  const [deptId, setDeptId] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [history, setHistory] = useState<UploadHistoryRow[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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
      setToast(`"${picked.name}" isn't a supported file type. Use .csv or .xlsx.`);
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
        setToast(e instanceof Error ? e.message : String(e));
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
      setToast(`${result.inserted.toLocaleString()} rows saved to ${dept.name}${extra}.`);
      resetPreview();
      refreshHistory();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Upload failed. Please try again.");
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
      setToast(`Recorded ${aggQtyNum.toLocaleString()} ${result.unit} for ${aggProgram.trim()}${extra}.`);
      setAggProgram(""); setAggQty(""); setAggNote("");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not save the entry.");
    } finally {
      setAggSubmitting(false);
    }
  };

  // ---- admin delete of a bad upload (SCRUM-253) ---------------------------
  const deleteUpload = async (u: UploadHistoryRow) => {
    const ok = window.confirm(
      `Delete upload "${u.file_name}" (${u.row_count.toLocaleString()} rows) from ${u.department}? This cannot be undone.`,
    );
    if (!ok) return;
    try {
      const result = await api.deleteUpload(u.id);
      setToast(`Deleted ${result.rows_removed.toLocaleString()} rows from "${u.file_name}".`);
      refreshHistory();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not delete the upload.");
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

      <section className="upload-grid reveal" style={{ ["--i" as string]: 1 }}>
        {/* ---------- step 1: department ---------- */}
        <div className="panel">
          <div className="panel-head"><div><h2 className="panel-title">1 · Department</h2><p className="panel-sub">Who is this data for?</p></div></div>
          <div className="filter">
            <label htmlFor="u-dept">Department</label>
            <select id="u-dept" value={deptId} onChange={(e) => setDeptId(e.target.value)}>
              <option value="">Select…</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <p className="kpi-hint" style={{ marginTop: 14 }}>
            Contributors only see their own department here; the Dean's office sees all (SCRUM-236).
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

      {toast && <div className="toast reveal" role="status"><Icon.Check /> {toast}</div>}

      {/* ---------- aggregate total for untracked services (SCRUM-244) ---------- */}
      <section className="panel reveal" style={{ ["--i" as string]: 3, marginTop: 20 }}>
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
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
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
          <span className="kpi-hint">Stored as a single interaction (no per-student data). Audit-logged.</span>
          <button type="button" className="btn-primary" disabled={!aggValid || aggSubmitting} onClick={submitAggregate}>
            {aggSubmitting ? "Saving…" : "Record total"}
          </button>
        </div>
      </section>

      {/* ---------- history (SCRUM-34) ---------- */}
      <section className="panel reveal" style={{ ["--i" as string]: 3, marginTop: 20 }}>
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
                  <td>{formatTimestamp(u.timestamp)}</td>
                  <td><span className={"status " + (u.status === "accepted" ? "ok" : "bad")}>{u.status}</span></td>
                  {user.is_admin && (
                    <td>
                      {u.status === "accepted" && (
                        <button type="button" className="btn-ghost" onClick={() => deleteUpload(u)}>Delete</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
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
