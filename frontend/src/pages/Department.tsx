// pages/Department.tsx — SCRUM-36: one office's own dashboard.
//
// Scoped to a single department: its KPIs in its own units, its monthly trend,
// a programs breakdown, plus any approved stories tagged to the office. All
// writes still go through the per-department scope on the server (SCRUM-236);
// a contributor lands here automatically for their assigned department.

import { useEffect, useMemo, useState } from "react";
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type AuthUser, type Department, type ProgramTotals, type StoryRow, type Summary, type TrendPoint } from "../api";
import { ApprovedStoryCards } from "../components/ApprovedStoryCards";
import { EmptyState, Icon, Kpi, PageHeader, formatLocalDateTime, friendlyError } from "../ui";
import { COLORS, formatMonthTick, gridProps, niceTicks, tooltipCursor, yAxisProps } from "../chartTheme";

type Props = {
  departments: Department[];
  user: AuthUser;
  initialDepartmentId?: number;
};

export default function DepartmentPage({ departments, user, initialDepartmentId }: Props) {
  const writable = user.is_admin ? departments : departments.filter((d) => user.department_ids.includes(d.id));
  const defaultId = initialDepartmentId ?? writable[0]?.id ?? departments[0]?.id;
  const [deptId, setDeptId] = useState<number | undefined>(defaultId);
  const [start, setStart] = useState<string>("");
  const [end, setEnd] = useState<string>("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [programs, setPrograms] = useState<ProgramTotals[]>([]);
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const dept = departments.find((d) => d.id === deptId);
  const filters = useMemo(() => ({ department_id: deptId, start: start || undefined, end: end || undefined }), [deptId, start, end]);

  useEffect(() => {
    if (!deptId) return;
    setError(null); setLoading(true);
    Promise.all([
      api.summary(filters),
      api.trend(filters),
      api.programs(filters),
      api.listStories("approved", deptId).catch(() => [] as StoryRow[]),
    ])
      .then(([s, t, p, st]) => { setSummary(s); setTrend(t); setPrograms(p); setStories(st); })
      .catch((e) => setError(friendlyError(e)))
      .finally(() => setLoading(false));
  }, [filters, deptId]);

  const lbs = programs.filter((p) => p.unit === "lbs").reduce((a, p) => a + p.total_quantity, 0);
  const usd = programs.reduce((a, p) => a + (p.estimated_value_usd ?? 0), 0);
  const attendees = programs.filter((p) => p.unit === "attendees").reduce((a, p) => a + p.total_quantity, 0);

  return (
    <>
      <PageHeader
        eyebrow="Department"
        title={dept?.name ?? "Department"}
        subtitle={dept ? `What ${dept.name} delivered in the selected range.` : "Pick a department."}
        right={deptId && (
          <a className="btn-ghost" href={api.exportUrl(filters)} download>
            <Icon.File /> Export CSV
          </a>
        )}
      />

      <section className="filters reveal" style={{ ["--i" as string]: 1 }} aria-label="Filters">
        <div className="filter">
          <label htmlFor="dp-dept">Department</label>
          <select id="dp-dept" value={deptId ?? ""} onChange={(e) => setDeptId(Number(e.target.value) || undefined)}>
            {(writable.length ? writable : departments).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="filter"><label htmlFor="dp-from">From</label><input id="dp-from" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div className="filter"><label htmlFor="dp-to">To</label><input id="dp-to" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        <button type="button" className="filter-reset" onClick={() => { setStart(""); setEnd(""); }} disabled={!start && !end}>Reset</button>
      </section>

      {error && <div className="error-banner" role="alert"><Icon.Alert /> {error}</div>}

      <section className="kpis reveal" style={{ ["--i" as string]: 2 }} aria-label="Summary">
        {dept?.kind === "service" ? (
          <>
            <Kpi icon={<Icon.Box />} label="Food distributed" value={lbs} suffix=" lbs" hint="Pantry + market" loading={loading} provenance={summary?.provenance?.food_distributed} />
            <Kpi icon={<Icon.Dollar />} label="Estimated value" value={usd} prefix="$" hint="USDA average $/lb" loading={loading} provenance={summary?.provenance?.food_distributed} />
            <Kpi icon={<Icon.Pulse />} label="Visits" value={summary?.interactions} hint="Every check-in counts once" loading={loading} provenance={summary?.provenance?.interactions} />
            <Kpi icon={<Icon.User />} label="Students served" value={summary?.students_served} hint="Unique students in this office" loading={loading} suppressBadge provenance={summary?.provenance?.students_served} />
          </>
        ) : (
          <>
            <Kpi icon={<Icon.Users />} label="Attendance" value={attendees} hint="Event + center check-ins" loading={loading} provenance={summary?.provenance?.attendance} />
            <Kpi icon={<Icon.Pulse />} label="Interactions" value={summary?.interactions} hint="Total touch-points in range" loading={loading} provenance={summary?.provenance?.interactions} />
            <Kpi icon={<Icon.User />} label="Students reached" value={summary?.students_served} hint="Unique students in this office" loading={loading} suppressBadge provenance={summary?.provenance?.students_served} />
          </>
        )}
      </section>

      <section className="panel reveal" style={{ ["--i" as string]: 3 }}>
        <div className="panel-head">
          <div><h2 className="panel-title">Monthly trend</h2><p className="panel-sub">Student interactions per month.</p></div>
          <span className="panel-legend"><span className="legend-swatch" /> Interactions</span>
        </div>
        {loading ? <div className="skeleton block" aria-hidden /> : trend.length === 0 ? (
          <EmptyState title="No interactions in this range" hint="Widen the date filter or clear it to see data." />
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: COLORS.axisInk }} tickFormatter={formatMonthTick} />
              <YAxis {...yAxisProps} ticks={niceTicks(Math.max(...trend.map(t => t.interactions || 0)))} />
              <Tooltip cursor={tooltipCursor.line} />
              <Line type="monotone" dataKey="interactions" stroke={COLORS.gold} strokeWidth={2}
                    dot={{ r: 3, stroke: COLORS.gold, strokeWidth: 2, fill: "#fff" }}
                    activeDot={{ r: 5, stroke: COLORS.ink, strokeWidth: 2, fill: COLORS.gold }} name="Interactions" />
            </LineChart>
          </ResponsiveContainer>
        )}
      </section>

      <section className="panel reveal" style={{ ["--i" as string]: 4, marginTop: 20 }}>
        <div className="panel-head">
          <div><h2 className="panel-title">Programs</h2><p className="panel-sub">Each program reported in its own unit.</p></div>
        </div>
        {loading ? <div className="skeleton block" aria-hidden /> : programs.length === 0 ? (
          <EmptyState title="No programs recorded in this range" hint="Try widening the date filter." />
        ) : (
          <table className="data-table">
            <thead><tr><th>Program</th><th className="num">Total</th><th className="num">Interactions</th><th className="num">Students</th><th className="num">Est. value</th></tr></thead>
            <tbody>
              {programs.map((p) => (
                <tr key={p.program}>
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
