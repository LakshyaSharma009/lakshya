// This season (design "Option A: answer first"): how much more can safely be promised, what a buyer's ask would mean,
// the few things that need a decision this week, and what is already promised.
import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Link, cropName, useApp, useRouter } from "../App.jsx";
import { PriceSheet } from "../components.jsx";
import { useT } from "../i18n.jsx";
import { api, fmtDate, invalidate, pct, probBelow, qs, t0, t1, useLocalState, useQuery } from "../lib.js";
import { Button, Dialog, errorText, useToast } from "../ui.jsx";
import { useOnline } from "../shell.jsx";

/** "Met in 7 of 10 seasons" from a chance between 0 and 1. */
export function seasonsText(t, p) {
  if (p >= 0.95) return t("ask.nearly");
  if (p < 0.1) return t("ask.fewer");
  return t("ask.metIn", { n: Math.floor(p * 10 + 1e-9) });
}

export default function Home() {
  const { meta, crop, openCrops } = useApp();
  const { t, lang } = useT();
  const [grade, setGrade] = useLocalState("lakshya.grade", "A");
  const qA = useQuery(`/home${qs({ crop, grade_rule: "A" })}`);
  const qG = useQuery(grade === "A" ? null : `/home${qs({ crop, grade_rule: grade })}`);
  const g = grade === "A" ? qA : qG;
  const [priceFor, setPriceFor] = useState(null);
  const [promisedOpen, setPromisedOpen] = useState(true);
  const name = cropName(meta, crop, lang);
  const cur = meta.crops.find((c) => c.key === crop);
  const n = meta.crops.length;
  // useQuery keeps the last data it had while a new path loads; after a crop switch that data belongs to the
  // previous crop, so a "no data" answer for this crop must win over it.
  const noData = qA.error?.code === "no_data" && (!qA.data || qA.stale);
  return (
    <div className="page home">
      <div className="crop-line">
        <button type="button" className="crophead" aria-haspopup="dialog" aria-label={t("home2.changeCrop", { crop: name })} onClick={openCrops}>
          <span className="crophead-name">{name}</span>
          {cur && <span className="crophead-kn" lang={lang === "kn" ? "en" : "kn"}>{lang === "kn" ? cur.name : cur.name_kn}</span>}
          <ChevronDown size={22} aria-hidden="true" />
        </button>
        <span className="small muted">{n === 1 ? t("home2.onlyCrop") : t("home2.oneOf", { n })}</span>
      </div>

      {noData ? (
        <section className="card empty-hero">
          <h1 className="h-serif">{t("home2.noReports", { crop: name.toLowerCase() })}</h1>
          <p className="muted">{t("home2.noReportsBody", { crop: name })}</p>
          <Link to="/record/sowing" className="btn primary">{t("home2.recordSowing")}</Link>
        </section>
      ) : !qA.data ? (
        <section className="hero2" aria-busy="true">
          <div className="sk" style={{ width: "40%", height: 18 }} />
          <div className="sk" style={{ width: "30%", height: 64, marginTop: 18 }} />
          <div className="sk" style={{ width: "70%", height: 18, marginTop: 22 }} />
          <span className="sr-only">{t("home2.loading")}</span>
        </section>
      ) : (
        <>
          <Hero d={qA.data} name={name} />
          {g.data ? <Ask d={g.data} grade={grade} setGrade={setGrade} name={name} /> : <section className="card" aria-busy="true" style={{ minHeight: 320 }} />}
        </>
      )}

      <ThisWeek onPrice={setPriceFor} onContracts={() => { setPromisedOpen(true); document.getElementById("pr")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
      {!noData && <Promised open={promisedOpen} setOpen={setPromisedOpen} name={name} />}
      <PriceSheet crop={priceFor || crop} open={!!priceFor} onClose={() => setPriceFor(null)} />
    </div>
  );
}

// ---------------------------------------------------------------- the answer: Grade A still safe to promise
function Hero({ d, name }) {
  const { t } = useT();
  const online = useOnline();
  const still = Math.max(0, Math.round(d.unsold.still_safe_t));
  const signed = t0(d.unsold.signed_t);
  const lower = name.toLowerCase();
  const stops = d.timeline;
  const i = stops.findIndex((s) => s.state === "now");
  const next = stops[i + 1];
  const stage = next
    ? t("home2.stageNext", { stage: t(`stage.${stops[i].stage}`), next: t(`home2.next.${next.stage}`), date: fmtDate(next.date) })
    : t("home2.stageLast", { stage: t(`stage.${stops[i]?.stage || d.stage}`) });
  return (
    <section className="hero2" aria-labelledby="focal">
      {!online && (
        <div className="hero-off" role="status">
          <span>{t("home2.offline")}</span>
        </div>
      )}
      <p id="focal" className="hero2-lead">{still > 0 ? t("home2.lead") : t("home2.leadNone", { crop: lower })}</p>
      <div className="hero2-num">
        <span className={`hero2-big tnum ${still > 0 ? "amber" : ""}`}>{t0(still)}</span>
        <span className="hero2-unit">t</span>
      </div>
      <p className="hero2-line">
        {still > 0 ? t("home2.line", { crop: lower, signed })
          : t("home2.lineNone", { crop: lower, signed, n: Math.floor(d.unsold.p_signed_met * 10 + 1e-9) })}
      </p>
      <div className="hero2-foot">
        <span>{stage}</span>
        <span>{d.low_confidence ? t("home2.firstSeason") : <ChangeLine c={d.change} />}</span>
      </div>
    </section>
  );
}

function ChangeLine({ c }) {
  const { t } = useT();
  if (!c) return null;
  const since = fmtDate(c.since);
  if (Math.abs(c.delta) < 0.5) return t("home2.same", { date: since });
  const r = c.reason || {};
  let why = t("home2.why.records");
  if (r.kind === "price") why = t("home2.why.price");
  else if (r.kind === "stage") why = t("home2.why.stage", { stage: t(`stage.${r.stage}`) });
  else if (r.kind === "sowing") why = t("home2.why.sowing", { n: Math.abs(r.n) });
  else if (r.kind === "visits") why = t("home2.why.visits", { n: Math.abs(r.n) });
  else if (r.kind === "area") why = t("home2.why.area");
  return t(c.delta > 0 ? "home2.higher" : "home2.lower", { t: t0(Math.abs(c.delta)), date: since, why });
}

// ---------------------------------------------------------------- a buyer is asking for...
function Ask({ d, grade, setGrade, name }) {
  const { t } = useT();
  const { go } = useRouter();
  const { crop } = useApp();
  const q = d.quantiles;
  const off = d.committed_t;
  const still = Math.max(0, Math.round(d.unsold.still_safe_t));
  const at = (p) => Math.max(0, q[p] - off);
  const max = Math.max(20, Math.round(at(60)));
  const [ask, setAsk] = useState(() => Math.max(10, Math.round((still + at(30)) / 2)));
  useEffect(() => { setAsk(Math.max(10, Math.round((still + at(30)) / 2))); }, [crop]); // eslint-disable-line react-hooks/exhaustive-deps
  const lower = name.toLowerCase();
  const p = 1 - probBelow(q, ask + off);
  const n = Math.floor(p * 10 + 1e-9);
  const ok = ask <= still && still > 0;
  const bad = Math.round(ask + off - q[10]);
  const pc = (x) => `${Math.max(0, Math.min(100, (x / max) * 100)).toFixed(1)}%`;
  const track = `linear-gradient(90deg, var(--forest-500) 0 ${pc(still)}, var(--control) ${pc(still)} ${pc(at(30))}, var(--clay-mark) ${pc(at(30))} ${pc(at(50))}, var(--clay-text) ${pc(at(50))} 100%)`;
  const title = still <= 0 ? t("ask.none", { crop: lower })
    : ok ? t("ask.yes", { t: ask }) : t("ask.split", { firm: still, extra: ask - still });
  const seasons = `${seasonsText(t, p)}${t("ask.withSigned")}`;
  return (
    <section className="card ask" aria-labelledby="ask-h">
      <div className="row between wrap" style={{ alignItems: "baseline" }}>
        <h2 id="ask-h" className="h-serif h2">{t("ask.title")}</h2>
        <label className="ask-t">
          <span className="sr-only">{t("ask.tonnes")}</span>
          <input className="input tnum" type="number" inputMode="decimal" min="0" value={ask}
            onChange={(e) => setAsk(Math.max(0, Math.round(Number(e.target.value) || 0)))} />
          <span>{t("ask.tOf", { crop: lower })}</span>
        </label>
      </div>
      <div className="row wrap">
        <span id="gr" className="muted">{t("ask.theyTake")}</span>
        <div className="seg" role="group" aria-labelledby="gr">
          <button type="button" aria-pressed={grade === "A"} onClick={() => setGrade("A")}>{t("grade.Aonly")}</button>
          <button type="button" aria-pressed={grade === "AB"} onClick={() => setGrade("AB")}>{t("grade.AB")}</button>
        </div>
      </div>
      <input type="range" className="ask-range" min="0" max={max} step="1" value={Math.min(ask, max)} style={{ "--trk": track }}
        onChange={(e) => setAsk(Number(e.target.value))} aria-label={t("ask.tonnes")} aria-valuetext={`${ask} t. ${seasonsText(t, p)}`} />
      <div className="ask-scale small muted"><span>0 t</span><span>{t("ask.safeUpTo", { t: still })}</span><span>{max} t</span></div>
      <div className={`verdict ${ok ? "good" : "risk"}`} aria-live="polite">
        <div className="verdict-title">{title}</div>
        <div className="row wrap">
          <div role="img" aria-label={seasons} className="ticks">
            {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < n ? "on" : ""} />)}
          </div>
          <b className="small">{seasons}</b>
        </div>
        <p className="verdict-bad">{bad > 0 ? t("ask.bad", { t: bad, crop: lower }) : t("ask.badOk")}</p>
      </div>
      <div>
        <Button variant="primary" onClick={() => go(`/propose${qs({ ask, grade })}`)}>{t("ask.prepare", { t: ask })}</Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- this week: at most three things, each with a way to act
export function alertText(t, a, crop) {
  const p = a.params || {};
  switch (a.kind) {
    case "side_selling": return [t("alert.side.title", { crop, gap: pct(p.gap) }), t("alert.side.body", { now: pct(p.p_now), par: pct(p.p_par) })];
    case "low_confidence": return [t("alert.low.title", { crop }), t("alert.low.body")];
    case "data_quality": return [t("alert.dq.title", { crop, n: p.n }), t("alert.dq.body")];
    case "new_members": return [t("alert.new.title", { crop, n: p.n }), t("alert.new.body")];
    case "overcommitted": return [t("alert.over.title", { crop }), t("alert.over.body", { p: pct(p.p_all_met), t: t0(p.committed_t), crop: crop.toLowerCase() })];
    case "delay": return [t("alert.delay.title", { crop }), t("alert.delay.body")];
    default: return [a.title, a.body];
  }
}

const SEV_ORDER = { decide: 0, high: 1, medium: 2, low: 3 };

function ThisWeek({ onPrice, onContracts }) {
  const { meta, crop, setCrop, openAdd } = useApp();
  const { t, lang } = useT();
  const { go } = useRouter();
  const toast = useToast();
  const alerts = useQuery("/alerts");
  const list = useQuery("/crop-list");
  const [busy, setBusy] = useState(null);
  const name = (k) => cropName(meta, k, lang);
  const items = useMemo(() => {
    const out = [];
    for (const a of (alerts.data || []).filter((x) => x.crop === crop)) {
      const [title, body] = alertText(t, a, name(a.crop));
      const act = a.action === "price" ? { label: t("alert.act.price"), run: () => onPrice(a.crop) }
        : a.action === "contracts" ? { label: t("alert.act.contractsShort"), run: onContracts }
        : { label: t("alert.act.visits"), run: () => go(`/record/visit${qs({ crop: a.crop })}`) };
      out.push({ key: `a-${a.kind}`, sev: a.severity, title, body, acts: [act] });
    }
    for (const r of list.data?.requests || []) {
      const acts = r.suggest
        ? [{ label: t("tw.countAs", { crop: name(r.suggest.key).toLowerCase() }), key: "merge", run: () => merge(r) },
          { label: t("tw.newCrop"), ghost: true, run: () => openAdd(r.name, r.ids) }]
        : [{ label: t("tw.addCrop"), run: () => openAdd(r.standard?.name || r.name, r.ids) }];
      out.push({ key: `r-${r.name}`, sev: "decide", title: t("tw.typed", { name: r.name, n: r.count }),
        body: r.suggest ? t("tw.looksLike", { crop: name(r.suggest.key) }) : t("tw.notListed"), acts, req: r });
    }
    // other crops reach the manager here, so nobody has to open every crop to find a problem
    for (const a of (alerts.data || []).filter((x) => x.crop !== crop && x.severity === "high")) {
      const [title, body] = alertText(t, a, name(a.crop));
      out.push({ key: `o-${a.crop}-${a.kind}`, sev: a.severity, title, body,
        acts: [{ label: t("tw.open", { crop: name(a.crop).toLowerCase() }), run: () => setCrop(a.crop) }] });
    }
    return out.sort((x, y) => (x.key[0] === "o") - (y.key[0] === "o") || SEV_ORDER[x.sev] - SEV_ORDER[y.sev]).slice(0, 3);
  }, [alerts.data, list.data, crop, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  async function merge(r) {
    setBusy(r.name);
    try {
      const res = await api("/crop-requests/resolve", { method: "POST", body: { ids: r.ids, crop: r.suggest.key, note: r.suggest.note } });
      invalidate("/");
      toast(t("tw.merged", { n: res.saved, crop: name(r.suggest.key).toLowerCase() }));
    } catch (err) { toast(errorText(t, err), { kind: "error" }); } finally { setBusy(null); }
  }

  return (
    <section aria-labelledby="wk" className="stack-sm">
      <h2 id="wk" className="h-serif h3">{t("tw.title")}</h2>
      {alerts.data && items.length === 0 && <p className="muted" style={{ margin: 0 }}>{t("tw.nothing", { crop: name(crop).toLowerCase() })}</p>}
      {items.map((a) => (
        <div key={a.key} className="tw-item rise">
          <span className={`sev-pill ${a.sev}`}>{t(`tw.sev.${a.sev}`)}</span>
          <div className="tw-text"><b>{a.title}</b><div className="small muted">{a.body}</div></div>
          <div className="row wrap">
            {a.acts.map((x) => (
              <Button key={x.label} variant={x.ghost ? "ghost" : ""} pending={x.key === "merge" && busy === a.req?.name} onClick={x.run}>{x.label}</Button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- already promised
export function contractDetail(t, c) {
  const grade = c.grade_rule === "A" ? t("grade.A") : t("grade.AB");
  const win = c.window_start && c.window_end ? t("pr.window", { a: fmtDate(c.window_start), b: fmtDate(c.window_end) }) : t("pr.whole");
  const kind = c.kind === "optional" ? ` ${t("pr.optional")}` : "";
  return `${t0(c.volume_t)} t${kind} ${grade} · ${win} · ₹${t1(c.price_per_kg)}/kg`;
}

function Promised({ open, setOpen, name }) {
  const { crop } = useApp();
  const { t } = useT();
  const toast = useToast();
  const q = useQuery(`/contracts${qs({ crop })}`);
  const [confirm, setConfirm] = useState(null);
  const [pending, setPending] = useState(false);
  const mine = (q.data?.contracts || []).filter((c) => c.crop === crop);
  const total = mine.filter((c) => c.kind === "firm").reduce((s, c) => s + c.volume_t, 0);
  const sign = async () => {
    setPending(true);
    try {
      await api(`/contracts/${confirm.id}/sign`, { method: "POST" });
      invalidate("/");
      toast(t("pr.signed", { buyer: confirm.buyer }));
      setConfirm(null);
    } catch (err) { toast(errorText(t, err), { kind: "error" }); } finally { setPending(false); }
  };
  return (
    <section aria-labelledby="pr">
      <button type="button" className="fold-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span id="pr">{t("pr.title", { t: t0(total) })}</span>
        <ChevronDown size={18} aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .18s" }} />
      </button>
      {open && (
        <ul className="pr-list rise">
          {mine.map((c) => (
            <li key={c.id} className="pr-item">
              <div className="grow" style={{ flex: "1 1 220px" }}><b>{c.buyer}</b><div className="small muted">{contractDetail(t, c)}</div></div>
              <span className={`sev-pill ${c.status === "signed" ? "low" : "plain"}`}>{t(c.status === "signed" ? "pr.statusSigned" : "pr.statusProposed")}</span>
              {c.status !== "signed" && <Button onClick={() => setConfirm(c)}>{t("pr.markSigned")}</Button>}
            </li>
          ))}
          {q.data && mine.length === 0 && <li className="muted">{t("pr.none", { crop: name.toLowerCase() })}</li>}
          <li><Link to="/requests" className="link-strong">{t("pr.all")}</Link></li>
        </ul>
      )}
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={t("pr.confirmTitle")}
        actions={<><Button onClick={() => setConfirm(null)}>{t("pr.notYet")}</Button>
          <Button variant="primary" pending={pending} onClick={sign}>{t("pr.yesSigned")}</Button></>}>
        {confirm && <p>{t("pr.confirmBody", { buyer: confirm.buyer, t: t0(confirm.volume_t), crop: name.toLowerCase() })}</p>}
      </Dialog>
    </section>
  );
}
