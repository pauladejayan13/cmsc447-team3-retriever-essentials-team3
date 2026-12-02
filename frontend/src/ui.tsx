// ui.tsx — small shared pieces (KPI block, empty state, icons, toast, confirm
// dialog, status pill, timestamp + error helpers) used by every page.
// Pulled out of App.tsx so Overview, Uploads and Populations can all use them.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProvenanceEntry } from "./api";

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
  // SCRUM-254 provenance: show the per-department "latest upload" line as a
  // native hover tooltip AND as a click-to-open dialog so the sources meet
  // the keyboard + screen-reader bar. Replaces the window.alert from the
  // feature PR with our shared ConfirmDialog (single Close action).
  const hasProvenance = !suppressed && !loading && value !== undefined && !!provenance;
  const provenanceLines = hasProvenance && provenance
    ? (provenance.length === 0
        ? ["Sources unavailable or withheld for privacy."]
        : provenance.map((entry) =>
            `${entry.department} — Latest upload: ${
              entry.latest_upload ? entry.latest_upload.slice(0, 10) : "no recorded upload"
            }`
          ))
    : [];
  const provenanceTitle = provenanceLines.join("\n");
  const [provenanceOpen, setProvenanceOpen] = useState(false);
  return (
    <div className="kpi">
      <div className="kpi-label">{icon}{label}</div>
      <div
        className="kpi-value"
        title={hasProvenance ? provenanceTitle : undefined}
        // axe's label-content-name-mismatch requires the visible text to be
        // part of the accessible name. The visible text is the number itself,
        // so we let the children be the accessible name and announce the
        // action via aria-haspopup instead of overriding with aria-label.
        role={hasProvenance ? "button" : undefined}
        tabIndex={hasProvenance ? 0 : undefined}
        aria-haspopup={hasProvenance ? "dialog" : undefined}
        onClick={() => { if (hasProvenance) setProvenanceOpen(true); }}
        onKeyDown={(event) => {
          if (hasProvenance && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            setProvenanceOpen(true);
          }
        }}
        style={{ cursor: hasProvenance ? "pointer" : undefined }}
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
      <ConfirmDialog
        open={provenanceOpen}
        title={`Data sources — ${label}`}
        description="Where this number came from. Each line is a department and the last time it uploaded in the selected range."
        confirmLabel="Close"
        onConfirm={() => setProvenanceOpen(false)}
        onCancel={() => setProvenanceOpen(false)}
      >
        <ul className="provenance-list">
          {provenanceLines.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </ConfirmDialog>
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

/* -------------------------------------------------------------------------- */
/*  Toast — kind-aware, replaces the one-off "checkmark + any message" box    */
/* -------------------------------------------------------------------------- */

export type ToastKind = "success" | "error" | "info";
export type ToastState = { kind: ToastKind; message: string } | null;

export function Toast({ toast, onClose }: { toast: ToastState; onClose?: () => void }) {
  // Dismiss on Esc so a toast never traps the user visually.
  useEffect(() => {
    if (!toast) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape" && onClose) onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [toast, onClose]);
  if (!toast) return null;
  const Glyph = toast.kind === "error" ? Icon.Alert : toast.kind === "info" ? Icon.Info : Icon.Check;
  return (
    <div className={`toast toast-${toast.kind} reveal`} role={toast.kind === "error" ? "alert" : "status"}>
      <Glyph />
      <span>{toast.message}</span>
      {onClose && (
        <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss">
          <Icon.Close />
        </button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  ConfirmDialog — replaces window.confirm / window.prompt                    */
/* -------------------------------------------------------------------------- */

export function ConfirmDialog({
  open, title, description, confirmLabel = "Confirm", destructive, onConfirm, onCancel, children, confirmDisabled,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;    // optional body (e.g. required textarea)
  confirmDisabled?: boolean;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  // Esc cancels; focus the panel on open so keyboard users land inside the modal.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", handler);
    const t = window.setTimeout(() => panel.current?.focus(), 10);
    return () => { window.removeEventListener("keydown", handler); window.clearTimeout(t); };
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onCancel}>
      <div
        ref={panel}
        tabIndex={-1}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="dialog-title" className="dialog-title">{title}</h2>
        {description && <p className="dialog-desc">{description}</p>}
        {children}
        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className={destructive ? "btn-destructive" : "btn-primary"}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  StatusPill — consistent tokens for draft / pending / approved / rejected   */
/* -------------------------------------------------------------------------- */

const STATUS_CLASS: Record<string, string> = {
  draft: "status status-neutral",
  pending: "status status-pending",
  approved: "status status-approved",
  rejected: "status status-rejected",
  accepted: "status status-approved",
};

export function StatusPill({ value }: { value: string }) {
  const cls = STATUS_CLASS[value] ?? "status status-neutral";
  return <span className={cls}>{value}</span>;
}

/* -------------------------------------------------------------------------- */
/*  RoleBadge — the sidebar user block                                         */
/* -------------------------------------------------------------------------- */

export function RoleBadge({ isAdmin, role }: { isAdmin: boolean; role?: string }) {
  if (isAdmin || role === "admin") return <span className="role-badge role-admin">Admin</span>;
  if (role === "viewer") return <span className="role-badge role-contributor">Viewer</span>;
  return <span className="role-badge role-contributor">Contributor</span>;
}

/* -------------------------------------------------------------------------- */
/*  Tabs — simple accessible section switcher used on Uploads                  */
/* -------------------------------------------------------------------------- */

export function Tabs<T extends string>({
  items, value, onChange, ariaLabel,
}: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((it) => (
        <button
          key={it.id}
          role="tab"
          type="button"
          aria-selected={value === it.id}
          className="tab"
          onClick={() => onChange(it.id)}
          tabIndex={value === it.id ? 0 : -1}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Timestamp helper — backend returns naive UTC; render in viewer's zone     */
/* -------------------------------------------------------------------------- */

export function formatLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  // Treat a timestamp without a zone as UTC. "2026-11-30T15:00:00" ->
  // "2026-11-30T15:00:00Z" so the Date constructor doesn't interpret it as
  // local time. Already-zoned strings (ending in Z or ±HH:MM) are untouched.
  const normalized = /Z$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + "Z";
  const d = new Date(normalized);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

/* -------------------------------------------------------------------------- */
/*  Error message helper — map Pydantic field names to plain English           */
/* -------------------------------------------------------------------------- */

const FIELD_LABELS: Record<string, string> = {
  occurred_on: "Date",
  department_id: "Department",
  student_id: "Campus ID",
  password_hash: "Password",
  no_pii_confirmed: "PII confirmation",
  file_name: "File name",
  sheet_id: "Sheet ID",
  gid: "Sheet tab",
};

const ERROR_REPLACEMENTS: [RegExp, string][] = [
  [/^occurred_on cannot be in the future\.?$/i, "Date can't be in the future."],
  [/^Missing required column\(s\): ([^.]+)\.?$/i, "The file is missing: $1."],
  [/^Unknown department\.?$/i, "Pick a department from the list."],
  [/^Mapping profile not found for this department\.?$/i, "That saved mapping belongs to a different department."],
  [/^Rejection requires a note.*$/i, "Add a note explaining the reason so the author can revise."],
  [/^Cannot move a (\w+) story to (\w+)\.?$/i, "Can't move a $1 story to $2."],
  [/^This file duplicates an earlier upload.*$/i, "That same file has already been uploaded for this department and date range."],
];

export function friendlyError(raw: unknown): string {
  const msg = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw);
  for (const [re, replacement] of ERROR_REPLACEMENTS) {
    if (re.test(msg)) return msg.replace(re, replacement);
  }
  // Swap bare field names for plain English where they appear.
  let out = msg;
  for (const [field, label] of Object.entries(FIELD_LABELS)) {
    const re = new RegExp(`\\b${field}\\b`, "g");
    out = out.replace(re, label);
  }
  return out;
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
  Close: () => svg(<><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>, 12),
  Info: () => svg(<><circle cx="12" cy="12" r="9" /><path d="M12 8v0" /><path d="M11 12h1v5h1" /></>),
  File: () => svg(<><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>),
  EmptyBox: () => svg(<><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M3 11h18" /><path d="M9 4h6" /></>),
};
