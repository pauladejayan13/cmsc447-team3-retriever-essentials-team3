// pages/Populations.tsx — Jake's question: "What can you tell me about our veterans?"
//
// One screen per student population: how many we know of, and how they engage
// with each center.  Aggregates only — never a list of students — and the
// small-cell rule ("<5") applies just like everywhere else.
//
// MOCKUP NOTE: the numbers below are hard-coded sample data.  Real numbers
// need the optional "population" tag in the upload template (SCRUM-240), so
// departments can say "this row was a veteran student" without identifying them.

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Icon, Kpi, PageHeader } from "../ui";

const GOLD = "#FDB515";

// Sample populations and the centers each one touched.  Shaped like what
// /metrics/populations/{tag} will return once SCRUM-240 lands.
const SAMPLE = {
  veterans: {
    label: "Veteran students",
    headcount: 412,
    reached: 187,
    interactions: 1344,
    note: "Veteran Student Services check-ins plus any other center visits tagged 'veteran'.",
    centers: [
      { center: "Veteran Student Services", students: 171, interactions: 1104 },
      { center: "Retriever Essentials", students: 54, interactions: 168 },
      { center: "Student Engagement", students: 33, interactions: 61 },
      { center: "Retriever CARE", students: "<5", interactions: 11 },
    ],
  },
  grad: {
    label: "Graduate students",
    headcount: 3210,
    reached: 902,
    interactions: 2870,
    note: "Grad Student Life space on the 3rd floor of the Commons plus other centers.",
    centers: [
      { center: "Grad Student Life", students: 640, interactions: 1980 },
      { center: "Retriever Essentials", students: 298, interactions: 712 },
      { center: "Student Engagement", students: 121, interactions: 158 },
      { center: "Retriever CARE", students: 19, interactions: 20 },
    ],
  },
  firstgen: {
    label: "First-generation students",
    headcount: 2980,
    reached: 1105,
    interactions: 4120,
    note: "Tag supplied by the department at upload; not pulled from PeopleSoft.",
    centers: [
      { center: "Retriever Essentials", students: 812, interactions: 2905 },
      { center: "Student Engagement", students: 401, interactions: 990 },
      { center: "Retriever CARE", students: 46, interactions: 131 },
      { center: "Mosaic", students: 88, interactions: 94 },
    ],
  },
} as const;
type Key = keyof typeof SAMPLE;

export default function Populations() {
  const [key, setKey] = useState<Key>("veterans");
  const pop = SAMPLE[key];
  const pct = Math.round((pop.reached / pop.headcount) * 100);

  return (
    <>
      <PageHeader
        eyebrow="Populations"
        title={pop.label}
        subtitle="A one-screen snapshot for leadership: how many students in this group we know of, and which centers they use."
        right={<span className="pill warn"><Icon.Alert /> Sample data · live population tags coming soon</span>}
      />

      <section className="filters reveal" style={{ ["--i" as string]: 1 }}>
        <div className="filter">
          <label htmlFor="p-pop">Population</label>
          <select id="p-pop" value={key} onChange={(e) => setKey(e.target.value as Key)}>
            {(Object.keys(SAMPLE) as Key[]).map((k) => <option key={k} value={k}>{SAMPLE[k].label}</option>)}
          </select>
        </div>
        <div className="filter">
          <label>Term</label>
          <select defaultValue="fa26"><option value="fa26">Fall 2026</option><option value="sp26">Spring 2026</option><option value="ay">Academic year 25–26</option></select>
        </div>
      </section>

      <section className="kpis reveal" style={{ ["--i" as string]: 2 }}>
        <Kpi icon={<Icon.Users />} label="Known headcount" value={pop.headcount} hint="From the department's own count, not the registrar" />
        <Kpi icon={<Icon.User />} label="Reached by a center" value={pop.reached} hint={`${pct}% of headcount`} />
        <Kpi icon={<Icon.Pulse />} label="Interactions" value={pop.interactions} hint="All centers, selected term" />
      </section>

      <section className="chart-grid reveal" style={{ ["--i" as string]: 3 }}>
        <div className="panel">
          <div className="panel-head">
            <div><h2 className="panel-title">Which centers they use</h2><p className="panel-sub">{pop.note}</p></div>
            <span className="panel-legend"><span className="legend-swatch" /> Interactions</span>
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={[...pop.centers]} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="2 4" horizontal={false} />
              <XAxis type="number" tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="center" tickLine={false} axisLine={false} width={160} />
              <Tooltip cursor={{ fill: "rgba(10,10,10,0.04)" }} />
              <Bar dataKey="interactions" fill={GOLD} radius={[0, 4, 4, 0]} name="Interactions" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel">
          <div className="panel-head"><div><h2 className="panel-title">By center</h2><p className="panel-sub">Distinct students, suppressed under 5.</p></div></div>
          <table className="data-table">
            <thead><tr><th>Center</th><th className="num">Students</th><th className="num">Interactions</th></tr></thead>
            <tbody>
              {pop.centers.map((c) => (
                <tr key={c.center}><td>{c.center}</td>
                  <td className="num">{typeof c.students === "number" ? c.students.toLocaleString() : <span className="kpi-suppressed">{c.students}</span>}</td>
                  <td className="num">{c.interactions.toLocaleString()}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
