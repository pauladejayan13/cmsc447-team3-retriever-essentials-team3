// pages/RecordEntry.tsx — SCRUM-32 single-entry form.
// For a coordinator typing in one visit at a time (no file). The optional
// Campus ID never leaves the form as a raw value — the server hashes it.
//
// When the typed program already exists in the selected department, the unit
// locks to the program's recorded unit (so nobody can accidentally re-define
// Pantry visit as "attendees"). New program names keep the free-choice select.

import { useEffect, useMemo, useState } from "react";
import { api, type AuthUser, type Department, type PopulationTag, type ProgramTotals } from "../api";
import { PageHeader, Toast, friendlyError, type ToastState } from "../ui";

export default function RecordEntry({ departments, user }: { departments: Department[]; user: AuthUser }) {
  // Contributors only see their assigned departments; admins see all.
  const writable = user.is_admin ? departments : departments.filter((d) => user.department_ids.includes(d.id));
  const [deptId, setDeptId] = useState("");
  const [program, setProgram] = useState("");
  const [unit, setUnit] = useState("visits");
  const [occurredOn, setOccurredOn] = useState("");
  const [quantity, setQuantity] = useState("");
  const [studentId, setStudentId] = useState("");
  const [populationTag, setPopulationTag] = useState("");
  const [populationOptions, setPopulationOptions] = useState<PopulationTag[]>([]);
  useEffect(() => { api.populationTags().then(setPopulationOptions).catch(() => setPopulationOptions([])); }, []);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const [programs, setPrograms] = useState<ProgramTotals[]>([]);

  // Pull the program catalog for the selected department. The /metrics/programs
  // endpoint accepts a department filter, so we only fetch what we need.
  useEffect(() => {
    if (!deptId) { setPrograms([]); return; }
    api.programs({ department_id: Number(deptId) })
      .then(setPrograms)
      .catch(() => { /* non-fatal: the user can still type freely */ });
  }, [deptId]);

  // Normalise once so a typo in spacing doesn't fool the lookup.
  const programKey = program.trim().toLowerCase();
  const existing = useMemo(
    () => programs.find((p) => p.program.toLowerCase() === programKey),
    [programs, programKey],
  );
  // Lock unit the moment we recognise the program.
  useEffect(() => {
    if (existing && existing.unit && existing.unit !== unit) setUnit(existing.unit);
  }, [existing]);   // eslint-disable-line react-hooks/exhaustive-deps

  const qtyNum = Number(quantity);
  const canSubmit = !submitting
    && deptId !== "" && program.trim() !== ""
    && occurredOn !== "" && quantity !== "" && qtyNum > 0;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const result = await api.createInteraction({
        department_id: Number(deptId),
        program: program.trim(),
        unit: unit.trim() || "visits",
        occurred_on: occurredOn,
        quantity: qtyNum,
        student_id: studentId.trim() || undefined,
        population_tag: populationTag || undefined,
      });
      const extra = result.program_created ? ` (new program "${result.program}")` : "";
      setToast({ kind: "success", message: `Recorded ${qtyNum.toLocaleString()} ${result.unit} for ${program.trim()}${extra}.` });
      setProgram(""); setQuantity(""); setStudentId(""); setPopulationTag("");
    } catch (err) {
      setToast({ kind: "error", message: friendlyError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Record"
        title="Record a service interaction"
        subtitle="One check-in, visit or encounter. Campus IDs are hashed on arrival and never stored raw."
      />
      <section className="panel reveal" style={{ ["--i" as string]: 1 }}>
        <div className="mapping">
          <div className="filter">
            <label htmlFor="rec-dept">Department</label>
            <select id="rec-dept" value={deptId} onChange={(e) => setDeptId(e.target.value)}>
              <option value="">Select…</option>
              {writable.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="filter">
            <label htmlFor="rec-program">Program / service</label>
            <input
              id="rec-program"
              type="text"
              maxLength={120}
              value={program}
              onChange={(e) => setProgram(e.target.value)}
              placeholder="e.g. Pantry visit"
              list="rec-program-list"
            />
            {deptId && programs.length > 0 && (
              <datalist id="rec-program-list">
                {programs.map((p) => <option key={p.program} value={p.program} />)}
              </datalist>
            )}
          </div>
          <div className="filter">
            <label htmlFor="rec-unit">Unit</label>
            {existing ? (
              <>
                <select id="rec-unit" value={unit} disabled>
                  <option value={unit}>{unit}</option>
                </select>
                <span className="kpi-hint" style={{ marginTop: 4 }}>Uses this program's unit: {existing.unit}</span>
              </>
            ) : (
              <select id="rec-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="visits">visits</option>
                <option value="attendees">attendees</option>
                <option value="items">items</option>
                <option value="lbs">lbs</option>
                <option value="usd">usd</option>
              </select>
            )}
          </div>
          <div className="filter">
            <label htmlFor="rec-date">Date</label>
            <input id="rec-date" type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
          </div>
          <div className="filter">
            <label htmlFor="rec-qty">Quantity</label>
            <input id="rec-qty" type="number" min="0" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 1" />
          </div>
          <div className="filter">
            <label htmlFor="rec-sid">Campus ID (optional)</label>
            <input id="rec-sid" type="text" maxLength={50} value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="hashed on arrival" />
          </div>
          <div className="filter">
            <label htmlFor="rec-pop">Population (optional)</label>
            <select id="rec-pop" value={populationTag} onChange={(e) => setPopulationTag(e.target.value)}>
              <option value="">— none —</option>
              {populationOptions.map((p) => <option key={p.tag} value={p.tag}>{p.label}</option>)}
            </select>
          </div>
        </div>
        <div className="upload-footer">
          <span className="kpi-hint">Saved as a single hand-entered visit. Tracked in the activity log.</span>
          <button type="button" className="btn-primary" disabled={!canSubmit} onClick={submit}>
            {submitting ? "Saving…" : "Record interaction"}
          </button>
        </div>
      </section>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </>
  );
}
