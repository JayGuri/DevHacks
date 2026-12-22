import { Bell, Moon, Sun, UserRound } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { api, useApi, type ApiError, type Notice, type User } from "./api";
import { ago } from "./format";
import { Account } from "./pages/Account";
import { Landing } from "./pages/Landing";
import Learn from "./pages/Learn";
import { Loading, Session, useSession, useTitle } from "./ui";

const Projects = lazy(() => import("./pages/Projects"));
const ProjectPage = lazy(() => import("./pages/ProjectPage"));
const RunPage = lazy(() => import("./pages/RunPage"));

const THEME_KEY = "arfl-theme";
const PUBLIC = ["/", "/learn"]; // readable before the server has answered

function ThemeButton() {
  const [theme, setTheme] = useState(() => (typeof document === "undefined" ? "light" : document.documentElement.dataset.theme));
  const next = theme === "dark" ? "light" : "dark";
  const change = () => {
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch { /* storage can be blocked; the choice lasts until reload */ }
  };
  return <button className="icon" onClick={change} aria-label={`Use ${next} theme`}>{theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}</button>;
}

function Menu({ label, icon, count = 0, onOpen, children }: { label: string; icon: ReactNode; count?: number; onOpen?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const place = useLocation();
  useEffect(() => setOpen(false), [place]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key !== "Escape" : ref.current?.contains(e.target as Node)) return;
      setOpen(false);
      if (e instanceof KeyboardEvent) ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className="icon" aria-expanded={open} aria-label={label} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>
        {icon}{count > 0 && <span className="badge">{count}</span>}
      </button>
      {open && <div className="panel">{children}</div>}
    </div>
  );
}

function Notices() {
  const { data, reload } = useApi<Notice[]>("/notifications");
  const place = useLocation();
  useEffect(() => {
    void reload();
    const timer = setInterval(() => document.visibilityState === "visible" && void reload(), 30_000);
    return () => clearInterval(timer);
  }, [place.pathname, reload]);
  const unread = data?.filter((n) => !n.read).length ?? 0;
  const seen = () => unread && api("POST", "/notifications/read").then(reload, () => {});
  return (
    <Menu label={`Notifications, ${unread} unread`} icon={<Bell size={20} />} count={unread} onOpen={seen}>
      {data?.length ? data.map((n) => {
        const body = <>{n.message}<time>{ago(n.created_at)}</time></>;
        return n.project_id ? <Link key={n.id} to={`/projects/${n.project_id}`}>{body}</Link> : <div key={n.id}>{body}</div>;
      }) : <p>Nothing yet. Join requests and approvals show up here.</p>}
    </Menu>
  );
}

function Header() {
  const { user, setUser, pending } = useSession();
  const { pathname } = useLocation();
  const go = useNavigate();
  const leave = async () => {
    await api("POST", "/auth/logout");
    setUser(null);
    void go("/");
  };
  return (
    <header className={pathname === "/" ? "top over" : "top"}>
      <div>
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width="30" height="30" style={{ borderRadius: 7, outline: "1px solid #ffffff55" }} />ARFL</Link>
        <nav aria-label="Main">
          <NavLink to="/projects">Projects</NavLink>
          <NavLink to="/learn">How it works</NavLink>
        </nav>
        <div className="right">
          <ThemeButton />
          {user ? (
            <>
              <Notices />
              <Menu label={`Account: ${user.name}`} icon={<UserRound size={20} />}>
                <div><strong>{user.name}</strong><br /><span className="soft">{user.guest ? "Guest. Projects are deleted after 7 days." : user.email}</span></div>
                {user.guest && <Link to="/signup">Create an account to keep your work</Link>}
                <button onClick={leave}>{user.guest ? "Leave guest session" : "Sign out"}</button>
              </Menu>
            </>
          ) : !pending && <Link className="button" to="/signin">Sign in</Link>}
        </div>
      </div>
    </header>
  );
}

function NotFound() {
  useTitle("Page not found");
  return <div className="empty"><h1>There is no page here</h1><p>The link may be old or mistyped.</p><Link className="button" to="/projects">Go to projects</Link></div>;
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="empty"><h1>This page stopped working</h1><p>Your work is saved on the server. Reload to carry on.</p><button className="button" onClick={() => location.reload()}>Reload</button></div>;
  }
}

function Pages({ failed, retry }: { failed?: ApiError; retry: () => void }) {
  const { pathname } = useLocation();
  const { pending } = useSession();
  useEffect(() => void scrollTo(0, 0), [pathname]);
  if (!PUBLIC.includes(pathname) && (pending || failed)) {
    return <main id="main">{failed ? <div className="empty"><h1>ARFL is not answering</h1><p>{failed.message}</p><button className="button" onClick={retry}>Try again</button></div> : <Loading what="ARFL" />}</main>;
  }
  return (
    <main id="main" className={pathname === "/" ? "bleed" : undefined}>
      <Boundary key={pathname}>
        <Suspense fallback={<Loading what="page" />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/signin" element={<Account key="in" mode="signin" />} />
            <Route path="/signup" element={<Account key="up" mode="signup" />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectPage />} />
            <Route path="/runs/:id" element={<RunPage />} />
            <Route path="/learn" element={<Learn />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </Boundary>
    </main>
  );
}

/** Everything inside the router, which differs between the browser and the build. */
export function Site() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [failed, setFailed] = useState<ApiError>();
  const load = () => {
    setFailed(undefined);
    // Starting a run from the front page may sign someone in first; keep that answer.
    void api<User | null>("GET", "/auth/me").then((u) => setUser((now) => now ?? u), setFailed);
  };
  useEffect(load, []);
  return (
    <Session.Provider value={{ user: user ?? null, setUser, pending: user === undefined && !failed }}>
      <a className="skip" href="#main">Skip to content</a>
      <Header />
      <Pages failed={user === undefined ? failed : undefined} retry={load} />
      <footer className="site"><div><span>Asynchronous robust federated learning</span><span>Data: 120 people's handwriting and 40 Shakespeare characters. <a href="https://github.com/JayGuri/DevHacks">Source code on GitHub</a></span></div></footer>
    </Session.Provider>
  );
}

export const App = () => <BrowserRouter><Site /></BrowserRouter>;
