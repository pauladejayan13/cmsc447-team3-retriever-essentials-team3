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
import { api, Department, DepartmentTotals, Filters, ProgramTotals, StoryRow, Summary, TrendPoint } from "../api";
import { ApprovedStoryCards } from "../components/ApprovedStoryCards";
import { EmptyState, Icon, Kpi, PageHeader, formatLocalDateTime } from "../ui";
import { CATEGORICAL, COLORS, formatMonthTick, gridProps, niceTicks, tooltipCursor, xAxisProps, yAxisProps } from "../chartTheme";

export default function Overview({ departments }: { departments: Department[] }) {
  const [filters, setFilters] = useState<Filters>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [byDept, setByDept] = useState<DepartmentTotals[]>([]);
  const [programs, setPrograms] = useState<ProgramTotals[]>([]);
  const [stories, setStories] = useState<StoryRow[]>([]);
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
    // Approved stories are public-read; a failure here must never blank the
    // dashboard numbers. Swallow + empty-array so the main render proceeds.
    api.listStories("approved", filters.department_id).then(setStories).catch(() => setStories([]));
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
            <Kpi icon={<Icon.Box />}    label="Food distributed" value={lbs}                        suffix=" lbs" hint="Pantry + market, PantrySoft export" loading={loading} provenance={summary?.provenance?.food_distributed} />
            <Kpi icon={<Icon.Dollar />} label="Estimated value"  value={usd}                        prefix="$"    hint="USDA average $/lb"                 loading={loading} provenance={summary?.provenance?.food_distributed} />
            <Kpi icon={<Icon.Pulse />}  label="Visits"           value={summary?.interactions}                    hint="Every check-in counts once"         loading={loading} provenance={summary?.provenance?.interactions} />
            <Kpi icon={<Icon.User />}   label="Students served"  value={summary?.students_served}                 hint="Unique students in this office"      loading={loading} suppressBadge provenance={summary?.provenance?.students_served} />
          </>
        ) : selectedDept?.kind === "engagement" ? (
          <>
            <Kpi icon={<Icon.Users />} label="Attendance"    value={attendees}                 hint="Event + center check-ins"        loading={loading} provenance={summary?.provenance?.attendance} />
            <Kpi icon={<Icon.Pulse />} label="Interactions"  value={summary?.interactions}     hint="Total touch-points in range"     loading={loading} provenance={summary?.provenance?.interactions} />
            <Kpi icon={<Icon.User />}  label="Students reached" value={summary?.students_served} hint="Unique students in this office" loading={loading} suppressBadge provenance={summary?.provenance?.students_served} />
          </>
        ) : (
          <>
            <Kpi icon={<Icon.Pulse />} label="Interactions"     value={summary?.interactions}     hint="Total student touch-points in range" loading={loading} provenance={summary?.provenance?.interactions} />
            <Kpi icon={<Icon.Box />}   label="Food distributed" value={lbs} suffix=" lbs"        hint={items ? `+ ${Math.round(items).toLocaleString()} clothing items` : "Across all pantry programs"} loading={loading} provenance={summary?.provenance?.food_distributed} />
            <Kpi icon={<Icon.User />}  label="Students served"  value={summary?.students_served} hint="Unique students, all departments"    loading={loading} suppressBadge provenance={summary?.provenance?.students_served} />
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
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: COLORS.axisInk }}
                       tickFormatter={formatMonthTick}
                       interval={trend.length > 10 ? 1 : 0} />
                <YAxis {...yAxisProps} ticks={niceTicks(Math.max(...trend.map(t => t.interactions || 0)))} />
                <Tooltip cursor={tooltipCursor.line} />
                <Line type="monotone" dataKey="interactions" stroke={COLORS.gold} strokeWidth={2}
                      dot={{ r: 3, stroke: COLORS.gold, strokeWidth: 2, fill: "#fff" }}
                      activeDot={{ r: 5, stroke: COLORS.ink, strokeWidth: 2, fill: COLORS.gold }} name="Interactions" />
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
            <EmptyState title="No departments to compare yet" hint="Widen the date filter or load more data." />
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={byDept} margin={{ top: 8, right: 12, left: 0, bottom: 12 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="department" {...xAxisProps} />
                <YAxis {...yAxisProps} ticks={niceTicks(Math.max(...byDept.map(d => d.interactions || 0)))} />
                <Tooltip cursor={tooltipCursor.bar} />
                <Bar dataKey="interactions" radius={[4, 4, 0, 0]} name="Interactions">
                  {/* One <Cell> per bar lets us dim everything except the selected department. */}
                  {byDept.map((d) => (
                    <Cell key={d.department} fill={!selectedDept || d.department === selectedDept.name ? COLORS.ink : COLORS.dim} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
      {/* Office / Program comparison (SCRUM-135, Joshua). Palette comes from
          the shared chartTheme so every chart on the page tells the same
          colour story — gold anchors the first series, ink anchors the
          second, the rest are muted earth tones (slate / clay / moss /
          dusty rose / lavender) that don't fight the brand. */}
      <section className="panel reveal" style={{ marginTop: 20, minWidth: 0 }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Office &amp; program comparison</h2>
            <p className="panel-sub">Student interactions by department and program in the selected range.</p>
          </div>
        </div>

        {loading ? (
          <div className="skeleton block" aria-hidden />
        ) : comparisonData.length === 0 ? (
          <EmptyState title="No programs to compare" hint="Widen the date filter or pick a different department." />
        ) : (
          <>
            <ResponsiveContainer width="100%" height={340}>
              <BarChart data={comparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 18 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="department" {...xAxisProps} />
                <YAxis {...yAxisProps} ticks={niceTicks(Math.max(0, ...comparisonData.flatMap((d) => d.values)))} allowDecimals={false} />
                <Tooltip cursor={tooltipCursor.bar} />
                {programNames.map((program, index) => (
                  <Bar
                    key={program}
                    dataKey={`values[${index}]`}
                    name={program}
                    fill={CATEGORICAL[index % CATEGORICAL.length]}
                    radius={[4, 4, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>

            <div className="chart-legend" role="list">
              {programNames.map((program, index) => (
                <span key={program} className="chart-legend-item" role="listitem">
                  <span className="chart-legend-swatch" style={{ background: CATEGORICAL[index % CATEGORICAL.length] }} aria-hidden />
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
      <ApprovedStoryCards stories={stories} formatDate={formatLocalDateTime} />
    </>
  );
}
