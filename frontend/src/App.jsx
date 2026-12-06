import { useEffect, useState } from "react";
import {
  BadgeCheck, CalendarDays, FileSignature, Gavel, History, LayoutDashboard, MessageCircle, ShieldCheck,
} from "lucide-react";
import { useT } from "./i18n.jsx";
import { CROP_EMOJI, fmtDate, useApi } from "./lib.js";
import { ErrorBox, Loader, Logo, Seg } from "./ui.jsx";
import Overview from "./pages/Overview.jsx";
import Advisor from "./pages/Advisor.jsx";
import Contracts from "./pages/Contracts.jsx";
import Replay from "./pages/Replay.jsx";
import Honesty from "./pages/Honesty.jsx";
import Trust from "./pages/Trust.jsx";
import Field from "./pages/Field.jsx";

const ROUTES = [
  { group: "decide", items: [
    { key: "overview", icon: LayoutDashboard, el: Overview },
    { key: "advisor", icon: Gavel, el: Advisor },
    { key: "contracts", icon: FileSignature, el: Contracts },
  ] },
  { group: "learn", items: [
    { key: "replay", icon: History, el: Replay },
    { key: "honesty", icon: ShieldCheck, el: Honesty },
  ] },
  { group: "share", items: [{ key: "trust", icon: BadgeCheck, el: Trust }] },
  { group: "operate", items: [{ key: "field", icon: MessageCircle, el: Field }] },
];
const ALL = ROUTES.flatMap((g) => g.items);

function useHashRoute() {
  const parse = () => {
    const [path, query] = window.location.hash.replace(/^#\/?/, "").split("?");
    return { page: ALL.some((r) => r.key === path) ? path : "overview", params: new URLSearchParams(query || "") };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = (page, params) => { window.location.hash = `/${page}${params ? "?" + new URLSearchParams(params) : ""}`; };
  return [route, go];
}

export default function App() {
  const { t, lang, setLang } = useT();
  const [route, go] = useHashRoute();
  const meta = useApi("/meta");
  const alerts = useApi("/alerts");
  const [crop, setCrop] = useState(() => localStorage.getItem("lakshya.crop") || "tomato");
  useEffect(() => localStorage.setItem("lakshya.crop", crop), [crop]);

  const Page = ALL.find((r) => r.key === route.page).el;
  const highAlerts = (alerts.data || []).filter((a) => a.severity === "high").length;
  const m = meta.data;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">Lakshya</div>
            <div className="brand-sub">Promise only what you can deliver</div>
          </div>
        </div>
        <nav className="nav">
          {ROUTES.map((g) => (
            <div key={g.group}>
              <div className="nav-label">{t(g.group)}</div>
              {g.items.map(({ key, icon: Icon }) => (
                <a key={key} href={`#/${key}`} className={route.page === key ? "active" : ""}>
                  <Icon size={17} />
                  <span>{t(key)}</span>
                  {key === "overview" && highAlerts > 0 && <span className="badge-dot">{highAlerts}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          {m && <>
            <strong>{m.fpo}</strong>
            {m.members} members · {m.clusters.length} villages · {m.seasons_of_history} seasons of history
          </>}
        </div>
      </aside>

      <main className="main">
        <div className="topbar no-print">
          {m && (
            <Seg value={crop} onChange={setCrop}
              options={m.crops.map((c) => ({ value: c.key, label: <>{CROP_EMOJI[c.key]} {lang === "kn" ? c.name_kn : c.name}</> }))} />
          )}
          <div className="spacer" />
          {m && <span className="today-chip"><CalendarDays size={14} /> {fmtDate(m.today, { day: "numeric", month: "long", year: "numeric" })} · Rabi {m.year}</span>}
          <Seg value={lang} onChange={setLang} options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
        </div>
        <ErrorBox error={meta.error && new Error("Cannot reach the Lakshya API. Is the backend running on port 8000?")} />
        {m ? (
          <Page key={route.page} meta={m} crop={crop} setCrop={setCrop} go={go} params={route.params}
            alerts={alerts} />
        ) : !meta.error && <Loader label="Loading FPO data…" />}
      </main>
    </div>
  );
}
