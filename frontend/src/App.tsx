// App.tsx — the shell: sidebar on the left, one page on the right.
//
// The three pages live in src/pages/ (Overview, Uploads, Populations) and the
// shared bits (KPI block, icons, page header) in src/ui.tsx.  This file only
// decides WHICH page is showing and loads the department list once so every
// page can share it.
//
// Login (SCRUM-28) is still disabled in the nav on purpose — it is out of scope
// for the stakeholder mockup.
//
// Design notes (unchanged from the redesign):
//   • Fixed 248px sidebar + fluid content, collapsing to a top bar under 780px.
//   • KPI values are NOT boxed cards — border-top + dividers do the grouping.
//   • Loading uses skeleton placeholders; empty ranges show an inline empty state.
//   • Motion is CSS-only (staggered fade-up via --i) so we add no dependencies.

import { useEffect, useState } from "react";
import { api, Department } from "./api";
import { Icon } from "./ui";
import Overview from "./pages/Overview";
import Uploads from "./pages/Uploads";
import Populations from "./pages/Populations";

// The pages a user can open.  A string union keeps typos out: "uploadz" won't compile.
type Page = "overview" | "uploads" | "populations";

export default function App() {
  const [page, setPage] = useState<Page>("overview");                 // which page is showing
  const [departments, setDepartments] = useState<Department[]>([]);   // shared by Overview + Uploads
  const [error, setError] = useState<string | null>(null);

  // Load the department list once, when the app first opens.
  useEffect(() => {
    api.departments().then(setDepartments).catch((e) => setError(String(e)));
  }, []);

  return (
    <div className="app">
      <Sidebar page={page} onNavigate={setPage} />

      {/* key={page} forces a fresh mount on navigation so the .reveal animations replay. */}
      <main className="content" key={page}>
        {error && (
          <div className="error-banner" role="alert">
            <Icon.Alert /> Could not reach the API — {error}
          </div>
        )}
        {page === "overview" && <Overview departments={departments} />}
        {page === "uploads" && <Uploads departments={departments} />}
        {page === "populations" && <Populations />}
      </main>
    </div>
  );
}

/* ============================================================
   Sidebar — same markup as before, but the items are now buttons
   that switch pages instead of dead links.
   ============================================================ */

function Sidebar({ page, onNavigate }: { page: Page; onNavigate: (p: Page) => void }) {
  // One nav entry per page: label, icon, and which Page it opens.
  const items: { id: Page; label: string; icon: () => JSX.Element }[] = [
    { id: "overview", label: "Overview", icon: Icon.Grid },
    { id: "uploads", label: "Uploads", icon: Icon.Upload },
    { id: "populations", label: "Populations", icon: Icon.Users },
  ];

  return (
    <aside className="sidebar" aria-label="Primary">
      <div className="brand">
        <div className="brand-mark" aria-hidden>BN</div>
        <div className="brand-text">
          <span className="org">UMBC · Dean of Students</span>
          <span className="app-name">Basic Needs Impact</span>
        </div>
      </div>

      <div>
        <p className="side-section-label">Workspace</p>
        <nav className="nav" aria-label="Sections">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              className={"nav-item" + (page === it.id ? " is-active" : "")}
              onClick={() => onNavigate(it.id)}
              aria-current={page === it.id ? "page" : undefined}
            >
              <it.icon /> {it.label}
            </button>
          ))}
          <span className="nav-item is-disabled" title="Coming in SCRUM-28">
            <Icon.Lock /> Login
            <span className="tag">SCRUM-28</span>
          </span>
        </nav>
      </div>

      <div className="sidebar-footer">
        <span className="live"><span className="dot" /> Mockup v0.2</span>
        <span>Data is fake · Student IDs hashed</span>
      </div>
    </aside>
  );
}
