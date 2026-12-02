// api.ts — every call to the back end lives here, so components never build
// URLs themselves.  If a route changes, this is the only file to edit.

import { friendlyError } from "./ui";

// These TypeScript types describe exactly what the FastAPI routes return
// (see backend/app/main.py).  If the API changes shape, TypeScript will
// complain here instead of the page silently breaking.
export type Department = { id: number; name: string; kind: string };

export type ProvenanceEntry = {
  department: string;
  latest_upload: string | null;
};

export type Summary = {
  interactions: number;
  total_quantity: number;
  students_served: number | string;
  provenance: {
    interactions: ProvenanceEntry[];
    total_quantity: ProvenanceEntry[];
    students_served: ProvenanceEntry[];
    food_distributed: ProvenanceEntry[];
    attendance: ProvenanceEntry[];
  };
};

export type TrendPoint = { period: string; quantity: number; interactions: number };

export type DepartmentTotals = {
  department: string;
  interactions: number;
  total_quantity: number;
  students_served: number | string;
};

// One row per program with its unit, so the UI can say "12,984 lbs" not "quantity".
export type ProgramTotals = {
  program: string;
  unit: string;                        // "lbs" | "items" | "visits" | "attendees" | "usd"
  department: string;
  interactions: number;
  total_quantity: number;
  students_served: number | string;
  estimated_value_usd: number | null;  // only for programs measured in lbs
};

// Filters the dashboard can send.  All optional.
export type Filters = { department_id?: number; start?: string; end?: string };

// "/api" is forwarded to the FastAPI server by vite.config.ts (dev) — in
// production the same prefix will be handled by the reverse proxy.
const BASE = "/api";

/** Turn {department_id: 1, start: "2026-08-01"} into "?department_id=1&start=2026-08-01". */
function qs(filters: Filters): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== "") params.set(k, String(v));   // skip empty filters
  });
  const s = params.toString();
  return s ? `?${s}` : "";
}

/** Small wrapper so every call gets the same error handling. */
async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path, { credentials: "same-origin" });
  if (res.status === 401) window.dispatchEvent(new Event("bnid:unauthorized"));
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  return res.json() as Promise<T>;
}

// Server-side preview response for the uploads mapping screen (SCRUM-33).
export type UploadPreview = {
  columns: string[];
  rows: Record<string, string>[];
  row_count: number;
  file_name: string;
};
export type UploadResult = { inserted: number; programs_created: string[]; errors: unknown[] };

// One row of the "Recent uploads" table (SCRUM-34).
export type UploadHistoryRow = {
  id: number;
  department: string;
  file_name: string;
  uploader: string;
  row_count: number;
  status: string;
  timestamp: string;
};

export const api = {
  departments: () => getJSON<Department[]>("/departments"),
  summary: (f: Filters) => getJSON<Summary>("/metrics/summary" + qs(f)),
  trend: (f: Filters) => getJSON<TrendPoint[]>("/metrics/trend" + qs(f)),
  byDepartment: (f: Filters) => getJSON<DepartmentTotals[]>("/metrics/by-department" + qs(f)),
  programs: (f: Filters) => getJSON<ProgramTotals[]>("/metrics/programs" + qs(f)),
  byOfficeProgram: (f: Filters) => getJSON<ProgramTotals[]>("/metrics/by-office-program" + qs(f)),
  previewUpload: (file: File) => csrfMultipart<UploadPreview>("/uploads/preview", { file }),
  upload: (file: File, department_id: number, mapping: Record<string, string>) =>
    csrfMultipart<UploadResult>("/uploads", {
      file,
      department_id: String(department_id),
      mapping: JSON.stringify(mapping),
    }),
  listUploads: () => getJSON<UploadHistoryRow[]>("/uploads"),
  deleteUpload: (id: number) => csrfJSON<{ deleted: boolean; rows_removed: number }>(`/uploads/${id}`, "DELETE"),
  createAggregate: (entry: AggregateEntry) =>
    csrfJSONBody<AggregateResult>("/interactions/aggregate", "POST", entry),
  createInteraction: (entry: InteractionEntry) =>
    csrfJSONBody<AggregateResult>("/interactions", "POST", entry),
  listStories: (status?: string, department_id?: number) => {
    const p = new URLSearchParams();
    if (status) p.set("status", status);
    if (department_id) p.set("department_id", String(department_id));
    const s = p.toString();
    return getJSON<StoryRow[]>("/stories" + (s ? `?${s}` : ""));
  },
  populationTags: () => getJSON<PopulationTag[]>("/metrics/populations/tags"),
  populations: (f: { tag?: string; start?: string; end?: string }) => {
    const p = new URLSearchParams();
    if (f.tag) p.set("tag", f.tag);
    if (f.start) p.set("start", f.start);
    if (f.end) p.set("end", f.end);
    const s = p.toString();
    return getJSON<PopulationsResponse>("/metrics/populations" + (s ? `?${s}` : ""));
  },
  createStory: (draft: StoryDraft) => csrfJSONBody<StoryRow>("/stories", "POST", draft),
  submitStory: (id: number) => csrfJSONBody<StoryRow>(`/stories/${id}/submit`, "POST"),
  approveStory: (id: number) => csrfJSONBody<StoryRow>(`/stories/${id}/approve`, "POST"),
  rejectStory: (id: number, note: string) => csrfJSONBody<StoryRow>(`/stories/${id}/reject`, "POST", { note }),
  listMappingProfiles: (department_id: number) => getJSON<MappingProfileRow[]>(`/mapping-profiles?department_id=${department_id}`),
  saveMappingProfile: (p: { department_id: number; name: string; mapping: Record<string, string> }) =>
    csrfJSONBody<MappingProfileRow>("/mapping-profiles", "POST", p),
  deleteMappingProfile: (id: number) => csrfJSONBody<{ deleted: boolean; id: number }>(`/mapping-profiles/${id}`, "DELETE"),
  syncSheet: (body: { department_id: number; sheet_id: string; gid: string; profile_id?: number; mapping?: Record<string, string> }) =>
    csrfJSONBody<UploadResult>("/sheets/sync", "POST", body),
  exportUrl: (f: Filters) => BASE + "/export" + qs(f),
  listAdminUsers: () => getJSON<AdminUser[]>("/admin/users"),
  createAdminUser: (body: { email: string; password: string; role: string; department_ids: number[] }) =>
    csrfJSONBody<AdminUser>("/admin/users", "POST", body),
  updateAdminUser: (id: number, body: { role?: string; department_ids?: number[]; is_active?: boolean }) =>
    csrfJSONBody<AdminUser>(`/admin/users/${id}`, "PATCH", body),
  resetUserPassword: (id: number) =>
    csrfJSONBody<{ email: string; temporary_password: string }>(`/admin/users/${id}/reset-password`, "POST"),
  auditLog: (f: AuditFilters) => getJSON<AuditPage>("/admin/audit-log" + qs(f as unknown as Filters)),
};

export type MappingProfileRow = {
  id: number;
  department_id: number;
  name: string;
  mapping: Record<string, string>;
  created_by: number;
  created_at: string;
};

// SCRUM-42/43 story types.
export type StoryDraft = { department_id: number; title: string; body: string; no_pii_confirmed: boolean };
export type StoryRow = {
  id: number;
  department_id: number;
  author_id: number;
  author_email: string | null;
  title: string;
  body: string;
  status: "draft" | "pending" | "approved" | "rejected";
  review_note: string | null;
  reviewed_by: number | null;
  reviewer_email: string | null;
  created_at: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
};

// SCRUM-32/256: one typed-in interaction. student_id (if any) is hashed on the server.
export type InteractionEntry = {
  department_id: number;
  program: string;
  unit: string;
  occurred_on: string;
  quantity: number;
  student_id?: string;
  population_tag?: string;
};

// SCRUM-244/256: one-off aggregate total for a service that isn't tracked per visit.
export type AggregateEntry = {
  department_id: number;
  program: string;
  unit: string;
  occurred_on: string;
  quantity: number;
  note?: string;
  population_tag?: string;
};

// SCRUM-240/256 population types.
export type PopulationTag = { tag: string; label: string };
export type PopulationDeptRow = { department: string; students: number | string; interactions: number };
export type PopulationsSummary = { tags: { tag: string; label: string; headcount: number | string; interactions: number }[] };
export type PopulationDetail = {
  tag: string;
  label: string;
  headcount: number | string;
  interactions: number;
  by_department: PopulationDeptRow[];
};
export type PopulationsResponse = PopulationsSummary | PopulationDetail;
export type AggregateResult = { inserted: number; program_created: boolean; program: string; unit: string };

// CSRF-protected JSON request used by state-changing endpoints without a body.
async function csrfJSON<T>(path: string, method: "DELETE" | "POST" | "PATCH"): Promise<T> {
  return csrfJSONBody<T>(path, method);
}

async function csrfJSONBody<T>(path: string, method: "DELETE" | "POST" | "PATCH", body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method,
      credentials: "same-origin",
      headers: body === undefined
        ? { "X-BNID-Request": "1" }
        : { "X-BNID-Request": "1", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the dashboard server. Check that the backend is running.");
  }
  if (response.status === 401) {
    window.dispatchEvent(new Event("bnid:unauthorized"));
    throw new Error("Your session has ended. Please sign in again.");
  }
  if (!response.ok) {
    let detail: unknown;
    try { detail = (await response.json()).detail; } catch { /* non-JSON body */ }
    if (typeof detail === "string") throw new Error(friendlyError(detail));
    if (Array.isArray(detail) && detail.length > 0 && typeof detail[0] === "object") {
      const first = detail[0] as { msg?: string; loc?: unknown[] };
      // Map any field name in loc or msg to a friendly label via friendlyError.
      const loc = Array.isArray(first.loc) ? first.loc.join(".") : "";
      throw new Error(friendlyError(`${first.msg ?? "Validation failed"}${loc ? ` (${loc})` : ""}`));
    }
    throw new Error(`Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

// CSRF-protected multipart upload for state-changing endpoints with files.
// Surfaces both plain string details and our {message, errors[]} payload.
async function csrfMultipart<T>(path: string, parts: Record<string, string | File>): Promise<T> {
  const form = new FormData();
  Object.entries(parts).forEach(([k, v]) => form.append(k, v));
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-BNID-Request": "1" },
      body: form,
    });
  } catch {
    throw new Error("Cannot reach the dashboard server. Check that the backend is running.");
  }
  if (response.status === 401) {
    window.dispatchEvent(new Event("bnid:unauthorized"));
    throw new Error("Your session has ended. Please sign in again.");
  }
  if (!response.ok) {
    let detail: unknown;
    try { detail = (await response.json()).detail; } catch { /* non-JSON body */ }
    if (typeof detail === "string") throw new Error(friendlyError(detail));
    // Our per-row errors come as {message, errors: [{row, field, error}]}.
    // PII blocks come as {message, pii: [{row, column, kind, sample}]}.
    if (detail && typeof detail === "object" && "message" in (detail as object)) {
      const d = detail as { message: string; errors?: { row: number; field: string; error: string }[]; pii?: { row: number; column: string; kind: string; sample: string }[] };
      if (d.pii && d.pii.length) {
        const cols = Array.from(new Set(d.pii.map((p) => p.column))).join(", ");
        const kinds = Array.from(new Set(d.pii.map((p) => p.kind))).join(", ");
        throw new Error(`${d.message} Columns: ${cols}. Looks like: ${kinds}.`);
      }
      const first = d.errors?.[0];
      throw new Error(first ? `${d.message} First: row ${first.row} ${first.field} — ${first.error}` : d.message);
    }
    if (Array.isArray(detail) && detail.length > 0 && typeof detail[0] === "object") {
      const first = detail[0] as { msg?: string; loc?: unknown[] };
      // Map any field name in loc or msg to a friendly label via friendlyError.
      const loc = Array.isArray(first.loc) ? first.loc.join(".") : "";
      throw new Error(friendlyError(`${first.msg ?? "Validation failed"}${loc ? ` (${loc})` : ""}`));
    }
    throw new Error(`Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}


export type AuthUser = {
  id: number;
  email: string;
  role: "admin" | "contributor" | "viewer";
  is_admin: boolean;
  department_ids: number[];
};

// SCRUM-29/243 admin API
export type AdminUser = {
  id: number;
  email: string;
  role: "admin" | "contributor" | "viewer";
  is_active: boolean;
  department_ids: number[];
};
export type AuditRow = {
  id: number;
  action: string;
  action_label: string;
  user_email: string | null;
  detail: string;
  created_at: string | null;
};
export type AuditPage = { page: number; page_size: number; total: number; rows: AuditRow[]; actions: string[] };
export type AuditFilters = { action?: string; user_id?: number; start?: string; end?: string; page?: number };

async function authRequest<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-BNID-Request": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the dashboard server. Check that the backend is running.");
  }
  if (!response.ok) {
    if (response.status === 429) throw new Error("Too many attempts. Please wait 15 minutes before trying again.");
    if (response.status === 401) {
      window.dispatchEvent(new Event("bnid:unauthorized"));
      throw new Error("Incorrect email or password.");
    }
    if (response.status === 409) throw new Error("An account with that email already exists.");
    if (response.status === 422) {
      // Pydantic validation (bad email, short password, …) or our custom 422 message.
      let detail: unknown;
      try { detail = (await response.json()).detail; } catch { /* fall through */ }
      if (typeof detail === "string") throw new Error(friendlyError(detail));
      throw new Error("Check the email format and use a password of 12-128 characters.");
    }
    throw new Error("Unable to sign in. Please try again or contact your dashboard administrator.");
  }
  return response.json() as Promise<T>;
}

export const auth = {
  login: (email: string, password: string) => authRequest<AuthUser>("/auth/login", { email, password }),
  me: () => authRequest<AuthUser>("/auth/me"),
  logout: () => authRequest<{ status: string }>("/auth/logout", {}),
  register: (email: string, password: string) => authRequest<AuthUser>("/auth/register", { email, password }),
};
