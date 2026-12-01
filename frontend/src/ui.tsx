// ui.tsx — small shared pieces (KPI block, empty state, icons) used by every page.
// Pulled out of App.tsx so Overview, Uploads and Populations can all use them.
import type { ProvenanceEntry } from "./api";
import type { ReactNode } from "react";

/** One KPI block.  Shows a shimmer while loading and "—" when there is no value. */
export function Kpi({
  icon, label, value, hint, loading, suppressBadge, prefix, suffix, provenance,
}: {
  icon?: ReactNode;
  label: string;
  value: number | string | undefined;
  hint?: string;
  loading?: boolean;
  suppressBadge?: boolean;   // show the "<5 suppressed" tag when the API returns "<5"
  prefix?: string;           // e.g. "$"
  suffix?: string;           // e.g. " lbs"
  provenance?: ProvenanceEntry[];
}) {
  const suppressed = typeof value === "string" && value.startsWith("<");
  const provenanceText =
  suppressed || loading || value === undefined || !provenance
    ? undefined
    : provenance.length === 0
      ? "Data sources unavailable or withheld for privacy"
      : provenance.map((entry) =>
          `${entry.department} — Latest upload: ${
            entry.latest_upload
              ? entry.latest_upload.slice(0, 10)
              : "No recorded upload"
          }`
        ).join("\n");
  return (
    <div className="kpi">
      <div className="kpi-label">{icon}{label}</div>
      <div
  className="kpi-value"
  title={provenanceText}
  tabIndex={provenanceText ? 0 : undefined}
  aria-label={provenanceText ? `${label}: ${value}. ${provenanceText}` : undefined}
  onClick={() => {
    if (provenanceText) {
      window.alert(provenanceText);
    }
  }}
  onKeyDown={(event) => {
    if (provenanceText && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      window.alert(provenanceText);
    }
  }}
  style={{ cursor: provenanceText ? "pointer" : undefined }}
>
        {loading ? (
          <span className="skeleton num" aria-hidden />
        ) : value === undefined ? (
          "—"
        ) : typeof value === "number" ? (
          <>{prefix}{value.toLocaleString(undefined, { maximumFractionDigits: 0 })}<span className="kpi-unit">{suffix}</span></>
        ) : (
          value
        )}
      </div>
      {hint && <p className="kpi-hint">{hint}</p>}
      {suppressBadge && suppressed && (
        <span className="kpi-suppressed" title="Counts under 5 are suppressed (BR-2)">
          Suppressed &lt; 5
        </span>
      )}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty-state" role="status">
      <span className="glyph" aria-hidden><Icon.EmptyBox /></span>
      <p>{title}</p>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** Page header used by all three pages so they line up identically. */
export function PageHeader({ eyebrow, title, subtitle, right }: {
  eyebrow: string; title: string; subtitle: string; right?: ReactNode;
}) {
  return (
    <header className="topbar reveal" style={{ ["--i" as string]: 0 }}>
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        <p className="subtitle">{subtitle}</p>
      </div>
      {right && <div className="topbar-meta">{right}</div>}
    </header>
  );
}

/* -------- inline SVG icons (no icon library dependency) --------
   Strokes are 1.5px so every glyph reads the same weight. */
const svg = (children: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
export const Icon = {
  Grid: () => svg(<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>),
  Upload: () => svg(<><path d="M12 16V4" /><path d="M6 10l6-6 6 6" /><path d="M4 20h16" /></>),
  Users: () => svg(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c1-3.5 3.8-5.5 6.5-5.5s5.5 2 6.5 5.5" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14.5c2.5 0 4.6 1.6 5.5 4.5" /></>),
  Lock: () => svg(<><rect x="4" y="10" width="16" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>),
  Pulse: () => svg(<path d="M3 12h4l2-6 4 12 2-6h6" />, 12),
  Box: () => svg(<><path d="M3 7l9-4 9 4-9 4-9-4z" /><path d="M3 7v10l9 4 9-4V7" /><path d="M12 11v10" /></>, 12),
  User: () => svg(<><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6" /></>, 12),
  Dollar: () => svg(<><path d="M12 2v20" /><path d="M17 6.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 3 5 3 5 1.1 5 3-2.2 3-5 3-5-1.1-5-3" /></>, 12),
  Alert: () => svg(<><path d="M12 3l10 18H2L12 3z" /><path d="M12 10v5" /><circle cx="12" cy="18" r="0.8" fill="currentColor" /></>),
  Check: () => svg(<path d="M5 12l4 4L19 7" />),
  File: () => svg(<><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>),
  EmptyBox: () => svg(<><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M3 11h18" /><path d="M9 4h6" /></>),
};
