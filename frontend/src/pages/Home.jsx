// This season: quick-read tiles, one timeline bar, at most three alerts. Charts stay folded away.
import { Suspense, lazy, useState } from "react";
import { AlertOctagon, AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Info } from "lucide-react";
import { Link, cropName, useApp, useRouter } from "../App.jsx";
import { CropQuick, CropTabs, PriceSheet } from "../components.jsx";
import { useT } from "../i18n.jsx";
import { fmtDate, pct, qs, t0, t1, useLocalState, useQuery } from "../lib.js";
import { AnimatedNumber, Button, Details, Empty, Loadable, Seg, Skeleton, SkeletonBlock, Stat, Updating } from "../ui.jsx";

const Charts = {
  Fan: lazy(() => import("../charts.jsx").then((m) => ({ default: m.FanChart }))),
  Weekly: lazy(() => import("../charts.jsx").then((m) => ({ default: m.WeeklyChart }))),
  Price: lazy(() => import("../charts.jsx").then((m) => ({ default: m.PriceChart }))),
};

export default function Home() {
  const { meta, crop, setCrop } = useApp();
  const { t, lang } = useT();
  const [grade, setGrade] = useLocalState("lakshya.grade", "A");
  const q = useQuery(`/home${qs({ crop, grade_rule: grade })}`);
  const [priceFor, setPriceFor] = useState(null);
  const name = cropName(meta, crop, lang);
  return (
    <div className="page">
      <div className="page-head with-picker">
        <h1 className="page-title">{t("home.title")}</h1>
        <CropTabs />
      </div>
      <CropQuick value={crop} onChange={setCrop} />
      {q.error?.code === "no_data" && !q.data ? (
        <Empty title={t("home.noRecords", { crop: name.toLowerCase() })}
          action={<Link to="/record/sowing" className="btn primary">{t("record.sowing")}</Link>}>
          {t("home.noRecordsBody")}
        </Empty>
      ) : (
        <Loadable q={q} minHeight={180} skeleton={<HeroSkeleton />}>
          {(d) => <Hero d={d} grade={grade} setGrade={setGrade} updating={q.updating} />}
        </Loadable>
      )}
      {q.data ? <Timeline d={q.data} today={meta.today} /> : <Skeleton h={86} />}
      <div className="grid2">
        {q.data ? <PriceTile d={q.data} name={name} onOpen={() => setPriceFor(crop)} /> : <div className="card"><SkeletonBlock lines={3} /></div>}
        <Attention onPrice={setPriceFor} />
      </div>
      {q.data && <MoreDetail crop={crop} grade={grade} />}
      <PriceSheet crop={priceFor || crop} open={!!priceFor} onClose={() => setPriceFor(null)} />
    </div>
  );
}

function HeroSkeleton() {
  return (
    <div className="hero" aria-hidden="true">
      <Skeleton h={18} w="30%" style={{ opacity: 0.25 }} />
      <Skeleton h={48} w="45%" style={{ opacity: 0.2, marginTop: 12 }} />
      <Skeleton h={18} w="70%" style={{ opacity: 0.2, marginTop: 18 }} />
    </div>
  );
}

// ---------------------------------------------------------------- the season in tiles
function Hero({ d, grade, setGrade, updating }) {
  const { t } = useT();
  const lv = d.levels;
  const u = d.unsold;
  return (
    <section className="hero on-dark" aria-labelledby="focal">
      <div className="hero-tiles">
        <Stat big tone="safe" label={<span id="focal">{t("home.safeTile")}</span>}
          value={<><AnimatedNumber value={lv.safe} /> t</>} note={t("home.safeLine")}>
          <Seg dark label={t("home.buyerTakes")} value={grade} onChange={setGrade}
            options={[{ value: "A", label: t("grade.Aonly") }, { value: "AB", label: t("grade.AB") }]} />
        </Stat>
        <Stat label={t("level.balanced")} value={<><AnimatedNumber value={lv.balanced} /> t</>} />
        <Stat label={t("level.risky")} value={<><AnimatedNumber value={lv.risky} /> t</>} />
        <Stat label={t("home.signedTile")} value={`${t0(u.signed_t)} t`}
          note={u.proposed_t > 0 ? t("home.proposedShort", { t: t0(u.proposed_t) }) : null} />
        <Stat label={t("home.stillSafe")} value={`${t0(u.still_safe_t)} t`} tone={u.still_safe_t <= 0 ? "risk" : ""} />
      </div>
      <div className="hero-foot">
        {d.change && <Change c={d.change} />}
        {d.low_confidence && <span className="chip-dark">{t("home.lowConfidenceShort")}</span>}
        {!d.low_confidence && d.few_seasons && <span className="chip-dark">{t("home.fewSeasonsShort", { n: d.seasons_of_history })}</span>}
        <Updating on={updating} />
      </div>
    </section>
  );
}

function Change({ c }) {
  const { t } = useT();
  const since = fmtDate(c.since);
  if (Math.abs(c.delta) < 0.5) return <span className="chip-dark">{t("change.sameShort", { date: since })}</span>;
  const r = c.reason || {};
  let why = t("change.records");
  if (r.kind === "price") why = r.pct > 0 ? t("change.priceUp", { pct: pct(Math.abs(r.pct)) }) : t("change.priceDown", { pct: pct(Math.abs(r.pct)) });
  else if (r.kind === "stage") why = t("change.stage", { stage: t(`stage.${r.stage}`) });
  else if (r.kind === "sowing") why = r.n > 0 ? t("change.sowingMore", { n: r.n }) : t("change.sowingLess", { n: -r.n });
  else if (r.kind === "visits") why = t("change.visits", { n: Math.abs(r.n) });
  else if (r.kind === "area") why = t("change.area", { acres: t1(Math.abs(r.acres)) });
  const up = c.delta > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="chip-dark">
      <Icon size={16} aria-hidden="true" />
      <b className="tnum">{up ? "+" : "−"}{t0(Math.abs(c.delta))} t</b>&nbsp;{t("change.sinceShort", { date: since })} · {why}
    </span>
  );
}

// ---------------------------------------------------------------- season progress: one bar, today marked
function Timeline({ d, today }) {
  const { t } = useT();
  const stops = d.timeline;
  const at = (iso) => new Date(iso + "T00:00:00").getTime();
  const now = at(today);
  // stages sit at even spacing; today is placed between the two stages it falls between
  let pos = 0;
  for (let i = 0; i < stops.length; i++) {
    const a = at(stops[i].date);
    const b = i + 1 < stops.length ? at(stops[i + 1].date) : null;
    if (now < a) break;
    const step = 100 / (stops.length - 1);
    pos = b == null ? 100 : i * step + Math.min(1, (now - a) / Math.max(1, b - a)) * step;
  }
  const current = stops.find((s) => s.state === "now");
  return (
    <section className="card tl-card" aria-labelledby="tl">
      <div className="row between wrap" style={{ marginBottom: 14 }}>
        <h2 className="card-title" id="tl">{t("home.progress")}</h2>
        {current && <span className="small"><b>{t(`stage.${current.stage}`)}</b> · {t(`stage.${current.stage}.brings`)}</span>}
      </div>
      <div className="tl-bar" role="img" aria-label={t("home.progressLabel", { stage: current ? t(`stage.${current.stage}`) : "", date: fmtDate(today) })}>
        <div className="tl-fill" style={{ width: `${pos}%` }} />
        {stops.map((s, i) => (
          <span key={s.stage} className={`tl-dot ${s.state}`} style={{ left: `${(i / (stops.length - 1)) * 100}%` }} />
        ))}
        <span className="tl-today" style={{ left: `${pos}%` }}><span>{t("chart.today")}</span></span>
      </div>
      <ol className="tl-labels">
        {stops.map((s) => (
          <li key={s.stage} className={s.state} aria-current={s.state === "now" ? "step" : undefined}>
            <b>{t(`stage.${s.stage}`)}</b><span>{fmtDate(s.date)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- price tile: mandi against the FPO price
function PriceTile({ d, name, onOpen }) {
  const { t } = useT();
  const p = d.price;
  if (!p) return null;
  const gap = p.mandi / p.fpo - 1;
  const up = gap >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <section className="card price-tile" aria-labelledby="pt-h">
      <h2 className="card-title" id="pt-h">{name} · {p.observed ? t("home.mandi") : t("home.mandiExpected")}</h2>
      <div className={`price-gap ${up && gap > 0.1 ? "risk" : ""}`}>
        <Icon size={30} aria-hidden="true" />
        <span className="tnum">{up ? "+" : "−"}{pct(Math.abs(gap))}</span>
        <span className="price-vs">{t("home.vsFpo")}</span>
      </div>
      <div className="small muted tnum">₹{t1(p.mandi)} {t("home.vs")} ₹{t1(p.fpo)} {t("common.perKg")}</div>
      <div className="row between wrap" style={{ marginTop: 10 }}>
        <span className="small">{t("home.delivering")}: <b className="tnum">{pct(p.delivery)}</b></span>
        <Button onClick={onOpen}>{t("alert.act.price")}<ArrowRight size={16} aria-hidden="true" /></Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- needs attention (at most 3, each with an action)
const SEV = { high: AlertOctagon, medium: AlertTriangle, low: Info };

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

function Attention({ onPrice }) {
  const { meta, crop } = useApp();
  const { t, lang } = useT();
  const { go } = useRouter();
  const q = useQuery("/alerts");
  return (
    <section className="card" aria-labelledby="attn">
      <div className="card-head"><h2 className="card-title" id="attn">{t("home.attention")}</h2></div>
      <Loadable q={q} skeleton={<SkeletonBlock lines={3} />}
        empty={(xs) => xs.length === 0 && <p className="muted">{t("home.nothing")}</p>}>
        {(xs) => {
          const sorted = [...xs].sort((a, b) => (a.crop === crop ? 0 : 1) - (b.crop === crop ? 0 : 1)).slice(0, 3);
          return (
            <ul className="list attn" style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {sorted.map((a, i) => {
                const Icon = SEV[a.severity] || Info;
                const name = cropName(meta, a.crop, lang);
                const [title, body] = alertText(t, a, name);
                const action = a.action === "price" ? [t("alert.act.price"), () => onPrice(a.crop)]
                  : a.action === "contracts" ? [t("alert.act.contractsShort"), () => go(`/requests`)]
                  : [t("alert.act.visits"), () => go(`/record/visit${qs({ crop: a.crop })}`)];
                return (
                  <li key={i} className="list-item">
                    <span className={`alert-sev ${a.severity}`} title={t(`sev.${a.severity}`)}><Icon size={18} aria-hidden="true" /></span>
                    <div className="grow" title={body}><b>{title}</b><span className="sr-only">. {t(`sev.${a.severity}`)}. {body}</span></div>
                    <Button onClick={action[1]}>{action[0]}</Button>
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Loadable>
    </section>
  );
}

// ---------------------------------------------------------------- charts, folded away
function MoreDetail({ crop, grade }) {
  const { t } = useT();
  const [want, setWant] = useState(false);
  const f = useQuery(want ? `/forecast${qs({ crop, grade_rule: grade })}` : null);
  const contracts = useQuery(want ? `/contracts${qs({ crop })}` : null);
  const [wantPrice, setWantPrice] = useState(false);
  const prices = useQuery(wantPrice ? `/prices${qs({ crop })}` : null);
  const { meta } = useApp();
  const chartFallback = <Skeleton h={260} />;
  const fq = want ? f : { loading: true };
  return (
    <div className="stack">
      <Details title={t("home.sure")} onOpen={() => setWant(true)}>
        <Loadable q={fq} skeleton={chartFallback}>
          {(d) => <Suspense fallback={chartFallback}><Charts.Fan fan={d.fan} /></Suspense>}
        </Loadable>
      </Details>
      <Details title={t("home.weekly")} onOpen={() => setWant(true)}>
        <Loadable q={fq} skeleton={chartFallback}>
          {(d) => (
            <Suspense fallback={chartFallback}>
              <Charts.Weekly weekly={d.weekly} contracts={(contracts.data?.contracts || []).filter((c) => c.kind === "firm")} />
            </Suspense>
          )}
        </Loadable>
      </Details>
      <Details title={t("home.price")} onOpen={() => setWantPrice(true)}>
        <Loadable q={wantPrice ? prices : { loading: true }} skeleton={chartFallback}
          empty={(p) => p.points.length === 0 && <p className="muted">{t("home.noPrices")}</p>}>
          {(p) => (
            <div className="stack">
              <p className="source-label">{t("home.priceSource")}: {p.source.status === "real" ? p.source.label : t("source.simPrice")}</p>
              <Suspense fallback={chartFallback}><Charts.Price points={p.points} today={meta.today} /></Suspense>
            </div>
          )}
        </Loadable>
      </Details>
    </div>
  );
}
