import { useEffect, useState } from "react";
import { api, auth, AuthUser, Department } from "./api";
import { Icon } from "./ui";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Uploads from "./pages/Uploads";
import Populations from "./pages/Populations";
import Accounts from "./pages/Accounts";

// The pages a user can open.  A string union keeps typos out: "uploadz" won't compile.
type Page = "overview" | "uploads" | "populations" | "accounts";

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
  const [page, setPage] = useState<Page>("overview");                 // which page is showing
  const [departments, setDepartments] = useState<Department[]>([]);   // shared by Overview + Uploads
  const [error, setError] = useState<string | null>(null);

  // Load the department list once, when the app first opens.
  useEffect(() => {
    api.departments().then(setDepartments).catch((e) => setError(String(e)));
  }, []);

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
        {page === "uploads" && <Uploads departments={departments} user={user} />}
        {page === "populations" && <Populations />}
        {page === "accounts" && <Accounts />}
      </main>
    </div>
  );
}

/* ============================================================
   Sidebar — same markup as before, but the items are now buttons
   that switch pages instead of dead links.
   ============================================================ */

function Sidebar({ page, onNavigate, user, logout, loggingOut }: { page: Page; onNavigate: (p: Page) => void; user: AuthUser; logout: () => void; loggingOut: boolean }) {
  // One nav entry per page: label, icon, and which Page it opens.
  const items: { id: Page; label: string; icon: () => JSX.Element }[] = [
    { id: "overview", label: "Overview", icon: Icon.Grid },
    { id: "uploads", label: "Uploads", icon: Icon.Upload },
    { id: "populations", label: "Populations", icon: Icon.Users },
    { id: "accounts", label: "Accounts", icon: Icon.User },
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
          <button type="button" className="nav-item" onClick={logout} disabled={loggingOut}>
            <Icon.Lock /> {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </nav>
      </div>

      <div className="sidebar-footer">
        <span className="signed-in-email" title={user.email}>{user.email}</span>
        <span>Data is fake · Student IDs hashed</span>
      </div>
    </aside>
  );
}
