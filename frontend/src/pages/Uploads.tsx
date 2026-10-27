// pages/Uploads.tsx — the batch-upload workflow the stakeholders asked for.
//
// Michael (Retriever Essentials): "each department exports a CSV from its own
// system and uploads it on a schedule."  This page is that flow:
//   1. pick your department
//   2. drop the CSV/XLSX export (or download our template first)
//   3. we read the first rows IN THE BROWSER and show a preview + column mapping
//   4. click Upload
//
// For the stakeholder mockup the final "Upload" is simulated (nothing is sent to
// the API yet).  SCRUM-33 wires it to POST /uploads with pandas validation.
// Everything else — file reading, preview, mapping — is real and stays.

import { useMemo, useRef, useState } from "react";
import { api, type Department, type UploadRow } from "../api";
import { Icon, PageHeader } from "../ui";

// The standard columns every department maps its export onto (SCRUM-14).
// "student_id" is hashed the moment it reaches the server and never stored raw.
const TEMPLATE_COLUMNS = [
  { key: "date", label: "Date", required: true, hint: "YYYY-MM-DD" },
  { key: "program", label: "Program / service", required: true, hint: "e.g. Pantry visit, Farmers market, Event" },
  { key: "quantity", label: "Quantity", required: true, hint: "lbs, items, or attendee count" },
  { key: "unit", label: "Unit", required: false, hint: "lbs · items · visits · attendees" },
  { key: "student_id", label: "Campus ID (optional)", required: false, hint: "hashed on upload, never stored" },
  { key: "population", label: "Population tag (optional)", required: false, hint: "veteran · grad · first-gen …" },
] as const;

type Row = Record<string, string>;
type Upload = { id: number; dept: string; file: string; rows: number; at: string; status: "Validated" | "Rejected" };

/** Tiny CSV reader — enough for a preview.  Handles quoted commas; not a full parser. */
function parseCsv(text: string): { headers: string[]; rows: Row[] } {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
  const split = (l: string) => {
    const out: string[] = []; let cur = ""; let q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = split(lines[0] ?? "");
  // Backend hard-caps a single POST at 10,000 rows (uploads.MAX_ROWS); match
  // that here so the preview reflects what will actually be sent. The UI
  // still slices to 10 for the on-screen table (further down).
  const rows = lines.slice(1, 10_001).map((l) => {
    const cells = split(l); const r: Row = {};
    headers.forEach((h, i) => { r[h] = cells[i] ?? ""; });
    return r;
  });
  return { headers, rows };
}

/** Guess which template column an export column belongs to, from its name. */
function guessMapping(header: string): string {
  const h = header.toLowerCase();
  if (/date|day|when/.test(h)) return "date";
  if (/program|service|event|type/.test(h)) return "program";
  if (/lbs|pound|weight|qty|quantity|count|attend|amount/.test(h)) return "quantity";
  if (/unit/.test(h)) return "unit";
  if (/campus|student|id\b|umbc/.test(h)) return "student_id";
  if (/pop|veteran|cohort|group/.test(h)) return "population";
  return "";
}

export default function Uploads({ departments }: { departments: Department[] }) {
  const [deptId, setDeptId] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});   // export column -> template key
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [history, setHistory] = useState<Upload[]>([
    // a couple of fake past uploads so the table isn't empty in the demo
    { id: 2, dept: "Retriever Essentials", file: "pantrysoft_aug_2026.csv", rows: 1842, at: "Sep 2, 2026", status: "Validated" },
    { id: 1, dept: "Student Engagement", file: "myumbc_events_aug.xlsx", rows: 312, at: "Sep 1, 2026", status: "Validated" },
  ]);
  const inputRef = useRef<HTMLInputElement>(null);

  // ---- read the dropped/picked file in the browser --------------------------
  // The file picker's `accept` attribute enforces this list for click-to-browse,
  // but drag-and-drop bypasses `accept`, so we re-check here. Non-matching files
  // are rejected cleanly instead of silently sitting in the dropzone.
  const SUPPORTED = /\.(csv|xlsx|xls)$/i;
  const readFile = (file: File) => {
    if (!SUPPORTED.test(file.name)) {
      const ext = file.name.includes(".") ? file.name.split(".").pop() : "no extension";
      setHeaders([]); setRows([]); setFileName("");
      setToast(`"${file.name}" (.${ext}) isn't a supported file type. Use .csv, .xlsx, or .xls.`);
      return;
    }
    setFileName(file.name);
    if (!/\.csv$/i.test(file.name)) {
      // XLSX parsing happens server-side with pandas (SCRUM-33); preview CSV only for now.
      setHeaders([]); setRows([]);
      setToast("Excel files are accepted; preview is CSV-only in this mockup.");
      return;
    }
    file.text().then((text) => {
      const { headers, rows } = parseCsv(text);
      setHeaders(headers);
      setRows(rows);
      const m: Record<string, string> = {};
      headers.forEach((h) => { m[h] = guessMapping(h); });
      setMapping(m);
      setToast(null);
    });
  };

  // ---- validation summary shown above the Upload button -------------------
  const problems = useMemo(() => {
    const mapped = new Set(Object.values(mapping));
    const missing = TEMPLATE_COLUMNS.filter((c) => c.required && !mapped.has(c.key)).map((c) => c.label);
    const badDates = rows.filter((r) => {
      const col = Object.keys(mapping).find((k) => mapping[k] === "date");
      return col && r[col] && isNaN(Date.parse(r[col]));
    }).length;
    return { missing, badDates };
  }, [mapping, rows]);

  const [uploading, setUploading] = useState(false);
  const canUpload = !uploading && deptId !== "" && rows.length > 0 && problems.missing.length === 0 && problems.badDates === 0;

  // SCRUM-33: real API call. Applies the user's column mapping client-side,
  // sends the resulting rows to the server, which hashes student IDs,
  // auto-creates missing programs within the department, and inserts rows
  // tagged source="upload" so they can be distinguished from the seed.
  const doUpload = async () => {
    const dept = departments.find((d) => String(d.id) === deptId);
    if (!dept) return;
    const col = (key: string) => Object.keys(mapping).find((k) => mapping[k] === key);
    const dateCol = col("date");
    const programCol = col("program");
    const quantityCol = col("quantity");
    const unitCol = col("unit");
    const studentCol = col("student_id");
    const popCol = col("population");
    const uploadRows: UploadRow[] = rows.map((r) => ({
      date: dateCol ? r[dateCol] : "",
      program: programCol ? r[programCol] : "",
      quantity: quantityCol ? parseFloat(r[quantityCol] || "0") : 0,
      unit: unitCol && r[unitCol] ? r[unitCol] : undefined,
      student_id: studentCol && r[studentCol] ? r[studentCol] : undefined,
      population: popCol && r[popCol] ? r[popCol] : undefined,
    }));
    setUploading(true);
    try {
      const result = await api.upload(dept.id, uploadRows);
      const extra = result.programs_created.length
        ? ` (created ${result.programs_created.length} new program${result.programs_created.length === 1 ? "" : "s"})`
        : "";
      setHistory((h) => [{ id: h.length + 1, dept: dept.name, file: fileName, rows: result.inserted, at: "Just now", status: "Validated" }, ...h]);
      setToast(`${result.inserted.toLocaleString()} rows saved to ${dept.name}${extra}.`);
      setHeaders([]); setRows([]); setFileName("");
    } catch (err) {
      setHistory((h) => [{ id: h.length + 1, dept: dept.name, file: fileName, rows: rows.length, at: "Just now", status: "Rejected" }, ...h]);
      setToast(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  // ---- download a blank template CSV ---------------------------------------
  const downloadTemplate = () => {
    const csv = TEMPLATE_COLUMNS.map((c) => c.key).join(",") + "\n2026-09-01,Pantry visit,6.5,lbs,,\n";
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
          <div className="panel-head"><div><h2 className="panel-title">2 · File</h2><p className="panel-sub">CSV or Excel export.</p></div></div>
          <div
            className={"dropzone" + (dragOver ? " is-over" : "") + (fileName ? " has-file" : "")}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) readFile(f); }}
            onClick={() => inputRef.current?.click()}
            role="button" tabIndex={0}
          >
            <Icon.Upload />
            {fileName ? <><strong>{fileName}</strong><span>{rows.length ? `${rows.length} rows read` : "ready"}</span></>
                      : <><strong>Drop file here</strong><span>or click to browse · .csv .xlsx</span></>}
            <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); }} />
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

          <h3 className="panel-title" style={{ marginTop: 22 }}>Preview <span className="unit">first {Math.min(rows.length, 10)} of {rows.length} rows</span></h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr>{headers.map((h) => <th key={h}>{h}{mapping[h] && <span className="unit"> → {mapping[h]}</span>}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 10).map((r, i) => <tr key={i}>{headers.map((h) => <td key={h}>{r[h]}</td>)}</tr>)}</tbody>
            </table>
          </div>

          <div className="upload-footer">
            <div className="upload-checks">
              {problems.missing.length > 0 && <span className="check bad"><Icon.Alert /> Missing required: {problems.missing.join(", ")}</span>}
              {problems.badDates > 0 && <span className="check bad"><Icon.Alert /> {problems.badDates} rows have an unreadable date</span>}
              {canUpload && <span className="check ok"><Icon.Check /> {rows.length} rows ready · nothing commits unless every row passes</span>}
              {deptId === "" && <span className="check bad"><Icon.Alert /> Pick a department first</span>}
            </div>
            <button type="button" className="btn-primary" disabled={!canUpload} onClick={doUpload}>{uploading ? "Uploading…" : `Upload ${rows.length ? `${rows.length} rows` : ""}`}</button>
          </div>
        </section>
      )}

      {toast && <div className="toast reveal" role="status"><Icon.Check /> {toast}</div>}

      {/* ---------- history ---------- */}
      <section className="panel reveal" style={{ ["--i" as string]: 3, marginTop: 20 }}>
        <div className="panel-head"><div><h2 className="panel-title">Recent uploads</h2><p className="panel-sub">Who uploaded what, and whether it passed validation.</p></div></div>
        <table className="data-table">
          <thead><tr><th>Department</th><th>File</th><th className="num">Rows</th><th>When</th><th>Status</th></tr></thead>
          <tbody>
            {history.map((u) => (
              <tr key={u.id}><td>{u.dept}</td><td>{u.file}</td><td className="num">{u.rows.toLocaleString()}</td><td>{u.at}</td>
                <td><span className={"status " + (u.status === "Validated" ? "ok" : "bad")}>{u.status}</span></td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
