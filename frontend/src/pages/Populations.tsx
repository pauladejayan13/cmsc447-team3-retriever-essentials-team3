// pages/Populations.tsx — SCRUM-240: per-population snapshot.
//
// One screen per student population (veterans, graduate students, …): how many
// we've engaged, which centers they use. Aggregates only; the server applies
// the same <5 suppression every other metrics route does.

import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type PopulationDetail, type PopulationsSummary, type PopulationTag } from "../api";
import { EmptyState, Icon, Kpi, PageHeader, friendlyError } from "../ui";

const GOLD = "#FDB515";

function isDetail(r: unknown): r is PopulationDetail {
  return !!r && typeof r === "object" && "tag" in (r as object) && "by_department" in (r as object);
}

export default function Populations() {
  const [tags, setTags] = useState<PopulationTag[]>([]);
  const [tag, setTag] = useState<string>("");
  const [summary, setSummary] = useState<PopulationsSummary | null>(null);
  const [detail, setDetail] = useState<PopulationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.populationTags()
      .then((list) => { setTags(list); if (list[0]) setTag(list[0].tag); })
      .catch((e) => setError(friendlyError(e)));
  }, []);

  useEffect(() => {
    if (!tag) return;
    api.populations({ tag })
      .then((r) => {
        if (isDetail(r)) { setDetail(r); setSummary(null); }
        else { setSummary(r); setDetail(null); }
      })
      .catch((e) => setError(friendlyError(e)));
  }, [tag]);

  const pct = useMemo(() => {
    if (!detail || typeof detail.headcount !== "number" || detail.headcount === 0) return null;
    const served = detail.by_department.reduce(
      (acc, d) => acc + (typeof d.students === "number" ? d.students : 0), 0,
    );
    return Math.round((served / detail.headcount) * 100);
  }, [detail]);

  return (
    <>
      <PageHeader
        eyebrow="Populations"
        title={detail?.label ?? "Populations"}
        subtitle="A one-screen snapshot for leadership: how many students we've seen in this group, and which centers they use."
      />

      <section className="filters reveal" style={{ ["--i" as string]: 1 }}>
        <div className="filter">
          <label htmlFor="p-pop">Population</label>
          <select id="p-pop" value={tag} onChange={(e) => setTag(e.target.value)}>
            {tags.map((t) => <option key={t.tag} value={t.tag}>{t.label}</option>)}
          </select>
        </div>
      </section>

      {error && <div className="error-banner" role="alert"><Icon.Alert /> {error}</div>}

      {detail && (
        <>
          <section className="kpis reveal" style={{ ["--i" as string]: 2 }}>
            <Kpi icon={<Icon.Users />} label="Students reached" value={detail.headcount} suppressBadge hint="Distinct students in this group" />
            <Kpi icon={<Icon.Pulse />} label="Interactions" value={detail.interactions} hint="Every touch-point tagged for this group" />
            {pct !== null && (
              <Kpi icon={<Icon.User />} label="Across departments" value={detail.by_department.length} hint={`${pct}% cross-center engagement`} />
            )}
          </section>

          <section className="chart-grid reveal" style={{ ["--i" as string]: 3 }}>
            <div className="panel">
              <div className="panel-head">
                <div><h2 className="panel-title">Which centers they use</h2><p className="panel-sub">Interactions per department in this group.</p></div>
                <span className="panel-legend"><span className="legend-swatch" /> Interactions</span>
              </div>
              {detail.by_department.length === 0 ? (
                <EmptyState title="No interactions tagged for this group yet" hint="Add a population tag on upload or record." />
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={detail.by_department} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" horizontal={false} />
                    <XAxis type="number" tickLine={false} axisLine={false} />
                    <YAxis type="category" dataKey="department" tickLine={false} axisLine={false} width={160} />
                    <Tooltip cursor={{ fill: "rgba(10,10,10,0.04)" }} />
                    <Bar dataKey="interactions" fill={GOLD} radius={[0, 4, 4, 0]} name="Interactions" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            <div className="panel">
              <div className="panel-head"><div><h2 className="panel-title">By center</h2><p className="panel-sub">Distinct students, suppressed under 5.</p></div></div>
              <table className="data-table">
                <thead><tr><th>Center</th><th className="num">Students</th><th className="num">Interactions</th></tr></thead>
                <tbody>
                  {detail.by_department.map((c) => (
                    <tr key={c.department}>
                      <td>{c.department}</td>
                      <td className="num">{typeof c.students === "number" ? c.students.toLocaleString() : <span className="kpi-suppressed">{c.students}</span>}</td>
                      <td className="num">{c.interactions.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {summary && !detail && (
        <section className="panel reveal" style={{ ["--i" as string]: 2 }}>
          <div className="panel-head"><div><h2 className="panel-title">All populations</h2><p className="panel-sub">Pick one above for the full breakdown.</p></div></div>
          <table className="data-table">
            <thead><tr><th>Population</th><th className="num">Students</th><th className="num">Interactions</th></tr></thead>
            <tbody>
              {summary.tags.map((t) => (
                <tr key={t.tag}>
                  <td>{t.label}</td>
                  <td className="num">{typeof t.headcount === "number" ? t.headcount.toLocaleString() : <span className="kpi-suppressed">{t.headcount}</span>}</td>
                  <td className="num">{t.interactions.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
