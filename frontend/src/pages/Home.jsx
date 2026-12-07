// This season: one focal sentence (the Safe number appears once), then progressive detail.
import { Suspense, lazy, useState } from "react";
import { AlertOctagon, AlertTriangle, Info } from "lucide-react";
import { Link, cropName, useApp, useRouter } from "../App.jsx";
import { CropTabs, PriceSheet } from "../components.jsx";
import { useT } from "../i18n.jsx";
import { fmtDate, pct, qs, t0, t1, useLocalState, useQuery } from "../lib.js";
import { AnimatedNumber, Button, Details, Empty, Loadable, Note, Seg, Skeleton, SkeletonBlock, Updating } from "../ui.jsx";

const Charts = {
  Fan: lazy(() => import("../charts.jsx").then((m) => ({ default: m.FanChart }))),
  Weekly: lazy(() => import("../charts.jsx").then((m) => ({ default: m.WeeklyChart }))),
  Price: lazy(() => import("../charts.jsx").then((m) => ({ default: m.PriceChart }))),
};

export default function Home() {
  const { meta, crop } = useApp();
  const { t, lang } = useT();
  const [grade, setGrade] = useLocalState("lakshya.grade", "A");
  const q = useQuery(`/home${qs({ crop, grade_rule: grade })}`);
  const [priceFor, setPriceFor] = useState(null);
  const name = cropName(meta, crop, lang);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("home.title")}</h1>
          <p className="page-sub">{t("home.sub", { year: meta.year, date: fmtDate(meta.today, { day: "numeric", month: "long" }) })}</p>
        </div>
      </div>
      <CropTabs />
      {q.error?.code === "no_data" && !q.data ? (
        <Empty title={t("home.noRecords", { crop: name.toLowerCase() })}
          action={<Link to="/record/sowing" className="btn primary">{t("record.sowing")}</Link>}>
          {t("home.noRecordsBody")}
        </Empty>
      ) : (
        <Loadable q={q} minHeight={300} skeleton={<HeroSkeleton />}>
          {(d) => <Hero d={d} grade={grade} setGrade={setGrade} updating={q.updating} name={name} />}
        </Loadable>
      )}
      <div className="grid2">
        <Attention onPrice={setPriceFor} />
        {q.data ? <Timeline d={q.data} /> : <div className="card"><SkeletonBlock lines={3} /></div>}
      </div>
      {q.data && <MoreDetail crop={crop} grade={grade} />}
      <PriceSheet crop={priceFor || crop} open={!!priceFor} onClose={() => setPriceFor(null)} />
    </div>
  );
}

function HeroSkeleton() {
  return (
    <div className="hero" aria-hidden="true">
      <Skeleton h={34} w="80%" style={{ opacity: 0.25 }} />
      <Skeleton h={18} w="60%" style={{ opacity: 0.2, marginTop: 12 }} />
      <Skeleton h={44} w="40%" style={{ opacity: 0.2, marginTop: 22 }} />
    </div>
  );
}

function Hero({ d, grade, setGrade, updating, name }) {
  const { t } = useT();
  const lv = d.levels;
  const u = d.unsold;
  const gradeLabel = grade === "A" ? t("grade.A") : t("grade.AB");
  return (
    <section className="hero on-dark" aria-labelledby="focal">
      <div className="row between wrap" style={{ alignItems: "flex-start", gap: 12 }}>
        <p className="focal" id="focal">
          {t("home.focal", {
            safe: <span className="safe-num"><AnimatedNumber value={lv.safe} /> t</span>,
            grade: gradeLabel, crop: name.toLowerCase(),
          })}
        </p>
        <Updating on={updating} />
      </div>
      <p className="focal-sub">
        {t("home.levels")} {t("level.balanced")}: <b className="tnum"><AnimatedNumber value={lv.balanced} /> t</b>.{" "}
        {t("level.risky")}: <b className="tnum"><AnimatedNumber value={lv.risky} /> t</b>.
      </p>
      <div className="hero-row">
        <span className="seg-label">{t("home.buyerTakes")}</span>
        <Seg dark label={t("home.buyerTakes")} value={grade} onChange={setGrade}
          options={[{ value: "A", label: t("grade.Aonly") }, { value: "AB", label: t("grade.AB") }]} />
      </div>
      <p className="focal-sub" style={{ marginTop: 16 }}>
        {t("home.promised")}: <b className="tnum">{t0(u.signed_t)} t</b> {t("home.signed")}
        {u.proposed_t > 0 && <> ({t("home.proposedToo", { t: t0(u.proposed_t) })})</>}
        {" · "}{t("home.stillSafe")}: <b className="tnum">{t0(u.still_safe_t)} t</b>
      </p>
      {d.change && <Change c={d.change} />}
      {d.low_confidence && <p className="note">{t("home.lowConfidence")}</p>}
      {!d.low_confidence && d.few_seasons && <p className="note">{t("home.fewSeasons", { n: d.seasons_of_history })}</p>}
    </section>
  );
}

function Change({ c }) {
  const { t } = useT();
  const since = fmtDate(c.since);
  if (Math.abs(c.delta) < 0.5) return <p className="focal-sub">{t("change.same", { date: since })}</p>;
  const r = c.reason || {};
  let why = t("change.records");
  if (r.kind === "price") why = r.pct > 0 ? t("change.priceUp", { pct: pct(Math.abs(r.pct)) }) : t("change.priceDown", { pct: pct(Math.abs(r.pct)) });
  else if (r.kind === "stage") why = t("change.stage", { stage: t(`stage.${r.stage}`) });
  else if (r.kind === "sowing") why = r.n > 0 ? t("change.sowingMore", { n: r.n }) : t("change.sowingLess", { n: -r.n });
  else if (r.kind === "visits") why = t("change.visits", { n: Math.abs(r.n) });
  else if (r.kind === "area") why = t("change.area", { acres: t1(Math.abs(r.acres)) });
  const key = c.delta > 0 ? "change.up" : "change.down";
  return <p className="focal-sub">{t(key, { t: t0(Math.abs(c.delta)), date: since, why })}</p>;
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
            <ul className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {sorted.map((a, i) => {
                const Icon = SEV[a.severity] || Info;
                const name = cropName(meta, a.crop, lang);
                const [title, body] = alertText(t, a, name);
                const action = a.action === "price" ? [t("alert.act.price"), () => onPrice(a.crop)]
                  : a.action === "contracts" ? [t("alert.act.contracts", { crop: name.toLowerCase() }), () => go(`/requests`)]
                  : [t("alert.act.visits"), () => go(`/record/visit${qs({ crop: a.crop })}`)];
                return (
                  <li key={i} className="list-item">
                    <span className={`alert-sev ${a.severity}`}><Icon size={18} aria-hidden="true" /></span>
                    <div className="grow stack-sm">
                      <div><span className="sev-word">{t(`sev.${a.severity}`)}</span>: <b>{title}</b></div>
                      <div className="small muted">{body}</div>
                      <div><Button onClick={action[1]}>{action[0]}</Button></div>
                    </div>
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

function Timeline({ d }) {
  const { t } = useT();
  return (
    <section className="card" aria-labelledby="tl">
      <div className="card-head"><h2 className="card-title" id="tl">{t("home.progress")}</h2></div>
      <ol className="timeline" style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {d.timeline.map((s) => (
          <li key={s.stage} className={`tl ${s.state}`} aria-current={s.state === "now" ? "step" : undefined}>
            <div className="tl-state">{t(`tl.${s.state}`)} · {fmtDate(s.date)}</div>
            <div className="tl-name">{t(`stage.${s.stage}`)}</div>
            <div className="tl-body">{t(`stage.${s.stage}.brings`)}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- collapsed sections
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
      <Details title={t("home.built")} onOpen={() => setWant(true)}>
        <Loadable q={fq} skeleton={<SkeletonBlock lines={4} />}>{(d) => <Built d={d} grade={grade} />}</Loadable>
      </Details>
      <Details title={t("home.sure")} onOpen={() => setWant(true)}>
        <p className="small muted" style={{ marginBottom: 10 }}>{t("home.sureSub")}</p>
        <Loadable q={fq} skeleton={chartFallback}>
          {(d) => <Suspense fallback={chartFallback}><Charts.Fan fan={d.fan} /></Suspense>}
        </Loadable>
      </Details>
      <Details title={t("home.weekly")} onOpen={() => setWant(true)}>
        <p className="small muted" style={{ marginBottom: 10 }}>{t("home.weeklySub")}</p>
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

function Built({ d, grade }) {
  const { t } = useT();
  const steps = [
    [t("built.harvest"), t("built.harvestBody", { mid: t0(d.produced.q50), lo: t0(d.produced.q10), hi: t0(d.produced.q90) })],
    [grade === "A" ? t("built.gradeA") : t("built.gradeAB"), t("built.gradeBody", { share: pct(d.grade_share) })],
    [t("built.deliver"), t("built.deliverBody", { share: pct(d.delivery.avg_prob), price: t1(d.price.expected_harvest) })],
    [t("built.shared"), t("built.sharedBody")],
  ];
  return (
    <ol className="stack" style={{ margin: 0, paddingLeft: 22 }}>
      {steps.map(([h, b]) => <li key={h}><b>{h}</b><div className="small muted">{b}</div></li>)}
    </ol>
  );
}

