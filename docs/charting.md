# Charting tutorial (SCRUM-22)

The dashboard uses [Recharts](https://recharts.org/) because it works with
React out of the box, renders real SVG (great for a11y + print), and
composes charts from small pieces. This is a quick, repo-specific tour so
you can add a chart without reading the whole Recharts docs.

Open `frontend/src/pages/Overview.tsx` for the two real examples the paragraphs
below reference.

## The shape of a chart

Every chart in this repo follows the same four-layer sandwich:

1. **`<ResponsiveContainer width="100%" height={260}>`** — sizes the SVG to
   whatever CSS box it lives in. Without it, Recharts renders at 0×0.
2. **A chart component** (`<LineChart>` / `<BarChart>`) wrapping the data array.
3. **Axes + grid + tooltip** — `<XAxis dataKey="…">`, `<YAxis>`,
   `<CartesianGrid>`, `<Tooltip>`. The project uses `strokeDasharray="2 4"` on
   the grid and hides the axes' vertical rules (`axisLine={false}`,
   `tickLine={false}`) to match the house look.
4. **The actual mark** — `<Line>`, `<Bar>`, `<Cell>` — styled with the three
   palette constants from Overview.tsx:

   ```ts
   const GOLD = "#FDB515";
   const INK = "#0A0A0A";
   const INK_DIM = "#D4D4D4";
   ```

Use those three (plus the `PROGRAM_COLORS` array) so new charts don't drift
away from the UMBC black/gold language.

## Example 1 — Monthly trend (LineChart)

Lives at Overview.tsx around the "Monthly trend" panel. The data is
`trend: TrendPoint[]` from `/api/metrics/trend`. The call that matters:

```tsx
<ResponsiveContainer width="100%" height={260}>
  <LineChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
    <CartesianGrid strokeDasharray="2 4" vertical={false} />
    <XAxis dataKey="period" tickLine={false} axisLine={false} />
    <YAxis tickLine={false} axisLine={false} width={52}
           tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)} />
    <Tooltip cursor={{ stroke: INK, strokeOpacity: 0.15, strokeWidth: 1 }} />
    <Line type="monotone" dataKey="interactions" stroke={GOLD} strokeWidth={2}
          dot={{ r: 3, stroke: GOLD, strokeWidth: 2, fill: "#fff" }}
          activeDot={{ r: 5, stroke: INK, strokeWidth: 2, fill: GOLD }}
          name="Interactions" />
  </LineChart>
</ResponsiveContainer>
```

Notes:
- `dataKey="period"` matches `TrendPoint.period` (a string like `"2026-03"`).
- `type="monotone"` is the smooth curve style the dashboard uses everywhere.
- `tickFormatter` shortens the Y axis so 4210 renders as `4k`.

## Example 2 — By department (BarChart with per-bar colouring)

Also in Overview.tsx, inside the "By department" panel. The chart highlights
the selected department and dims the rest by giving each bar a `<Cell>`:

```tsx
<BarChart data={byDept} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
  <CartesianGrid strokeDasharray="2 4" vertical={false} />
  <XAxis dataKey="department" tickLine={false} axisLine={false} />
  <YAxis tickLine={false} axisLine={false} width={52}
         tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)} />
  <Tooltip cursor={{ fill: "rgba(10,10,10,0.04)" }} />
  <Bar dataKey="interactions" radius={[4, 4, 0, 0]} name="Interactions">
    {byDept.map((d) => (
      <Cell key={d.department}
            fill={!selectedDept || d.department === selectedDept.name ? INK : INK_DIM} />
    ))}
  </Bar>
</BarChart>
```

Per-bar `<Cell>` is the Recharts idiom for mixing colours inside a single
series. Reach for it whenever a bar should answer a question like "which one
is selected?" or "which is above the threshold?".

## The small-cell rule (BR-2)

Everything the dashboard shows that represents student counts passes through
`suppress()` in `backend/app/main.py`: anything < 5 becomes the string
`"<5"` before it reaches the browser. Recharts does not know that; your
chart code must be ready for a datapoint to be a string, not a number.

Pattern:

```tsx
tickFormatter={(v: number | string) => typeof v === "string" ? v : v.toLocaleString()}
```

Totals and quantities (weights, visits, attendees) are not small-cell suppressed,
so they stay numeric. **Only `students_served` can be the string `"<5"`.**

## Project-wide Recharts styling

`frontend/src/styles.css` overrides the Recharts defaults where they clash
with the house look. The overrides worth knowing:

- `.recharts-cartesian-grid-horizontal line` — lighter grey.
- `.recharts-default-tooltip` — card background, `0.5rem` padding, no
  bright border.
- `.recharts-tooltip-label` — tabular-figures so numbers line up.

If you add a chart that looks off, grep `recharts` in `styles.css` first —
there's probably an override already and you just need the right class.

## Adding a new chart

1. Add a server route under `/api/metrics/...` that returns the aggregate.
   Reuse `base_query()` so the new route honours the same filters.
2. Add the TypeScript type + fetch helper in `frontend/src/api.ts`.
3. In the page: fetch inside `useEffect`, store in state, render inside a
   `<ResponsiveContainer>` wrapping the right Recharts chart.
4. Use `GOLD` / `INK` / `INK_DIM` (or `PROGRAM_COLORS`) for the marks.
5. If the series includes student counts, handle the `"<5"` string.
6. Run `npm run build` — Recharts' types will catch most mistakes.
