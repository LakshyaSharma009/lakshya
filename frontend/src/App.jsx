import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ClipboardList, Handshake, History, Home, Share2 } from "lucide-react";
import { useT } from "./i18n.jsx";
import { api, fmtLong, getPin, invalidate, prefetch, qs, setPin, useLocalState, useQuery } from "./lib.js";
import { Button, Dialog, ErrorState, Field, Logo, PageBoundary, Seg, SkeletonBlock, ToastProvider, errorText } from "./ui.jsx";

const HomePage = lazy(() => import("./pages/Home.jsx"));
const Requests = lazy(() => import("./pages/Requests.jsx"));
const NewRequest = lazy(() => import("./pages/NewRequest.jsx"));
const Record = lazy(() => import("./pages/Record.jsx"));
const Track = lazy(() => import("./pages/Track.jsx"));
const Report = lazy(() => import("./pages/Report.jsx"));

// ---------------------------------------------------------------- router (History API; the server serves index.html for every path)
const RouterCtx = createContext(null);
export const useRouter = () => useContext(RouterCtx);

function parseLocation() {
  return { path: window.location.pathname.replace(/\/+$/, "") || "/", params: new URLSearchParams(window.location.search) };
}

function RouterProvider({ children }) {
  const [loc, setLoc] = useState(parseLocation);
  useEffect(() => {
    const on = () => setLoc(parseLocation());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  const go = useCallback((to, { replace = false } = {}) => {
    if (to === window.location.pathname + window.location.search) return;
    window.history[replace ? "replaceState" : "pushState"]({}, "", to);
    setLoc(parseLocation());
    window.scrollTo({ top: 0 });
  }, []);
  return <RouterCtx.Provider value={{ ...loc, go }}>{children}</RouterCtx.Provider>;
}

export function Link({ to, children, onClick, ...rest }) {
  const { go } = useRouter();
  return (
    <a href={to} {...rest} onClick={(e) => {
      onClick?.(e);
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      go(to);
    }}>{children}</a>
  );
}

// ---------------------------------------------------------------- app-wide context: meta and the chosen crop
const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export function cropName(meta, key, lang) {
  const c = meta?.crops.find((x) => x.key === key);
  if (!c) return key;
  return lang === "kn" ? c.name_kn : c.name;
}

const AREAS = [
  { key: "home", path: "/", icon: Home, match: (p) => p === "/" },
  { key: "requests", path: "/requests", icon: Handshake, match: (p) => p.startsWith("/requests") },
  { key: "record", path: "/record", icon: ClipboardList, match: (p) => p.startsWith("/record") },
  { key: "track", path: "/track", icon: History, match: (p) => p.startsWith("/track") },
];

export const ROLES = [
  { key: "manager", path: "/" },
  { key: "board", path: "/requests" },
  { key: "field", path: "/record/visit" },
  { key: "clerk", path: "/record/delivery" },
];

export default function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <Root />
      </ToastProvider>
    </RouterProvider>
  );
}

function Root() {
  const { path } = useRouter();
  const { lang, t } = useT();
  useEffect(() => { document.documentElement.lang = lang === "kn" ? "kn" : "en"; }, [lang]);
  if (path === "/report") {
    return <PageBoundary t={t} resetKey={path}><Suspense fallback={<div className="center-screen"><SkeletonBlock lines={4} /></div>}><Report /></Suspense></PageBoundary>;
  }
  return <Gate />;
}

// ---------------------------------------------------------------- PIN screen, then role chooser, then the app
function Gate() {
  const [authed, setAuthed] = useState(() => !!getPin());
  const [role, setRole] = useLocalState("lakshya.role", null);
  useEffect(() => {
    const on = () => { setPin(""); setAuthed(false); };
    window.addEventListener("lakshya:pin", on);
    return () => window.removeEventListener("lakshya:pin", on);
  }, []);
  if (!authed) return <PinScreen onDone={() => { setAuthed(true); invalidate("/"); }} />;
  if (!role) return <RoleScreen onPick={setRole} />;
  return <Shell role={role} setRole={setRole} />;
}

function PinScreen({ onDone }) {
  const { t, lang, setLang } = useT();
  const [pin, setPinValue] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => { api("/auth/info").then(setInfo).catch(() => setInfo({ demo: false, offline: true })); }, []);
  const submit = async (e) => {
    e.preventDefault();
    if (!pin) { setError(t("pin.empty")); return; }
    setPending(true); setError(null);
    try {
      await api("/auth/check", { method: "POST", body: { pin } });
      setPin(pin);
      onDone();
    } catch (err) {
      setError(err.code === "pin" ? t("pin.wrong") : errorText(t, err));
    } finally { setPending(false); }
  };
  return (
    <div className="center-screen">
      <form className="pin-card form" onSubmit={submit} noValidate>
        <div className="row between">
          <div className="row"><span style={{ background: "var(--forest-800)", borderRadius: 8, display: "grid", padding: 4 }}><Logo size={30} /></span>
            <b style={{ fontFamily: "var(--display)", fontSize: 24 }}>Lakshya</b></div>
          <Seg label={t("shell.language")} value={lang} onChange={setLang}
            options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
        </div>
        <div>
          <h1 className="section-title" style={{ fontSize: 22 }}>{t("pin.title")}</h1>
          <p className="muted" style={{ marginTop: 4 }}>{t("pin.sub")}</p>
        </div>
        <Field label={t("pin.label")} error={error}>
          <input className="input pin-input" type="password" inputMode="numeric" autoComplete="current-password"
            value={pin} onChange={(e) => setPinValue(e.target.value.replace(/\s/g, ""))} data-autofocus autoFocus />
        </Field>
        {info?.pin_hint && <div className="note demo">{t("pin.demoHint", { pin: info.pin_hint })}</div>}
        {info?.offline && <div className="note risk" role="alert">{t("err.offline")}</div>}
        <Button type="submit" variant="primary block" pending={pending}>{t("pin.submit")}</Button>
      </form>
    </div>
  );
}

function RoleScreen({ onPick }) {
  const { t } = useT();
  const { go } = useRouter();
  return (
    <div className="center-screen">
      <div className="pin-card stack" style={{ width: "min(560px, 100%)" }}>
        <h1 className="section-title" style={{ fontSize: 22 }}>{t("role.title")}</h1>
        <p className="muted">{t("role.sub")}</p>
        <div className="roles">
          {ROLES.map((r) => (
            <button key={r.key} type="button" className="role-btn" onClick={() => { onPick(r.key); go(r.path, { replace: true }); }}>
              <b>{t(`role.${r.key}`)}</b><span>{t(`role.${r.key}.job`)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- shell
function Shell({ role, setRole }) {
  const { t, lang, setLang } = useT();
  const { path } = useRouter();
  const meta = useQuery("/meta");
  const [crop, setCropRaw] = useLocalState("lakshya.crop", "tomato");
  const [share, setShare] = useState(false);
  const setCrop = useCallback((c) => setCropRaw(c), [setCropRaw]);

  // prefetch the screens people open next from the home screen
  useEffect(() => {
    if (!meta.data) return;
    prefetch("/crops");
    prefetch(`/home${qs({ crop })}`);
    prefetch("/alerts");
    prefetch(`/contracts${qs({ crop })}`);
  }, [meta.data, crop]);

  const ctx = useMemo(() => ({ meta: meta.data, crop, setCrop, role, setRole }), [meta.data, crop, setCrop, role, setRole]);
  const synthetic = meta.data && (meta.data.demo || Object.values(meta.data.data_sources || {}).some((s) => s.status !== "real"));

  let page;
  if (path === "/") page = <HomePage />;
  else if (path === "/requests") page = <Requests />;
  else if (path === "/requests/new") page = <NewRequest />;
  else if (path.startsWith("/record")) page = <Record />;
  else if (path === "/track") page = <Track />;
  else page = <NotFound />;

  return (
    <AppCtx.Provider value={ctx}>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>{t("shell.skip")}</a>
      <div className="shell">
        <aside className="sidebar on-dark" aria-label={t("shell.nav")}>
          <Link to="/" className="brand">
            <Logo />
            <div><div className="brand-name">Lakshya</div><div className="brand-sub">{t("shell.tagline")}</div></div>
          </Link>
          <nav className="nav" aria-label={t("shell.nav")}>
            {AREAS.map(({ key, path: to, icon: Icon, match }) => (
              <Link key={key} to={to} aria-current={match(path) ? "page" : undefined}>
                <Icon size={20} aria-hidden="true" /><span>{t(`nav.${key}`)}</span>
              </Link>
            ))}
          </nav>
          <Button variant="on-dark share" onClick={() => setShare(true)}><Share2 size={18} aria-hidden="true" />{t("shell.share")}</Button>
          <div className="sidebar-foot">
            {meta.data && <><b>{meta.data.fpo}</b>{t("shell.season", { year: meta.data.year })}</>}
          </div>
        </aside>

        <main className="main" id="main" tabIndex={-1}>
          <div className="topbar">
            <Link to="/" className="mobile-brand">Lakshya</Link>
            {meta.data && <span className="who">{fmtLong(meta.data.today)}</span>}
            <span className="spacer" />
            <Button variant="ghost mobile-share" className="mobile-only" onClick={() => setShare(true)}
              aria-label={t("shell.share")}><Share2 size={18} aria-hidden="true" /></Button>
            <Seg label={t("shell.language")} value={lang} onChange={setLang}
              options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
          </div>
          {synthetic && (
            <div className="demo-banner" role="note">
              <b>{t("shell.demo")}</b><span>{t("shell.demoBody")}</span>
            </div>
          )}
          {meta.error && !meta.data ? (
            <ErrorState error={meta.error} onRetry={meta.reload} />
          ) : !meta.data ? (
            <div aria-busy="true"><SkeletonBlock lines={5} h={24} /></div>
          ) : (
            <PageBoundary t={t} resetKey={path}><Suspense fallback={<div aria-busy="true"><SkeletonBlock lines={5} h={24} /></div>}>{page}</Suspense></PageBoundary>
          )}
        </main>

        <nav className="tabbar" aria-label={t("shell.nav")}>
          {AREAS.map(({ key, path: to, icon: Icon, match }) => (
            <Link key={key} to={to} aria-current={match(path) ? "page" : undefined}>
              <Icon size={22} aria-hidden="true" /><span>{t(`nav.${key}`)}</span>
            </Link>
          ))}
        </nav>
      </div>
      <ShareDialog open={share} onClose={() => setShare(false)} />
    </AppCtx.Provider>
  );
}

function NotFound() {
  const { t } = useT();
  return (
    <div className="state">
      <div className="state-title">{t("shell.notFound")}</div>
      <Link to="/" className="btn">{t("nav.home")}</Link>
    </div>
  );
}

function ShareDialog({ open, onClose }) {
  const { t } = useT();
  const [status, setStatus] = useState(null);
  const url = `${window.location.origin}/report`;
  useEffect(() => { if (open) setStatus(null); }, [open]);
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(url);
      setStatus("ok");
    } catch { setStatus("fail"); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("share.title")}
      actions={<>
        <a className="btn" href="/report" target="_blank" rel="noopener">{t("share.open")}</a>
        <Button variant="primary" onClick={copy}>{t("share.copy")}</Button>
      </>}>
      <div className="stack">
        <p>{t("share.body")}</p>
        <Field label={t("share.link")}>
          <input className="input" readOnly value={url} onFocus={(e) => e.target.select()} />
        </Field>
        <div role="status" aria-live="polite">
          {status === "ok" && <div className="note good">{t("share.copied")}</div>}
          {status === "fail" && <div className="note risk">{t("share.copyFailed")}</div>}
        </div>
      </div>
    </Dialog>
  );
}
