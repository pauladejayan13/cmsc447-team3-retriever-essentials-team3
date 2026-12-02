// chartTheme.ts — one source of truth for every chart in the dashboard.
//
// Before this file, Overview used a rainbow palette (purple / blue / green / orange)
// that clashed with UMBC black-and-gold, and two of the series reused #FDB515.
// Now every chart imports COLORS + CATEGORICAL + the shared axis props so grids,
// ticks and tooltips look identical across the dashboard.

export const COLORS = {
  // Brand anchors.
  gold: "#FDB515",
  ink: "#0A0A0A",
  // Muted, desaturated supporting tones — each passes WCAG AA against the
  // warm-white canvas at normal weight. Ten entries so a comparison chart
  // with up to ~10 programs never repeats a colour (the pantry/engagement
  // portfolio had "Center check-in" reusing gold when we only had 7).
  slate:     "#4B6270",
  clay:      "#A47452",
  moss:      "#6B7F56",
  rose:      "#A87B7B",
  lavender:  "#7F7A8F",
  brass:     "#8C7030",
  teal:      "#3F6E6B",
  terracotta:"#B0553A",
  pine:      "#355E3B",
  plum:      "#6E3E5F",
  // Subtle structural colours used by axes and tooltip glass.
  grid: "#EAEAEA",
  axisInk: "#6B6B6B",
  dim: "#D4D4D4",
};

/**
 * Categorical palette for multi-series charts. Order is deliberate: the first
 * two series carry the most meaning (gold = primary / highlighted, ink = dim
 * baseline). Everything after that is a muted earth-tone that doesn't fight
 * the brand. 12 unique colours — enough for every program in the current
 * portfolio plus headroom.
 */
export const CATEGORICAL = [
  COLORS.gold,
  COLORS.ink,
  COLORS.slate,
  COLORS.clay,
  COLORS.moss,
  COLORS.rose,
  COLORS.lavender,
  COLORS.teal,
  COLORS.terracotta,
  COLORS.brass,
  COLORS.pine,
  COLORS.plum,
];

/**
 * Pick a chart tick step that produces "nice" rounded numbers (1 / 2 / 5 ×
 * powers of ten). Avoids Recharts' default duplicate labels like "3k, 3k, 4k".
 */
function niceStep(raw: number): number {
  if (raw <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  if (normalized < 1.5) return 1 * magnitude;
  if (normalized < 3)   return 2 * magnitude;
  if (normalized < 7)   return 5 * magnitude;
  return 10 * magnitude;
}

/** Evenly spaced, rounded tick values between 0 and the next nice step ≥ max. */
export function niceTicks(max: number, count = 5): number[] {
  if (!isFinite(max) || max <= 0) return [0];
  const step = niceStep(max / count);
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/**
 * Format a trend "YYYY-MM" period as a short month tick: "2025-09" -> "Sep '25".
 * Falls back to the raw string if the input isn't recognisable.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatMonthTick(period: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(period);
  if (!m) return period;
  const year = m[1].slice(2);
  const month = MONTHS[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))];
  return `${month} '${year}`;
}

/** Shortens large numbers for axis ticks: 4210 -> "4.2k", 12000 -> "12k". */
export function formatTick(value: number): string {
  if (!isFinite(value)) return "";
  if (Math.abs(value) >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${+(value / 1_000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return `${value}`;
}

/** Spread onto a Recharts <XAxis> for a horizontal label chart. */
export const xAxisProps = {
  tickLine: false,
  axisLine: false,
  tick: { fontSize: 11, fill: COLORS.axisInk },
  interval: 0,                  // show every category, don't let Recharts drop labels
  height: 56,
  angle: -18,                   // angle so long department names fit
  textAnchor: "end" as const,
  dy: 6,
};

/** Spread onto a Recharts <YAxis>. Pair with `ticks={niceTicks(maxValue)}`. */
export const yAxisProps = {
  tickLine: false,
  axisLine: false,
  width: 56,
  tick: { fontSize: 11, fill: COLORS.axisInk },
  tickFormatter: formatTick,
};

/** Spread onto a Recharts <CartesianGrid>. */
export const gridProps = {
  strokeDasharray: "2 4" as const,
  vertical: false,
  stroke: COLORS.grid,
};

/** Tooltip cursor styling — subtle ink wash for bars, thin line for trends. */
export const tooltipCursor = {
  bar:  { fill: "rgba(10, 10, 10, 0.04)" },
  line: { stroke: COLORS.ink, strokeOpacity: 0.15, strokeWidth: 1 },
};
