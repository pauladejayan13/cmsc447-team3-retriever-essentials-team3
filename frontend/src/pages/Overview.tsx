// pages/Overview.tsx — the main dashboard: filters, KPIs, trend, department comparison.
//
// What changed from the first skeleton:
//   • KPIs are department-aware.  With "All departments" you get the generic three;
//     pick Retriever Essentials and you get pounds / est. value / visits — the same
//     numbers Michael showed from PantrySoft.  Pick Student Engagement and you get
//     attendees / members.  This comes from the new /metrics/programs route.
//   • The "By department" chart dims the bars that are NOT the selected department
//     instead of ignoring the filter (the bug Paul spotted).

import { useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { api, Department, DepartmentTotals, Filters, ProgramTotals, Summary, TrendPoint } from "../api";
import { EmptyState, Icon, Kpi, PageHeader } from "../ui";


const PROGRAM_COLORS = [
  "#FDB515", "#333333", "#527DA5",
  "#629B78", "#9467BD", "#D97706",
];
const GOLD = "#FDB515";
const INK = "#0A0A0A";
const INK_DIM = "#D4D4D4";

export default function Overview({ departments }: { departments: Department[] }) {
  const [filters, setFilters] = useState<Filters>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [byDept, setByDept] = useState<DepartmentTotals[]>([]);
  const [programs, setPrograms] = useState<ProgramTotals[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Re-fetch everything whenever a filter changes.
  useEffect(() => {
    setError(null);
    setLoading(true);
    Promise.all([api.summary(filters), api.trend(filters), api.byDepartment(filters), api.byOfficeProgram(filters)])
      .then(([s, t, d, p]) => { setSummary(s); setTrend(t); setByDept(d); setPrograms(p); })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [filters]);

  const setFilter = (key: keyof Filters, value: string) =>
    setFilters((prev) => ({
      ...prev,
      [key]: value === "" ? undefined : key === "department_id" ? Number(value) : value,
    }));

  const hasFilter = useMemo(() => Object.values(filters).some((v) => v !== undefined && v !== ""), [filters]);
  const selectedDept = departments.find((d) => d.id === filters.department_id);

  // ---- roll the per-program rows up into the numbers each kind of department cares about
  const lbs = programs.filter((p) => p.unit === "lbs").reduce((a, p) => a + p.total_quantity, 0);
  const usd = programs.reduce((a, p) => a + (p.estimated_value_usd ?? 0), 0);
  const attendees = programs.filter((p) => p.unit === "attendees").reduce((a, p) => a + p.total_quantity, 0);
  const items = programs.filter((p) => p.unit === "items").reduce((a, p) => a + p.total_quantity, 0);
    const programNames = Array.from(
    new Set(programs.map((p) => p.program))
  );

  const comparisonData = Array.from(
    new Set(programs.map((p) => p.department))
  ).map((department) => ({
    department,
    values: programNames.map((program) =>
      programs
        .filter((p) =>
          p.department === department &&
          p.program === program
        )
        .reduce((sum, p) => sum + p.interactions, 0)
    ),
  }));
  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title={selectedDept ? selectedDept.name : "Basic Needs Impact"}
        subtitle={selectedDept
          ? `What ${selectedDept.name} delivered in the selected range.`
          : "Dean of Students portfolio at a glance — every department, one view."}
        right={<>
          <a className="btn-ghost" href={api.exportUrl(filters)} download>
            <Icon.File /> Export CSV
          </a>
          <span className="pill"><span className="dot" /> Fake data · uploads model</span>
        </>}
      />

      {/* ---------- filters ---------- */}
      <section className="filters reveal" style={{ ["--i" as string]: 1 }} aria-label="Filters">
        <div className="filter">
          <label htmlFor="f-dept">Department</label>
          <select id="f-dept" value={filters.department_id ?? ""} onChange={(e) => setFilter("department_id", e.target.value)}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="filter">
          <label htmlFor="f-from">From</label>
          <input id="f-from" type="date" value={filters.start ?? ""} onChange={(e) => setFilter("start", e.target.value)} />
        </div>
        <div className="filter">
          <label htmlFor="f-to">To</label>
          <input id="f-to" type="date" value={filters.end ?? ""} onChange={(e) => setFilter("end", e.target.value)} />
        </div>
        <button type="button" className="filter-reset" onClick={() => setFilters({})} disabled={!hasFilter}>Reset</button>
      </section>

      {error && <div className="error-banner" role="alert"><Icon.Alert /> Could not reach the API — {error}</div>}

      {/* ---------- KPI row: picks the right numbers for the selected department ---------- */}
      <section className="kpis reveal" style={{ ["--i" as string]: 2 }} aria-label="Summary">
  {selectedDept?.kind === "service" && lbs > 0 ? (
    <>
      <Kpi
        icon={<Icon.Box />}
        label="Food distributed"
        value={lbs}
        suffix=" lbs"
        hint="Pantry + market, PantrySoft export"
        loading={loading}
        provenance={summary?.provenance?.food_distributed}
      />
      <Kpi
        icon={<Icon.Dollar />}
        label="Estimated value"
        value={usd}
        prefix="$"
        hint="USDA average $/lb"
        loading={loading}
        provenance={summary?.provenance?.food_distributed}
      />
      <Kpi
        icon={<Icon.Pulse />}
        label="Visits"
        value={summary?.interactions}
        hint="Every check-in counts once"
        loading={loading}
        provenance={summary?.provenance?.interactions}
      />
      <Kpi
        icon={<Icon.User />}
        label="Students served"
        value={summary?.students_served}
        hint="Distinct hashed IDs"
        loading={loading}
        suppressBadge
        provenance={summary?.provenance?.students_served}
      />
    </>
  ) : selectedDept?.kind === "engagement" ? (
    <>
      <Kpi
        icon={<Icon.Users />}
        label="Attendance"
        value={attendees}
        hint="Event + center check-ins"
        loading={loading}
        provenance={summary?.provenance?.attendance}
      />
      <Kpi
        icon={<Icon.Pulse />}
        label="Interactions"
        value={summary?.interactions}
        hint="Total touch-points in range"
        loading={loading}
        provenance={summary?.provenance?.interactions}
      />
      <Kpi
        icon={<Icon.User />}
        label="Students reached"
        value={summary?.students_served}
        hint="Distinct hashed IDs"
        loading={loading}
        suppressBadge
        provenance={summary?.provenance?.students_served}
      />
    </>
  ) : (
    <>
      <Kpi
        icon={<Icon.Pulse />}
        label="Interactions"
        value={summary?.interactions}
        hint="Total student touch-points in range"
        loading={loading}
        provenance={summary?.provenance?.interactions}
      />
      <Kpi
        icon={<Icon.Box />}
        label="Food distributed"
        value={lbs}
        suffix=" lbs"
        hint={items ? `+ ${Math.round(items).toLocaleString()} clothing items` : "Across all pantry programs"}
        loading={loading}
        provenance={summary?.provenance?.food_distributed}
      />
      <Kpi
        icon={<Icon.User />}
        label="Students served"
        value={summary?.students_served}
        hint="Distinct hashed IDs, all departments"
        loading={loading}
        suppressBadge
        provenance={summary?.provenance?.students_served}
      />
    </>
  )}
</section>

      {/* ---------- charts ---------- */}
      <section className="chart-grid" aria-label="Charts">
        <div className="panel reveal" style={{ ["--i" as string]: 3 }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Monthly trend</h2>
              <p className="panel-sub">Student interactions per month.</p>
            </div>
            <span className="panel-legend"><span className="legend-swatch" /> Interactions</span>
          </div>
          {loading ? <div className="skeleton block" aria-hidden /> : trend.length === 0 ? (
            <EmptyState title="No interactions in this range" hint="Widen the date filter or clear it to see data." />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" vertical={false} />
                <XAxis dataKey="period" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)} />
                <Tooltip cursor={{ stroke: INK, strokeOpacity: 0.15, strokeWidth: 1 }} />
                <Line type="monotone" dataKey="interactions" stroke={GOLD} strokeWidth={2}
                      dot={{ r: 3, stroke: GOLD, strokeWidth: 2, fill: "#fff" }}
                      activeDot={{ r: 5, stroke: INK, strokeWidth: 2, fill: GOLD }} name="Interactions" />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="panel reveal" style={{ ["--i" as string]: 4 }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">By department</h2>
              <p className="panel-sub">{selectedDept ? `${selectedDept.name} highlighted.` : "Interactions per department in range."}</p>
            </div>
            <span className="panel-legend"><span className="legend-swatch ink" /> Interactions</span>
          </div>
          {loading ? <div className="skeleton block" aria-hidden /> : byDept.length === 0 ? (
            <EmptyState title="No departments to compare yet" hint="Load fake data with `py -m app.seed`." />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={byDept} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" vertical={false} />
                <XAxis dataKey="department" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)} />
                <Tooltip cursor={{ fill: "rgba(10,10,10,0.04)" }} />
                <Bar dataKey="interactions" radius={[4, 4, 0, 0]} name="Interactions">
                  {/* One <Cell> per bar lets us dim everything except the selected department. */}
                  {byDept.map((d) => (
                    <Cell key={d.department} fill={!selectedDept || d.department === selectedDept.name ? INK : INK_DIM} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
            {/* SCRUM-135: Office/program comparison */}
      <section className="panel reveal"
        style={{ marginTop: 20, minWidth: 0 }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">
              Office/Program Comparison
            </h2>
            <p className="panel-sub">
              Student interactions by department and program.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="skeleton block" aria-hidden />
        ) : comparisonData.length === 0 ? (
          <EmptyState
            title="No programs to compare"
            hint="Try adjusting the filters."
          />
        ) : (
          <>
            <ResponsiveContainer width="100%" height={320}>
              <BarChart data={comparisonData}
                margin={{ top: 8, right: 12, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="2 4"
                  vertical={false} />
                <XAxis dataKey="department" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                {programNames.map((program, index) => (
                  <Bar
                    key={program}
                    dataKey={`values[${index}]`}
                    name={program}
                    fill={PROGRAM_COLORS[index % PROGRAM_COLORS.length]}
                    radius={[4, 4, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>

            <div style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              justifyContent: "center"
            }}>
              {programNames.map((program, index) => (
                <span key={program}>
                  <span style={{
                    display: "inline-block",
                    width: 12,
                    height: 12,
                    marginRight: 6,
                    backgroundColor:
                      PROGRAM_COLORS[index % PROGRAM_COLORS.length]
                  }} />
                  {program}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
      {/* ---------- program breakdown table ---------- */}
      <section className="panel reveal" style={{ ["--i" as string]: 5, marginTop: 20 }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Programs</h2>
            <p className="panel-sub">Each program reported in its own unit, the way the department tracks it.</p>
          </div>
        </div>
        {loading ? <div className="skeleton block" aria-hidden /> : (
          <table className="data-table">
            <thead>
              <tr><th>Department</th><th>Program</th><th className="num">Total</th><th className="num">Interactions</th><th className="num">Students</th><th className="num">Est. value</th></tr>
            </thead>
            <tbody>
              {programs.map((p) => (
                <tr key={p.department + p.program}>
                  <td>{p.department}</td>
                  <td>{p.program}</td>
                  <td className="num">{Math.round(p.total_quantity).toLocaleString()} <span className="unit">{p.unit}</span></td>
                  <td className="num">{p.interactions.toLocaleString()}</td>
                  <td className="num">{typeof p.students_served === "number" ? p.students_served.toLocaleString() : p.students_served}</td>
                  <td className="num">{p.estimated_value_usd ? `$${Math.round(p.estimated_value_usd).toLocaleString()}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
