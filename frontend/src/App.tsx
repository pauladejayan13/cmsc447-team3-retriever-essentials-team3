import { useEffect, useState } from "react";
import { api, auth, AuthUser, Department } from "./api";
import { Icon, RoleBadge } from "./ui";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Uploads from "./pages/Uploads";
import Populations from "./pages/Populations";
import Accounts from "./pages/Accounts";
import DepartmentPage from "./pages/Department";
import RecordEntry from "./pages/RecordEntry";
import Stories from "./pages/Stories";
import AuditLogPage from "./pages/AuditLog";

// The pages a user can open.  A string union keeps typos out: "uploadz" won't compile.
type Page = "overview" | "department" | "record" | "uploads" | "stories" | "populations" | "accounts" | "audit";

// Grouped nav — Insights are read-only views, Data is write paths, Content is
// story moderation, Admin is user management. Matches how Michael thinks
// about the dashboard in conversation, not in the order a page was built.
type NavItem = { id: Page; label: string; icon: () => JSX.Element };
type NavGroup = { id: string; label: string; adminOnly?: boolean; writersOnly?: boolean; items: NavItem[] };
const NAV_GROUPS: NavGroup[] = [
  { id: "insights", label: "Insights", items: [
    { id: "overview",    label: "Overview",    icon: Icon.Grid },
    { id: "department",  label: "My department", icon: Icon.Users },
    { id: "populations", label: "Populations", icon: Icon.Users },
  ]},
  { id: "data", label: "Data", writersOnly: true, items: [
    { id: "record",  label: "Record a visit", icon: Icon.Pulse },
    { id: "uploads", label: "Uploads",        icon: Icon.Upload },
  ]},
  { id: "content", label: "Content", items: [
    { id: "stories", label: "Stories", icon: Icon.File },
  ]},
  { id: "admin", label: "Admin", adminOnly: true, items: [
    { id: "accounts", label: "Accounts", icon: Icon.User },
    { id: "audit",    label: "Audit log", icon: Icon.File },
  ]},
];

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    let active = true;
    auth.me().then(u => { if (active) setUser(u); })
      .catch(() => { /* No session: show the login form. */ })
      .finally(() => { if (active) setChecking(false); });
    const expired = () => { setUser(null); setNotice("Your session has ended. Please sign in again."); };
    window.addEventListener("bnid:unauthorized", expired);
    return () => { active = false; window.removeEventListener("bnid:unauthorized", expired); };
  }, []);
  // The server enforces expiry on every protected request. Also hide idle UI.
  useEffect(() => {
    if (!user) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setUser(null);
        setNotice("You were signed out after 30 minutes of inactivity.");
        void auth.logout().catch(() => {});
      }, 30 * 60 * 1000);
    };
    reset();
    const events = ["pointerdown", "keydown", "scroll"];
    events.forEach(e => window.addEventListener(e, reset));
    return () => { clearTimeout(timer); events.forEach(e => window.removeEventListener(e, reset)); };
  }, [user]);
  async function logout() {
    setLoggingOut(true); setLogoutError("");
    try { await auth.logout(); setUser(null); setNotice("You have been logged out."); }
    catch { setLogoutError("Could not log out. Check your connection and try again."); }
    finally { setLoggingOut(false); }
  }
  if (checking) return <main className="auth-loading" role="status">Opening your dashboard…</main>;
  if (!user) return <Login notice={notice} onLogin={u => { setUser(u); setNotice(""); }} />;
  return <><Dashboard user={user} logout={logout} loggingOut={loggingOut} />{logoutError && <div className="logout-error" role="alert">{logoutError}</div>}</>;
}

function Dashboard({ user, logout, loggingOut }: { user: AuthUser; logout: () => void; loggingOut: boolean }) {
  // SCRUM-36: contributors land on their own department dashboard; admins get
  // Overview. Viewer-only accounts also start on Overview.
  const [page, setPage] = useState<Page>(
    user.role === "contributor" && user.department_ids.length > 0 ? "department" : "overview",
  );
  const [departments, setDepartments] = useState<Department[]>([]);   // shared by Overview + Uploads
  const [error, setError] = useState<string | null>(null);

  // Load the department list once, when the app first opens.
  useEffect(() => {
    api.departments().then(setDepartments).catch((e) => setError(String(e)));
  }, []);

  // Scroll to top on page change so the sidebar stays reachable at mobile
  // widths (at <=400 px the sidebar lives at the top of the document).
  useEffect(() => { window.scrollTo(0, 0); }, [page]);

  return (
    <div className="app">
      <Sidebar page={page} onNavigate={setPage} user={user} logout={logout} loggingOut={loggingOut} />

      {/* key={page} forces a fresh mount on navigation so the .reveal animations replay. */}
      <main className="content" key={page}>
        {error && (
          <div className="error-banner" role="alert">
            <Icon.Alert /> Could not reach the API — {error}
          </div>
        )}
        {page === "overview" && <Overview departments={departments} />}
        {page === "department" && <DepartmentPage departments={departments} user={user} initialDepartmentId={user.department_ids[0]} />}
        {page === "record" && <RecordEntry departments={departments} user={user} />}
        {page === "uploads" && <Uploads departments={departments} user={user} />}
        {page === "stories" && <Stories departments={departments} user={user} />}
        {page === "populations" && <Populations />}
        {page === "accounts" && user.is_admin && <Accounts departments={departments} />}
        {page === "audit" && user.is_admin && <AuditLogPage />}
      </main>
    </div>
  );
}

/* ============================================================
   Sidebar — grouped nav (Insights / Data / Content / Admin), quiet
   active state, user block with email + role badge + log-out.
   ============================================================ */

function Sidebar({ page, onNavigate, user, logout, loggingOut }: { page: Page; onNavigate: (p: Page) => void; user: AuthUser; logout: () => void; loggingOut: boolean }) {
  const initial = (user.email || "?").trim().charAt(0).toUpperCase();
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
        {NAV_GROUPS.filter((g) => (!g.adminOnly || user.is_admin) && (!g.writersOnly || user.role !== "viewer")).map((group) => (
          <div key={group.id} className="side-group">
            <p className="side-group-label">{group.label}</p>
            <nav className="nav" aria-label={group.label}>
              {group.items.map((it) => (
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
            </nav>
          </div>
        ))}
      </div>

      <div className="sidebar-user">
        <div className="sidebar-user-head">
          <div className="sidebar-user-avatar" aria-hidden>{initial}</div>
          <div className="sidebar-user-text">
            <span className="sidebar-user-email" title={user.email}>{user.email}</span>
            <RoleBadge isAdmin={user.is_admin} role={user.role} />
          </div>
        </div>
        <button type="button" className="sidebar-logout" onClick={logout} disabled={loggingOut}>
          <Icon.Lock /> {loggingOut ? "Logging out…" : "Log out"}
        </button>
      </div>
    </aside>
  );
}
