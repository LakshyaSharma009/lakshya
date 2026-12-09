import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useT } from "./i18n.jsx";
import { api, getPin, invalidate, prefetch, qs, setPin, useLocalState, useQuery } from "./lib.js";
import { Button, Dialog, ErrorState, Field, PageBoundary, Seg, SkeletonBlock, ToastProvider, errorText } from "./ui.jsx";
import { AddCropSheet, CropsSheet, Header, RecordSheet } from "./shell.jsx";

const HomePage = lazy(() => import("./pages/Home.jsx"));
const Requests = lazy(() => import("./pages/Requests.jsx"));
const NewRequest = lazy(() => import("./pages/NewRequest.jsx"));
const Propose = lazy(() => import("./pages/Propose.jsx"));
const Record = lazy(() => import("./pages/Record.jsx"));
const Track = lazy(() => import("./pages/Track.jsx"));
const Report = lazy(() => import("./pages/Report.jsx"));
const Settings = lazy(() => import("./pages/record/Settings.jsx"));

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

// ---------------------------------------------------------------- PIN screen, then the app
function Gate() {
  const [authed, setAuthed] = useState(() => !!getPin());
  useEffect(() => {
    try { localStorage.removeItem("lakshya.role"); } catch { /* the role chooser is gone; drop its old value */ }
    const on = () => { setPin(""); setAuthed(false); };
    window.addEventListener("lakshya:pin", on);
    return () => window.removeEventListener("lakshya:pin", on);
  }, []);
  if (!authed) return <PinScreen onDone={() => { setAuthed(true); invalidate("/"); }} />;
  return <Shell />;
}

function PinScreen({ onDone }) {
  const { t, lang, setLang } = useT();
  const [pin, setPinValue] = useState("");
  const [error, setError] = useState(null);
  const [shake, setShake] = useState(0);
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
      if (err.code === "pin") { setError(t("pin.wrong")); setPinValue(""); setShake((x) => x + 1); }
      else setError(errorText(t, err));
    } finally { setPending(false); }
  };
  return (
    <div className="center-screen">
      <form className="pin-card form" onSubmit={submit} noValidate>
        <div className="row between wrap">
          <span className="hdr-word" style={{ fontSize: 28 }}>Lakshya</span>
          <Seg label={t("shell.language")} value={lang} onChange={setLang}
            options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
        </div>
        <div>
          <h1 className="pin-title">{t("pin.title")}</h1>
          <p className="muted" style={{ marginTop: 6 }}>{info?.fpo ? t("pin.subFpo", { fpo: info.fpo }) : t("pin.sub")}</p>
        </div>
        <Field label={t("pin.label")} error={error}>
          <input key={shake} className={`input pin-input ${shake ? "shake" : ""}`} type="password" inputMode="numeric" autoComplete="current-password"
            maxLength={8} value={pin} onChange={(e) => { setPinValue(e.target.value.replace(/\D/g, "")); setError(null); }} data-autofocus autoFocus />
        </Field>
        {info?.pin_hint && <div className="note demo">{t("pin.demoHint", { pin: info.pin_hint })}</div>}
        {info?.offline && <div className="note risk" role="alert">{t("err.offline")}</div>}
        <Button type="submit" variant="primary block" pending={pending}>{t("pin.submit")}</Button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- shell
function Shell() {
  const { t } = useT();
  const { path, go } = useRouter();
  const meta = useQuery("/meta");
  const [cropRaw, setCropRaw] = useLocalState("lakshya.crop", null);
  const [share, setShare] = useState(false);
  const [sheet, setSheet] = useState(null); // "record" | "crops" | { add: "name", ids }
  const setCrop = useCallback((c) => setCropRaw(c), [setCropRaw]);
  // the chosen crop, or the FPO's first crop: no crop name is built into the app
  const keys = meta.data?.crops.map((c) => c.key) || [];
  const crop = keys.includes(cropRaw) ? cropRaw : keys[0] || cropRaw;

  // old paths
  useEffect(() => {
    if (path === "/record" || path === "/more") go("/", { replace: true });
    else if (path === "/record/settings") go("/settings", { replace: true });
  }, [path, go]);

  // prefetch the screens people open next from the home screen
  useEffect(() => {
    if (!meta.data || !crop) return;
    prefetch("/crops");
    prefetch(`/home${qs({ crop })}`);
    prefetch("/alerts");
    prefetch(`/contracts${qs({ crop })}`);
  }, [meta.data, crop]);

  const openAdd = useCallback((name = "", ids = null) => setSheet({ add: name, ids }), []);
  const openCrops = useCallback(() => setSheet("crops"), []);
  const ctx = useMemo(() => ({ meta: meta.data, crop, setCrop, openCrops, openAdd }), [meta.data, crop, setCrop, openCrops, openAdd]);

  let page;
  if (path === "/") page = <HomePage />;
  else if (path === "/propose") page = <Propose />;
  else if (path === "/requests") page = <Requests />;
  else if (path === "/requests/new") page = <NewRequest />;
  else if (path.startsWith("/record/")) page = <Record />;
  else if (path === "/track") page = <Track />;
  else if (path === "/settings") page = <Settings />;
  else page = <NotFound />;

  return (
    <AppCtx.Provider value={ctx}>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>{t("shell.skip")}</a>
      {meta.data ? <Header onRecord={() => setSheet("record")} onCrops={openCrops} onShare={() => setShare(true)} />
        : <header className="hdr"><div className="hdr-in"><span className="hdr-word">Lakshya</span></div></header>}
      <main className="main" id="main" tabIndex={-1}>
        {meta.error && !meta.data ? (
          <ErrorState error={meta.error} onRetry={meta.reload} />
        ) : !meta.data ? (
          <div aria-busy="true"><SkeletonBlock lines={5} h={24} /></div>
        ) : (
          <PageBoundary t={t} resetKey={path}><Suspense fallback={<div aria-busy="true"><SkeletonBlock lines={5} h={24} /></div>}>{page}</Suspense></PageBoundary>
        )}
      </main>
      {meta.data && (
        <>
          <RecordSheet open={sheet === "record"} onClose={() => setSheet(null)} />
          <CropsSheet open={sheet === "crops"} onClose={() => setSheet(null)} onAdd={(q) => openAdd(q)} />
          <AddCropSheet open={!!sheet?.add || sheet?.add === ""} start={sheet?.add || ""} requestIds={sheet?.ids}
            onClose={() => setSheet(null)} />
        </>
      )}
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
