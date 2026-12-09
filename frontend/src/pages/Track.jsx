// Track record: how often past Safe promises were kept, a step-through replay, and details for analysts.
import { useEffect, useState } from "react";
import { cropName, useApp } from "../App.jsx";
import { CropTabs } from "../components.jsx";
import { useT } from "../i18n.jsx";
import { fmtDate, pct, qs, t0, t1, useQuery } from "../lib.js";
import { Button, Details, Empty, Loadable, Note, Seg, SkeletonBlock } from "../ui.jsx";

export function verdictText(t, d) {
  const head = t("track.kept", { n: d.n, kept: d.kept });
  const exp = t("track.expected", { e: t0(d.expected) });
  const tail = d.verdict === "below" ? t("track.below", { kept: d.kept })
    : d.verdict === "above" ? t("track.above") : t("track.within", { kept: d.kept });
  return `${head} ${exp} ${tail}`;
}

export function tagText(t, tag) {
  switch (tag.kind) {
    case "price_high": return t("tag.priceHigh", { pct: pct(tag.pct) });
    case "price_low": return t("tag.priceLow", { pct: pct(-tag.pct) });
    case "low_delivery": return t("tag.lowDelivery", { share: pct(tag.share) });
    case "good_harvest": return t("tag.goodHarvest", { pct: pct(tag.pct) });
    case "poor_harvest": return t("tag.poorHarvest", { pct: pct(-tag.pct) });
    default: return tag.kind;
  }
}

/** Smallest number of kept seasons out of n that is still within normal luck if Safe holds 9 times in 10 (5% tail). */
function luckFloor(n) {
  const c = (n2, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n2 - k + i)) / i; return r; };
  let cum = 0;
  for (let k = 0; k <= n; k++) { cum += c(n, k) * 0.9 ** k * 0.1 ** (n - k); if (cum > 0.05) return k; }
  return n;
}

export default function Track() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const [stage, setStage] = useState("mid");
  const tr = useQuery(`/track-record${qs({ stage })}`);
  const h = useQuery("/honesty");
  const d = tr.data;
  const name = (k) => cropName(meta, k, lang);
  const misses = (d?.rows || []).filter((r) => !r.met);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("track.title")}</h1>
          <p className="page-sub" style={{ maxWidth: "62ch" }}>{t("track.sub")}</p>
        </div>
        <a className="btn" href="/report" target="_blank" rel="noopener">{t("track.share")}</a>
      </div>
      <section className="track-hero" aria-labelledby="res-h">
        <div className="stack-sm">
          <span id="stage-l" className="small" style={{ color: "#cfe0d5" }}>{t("track.when")}</span>
          <div className="seg dark" role="radiogroup" aria-labelledby="stage-l" style={{ alignSelf: "flex-start" }}>
            {["sowing", "mid", "preharvest"].map((k) => (
              <button key={k} type="button" role="radio" aria-checked={stage === k} onClick={() => setStage(k)}>{t(`stage.${k}`)}</button>
            ))}
          </div>
        </div>
        {!d ? <div className="sk" style={{ height: 50, width: "50%" }} /> : d.n === 0 ? <h2 id="res-h" className="track-big">{t("track.none")}</h2> : (
          <>
            <h2 id="res-h" className="track-big">{t("track.keptIn", { kept: d.kept, n: d.n })}</h2>
            <p className="track-line">
              {t("track.meant", { e: t1(d.expected), n: d.n, lo: luckFloor(d.n) })}{" "}
              {d.verdict === "below" ? t("track.lower") : d.verdict === "above" ? t("track.higher") : t("track.normal")}
            </p>
          </>
        )}
      </section>

      <section className="form-box" aria-labelledby="g-h">
        <div className="row between wrap" style={{ alignItems: "baseline" }}>
          <h2 id="g-h" className="h-serif h2">{t("track.every")}</h2>
          <span className="small muted"><span className="key kept" /> {t("track.keptWord")} &nbsp; <span className="key missed" /> {t("track.missedWord")}</span>
        </div>
        <div className="season-grid">
          {(d?.rows || []).map((r) => (
            <div key={`${r.year}-${r.crop}`} className={`season ${r.met ? "kept" : "missed"}`}
              aria-label={t("track.tileAria", { y: r.year, crop: name(r.crop), p: t0(r.promised), d: t0(r.actual), r: r.met ? t("track.keptWord") : t("track.missedWord") })}>
              <b style={{ fontSize: 14 }}>{r.year} {name(r.crop)}</b>
              <span>{t("track.promisedT", { t: t0(r.promised) })}</span>
              <span>{t("track.gotT", { t: t0(r.actual) })}</span>
            </div>
          ))}
        </div>
        {misses.length > 0 && (
          <p className="muted" style={{ margin: 0 }}>
            {t("track.missedBecause")} {misses.map((r) => t("track.missLine", { y: r.year, crop: name(r.crop).toLowerCase(), d: t0(r.actual), p: t0(r.promised) })).join("; ")}.
          </p>
        )}
      </section>

      <section className="form-box">
        <Details title={t("track.whyTitle")}>
          <div className="stack">
            <p style={{ margin: 0, maxWidth: "66ch" }}>{t("track.whyBody")}</p>
            <div className="row wrap" style={{ gap: 12 }}>
              {(h.data?.summary || []).map((x) => (
                <div key={x.stage} className="cmp">
                  <div className="small muted">{t(`stage.${x.stage}`)}</div>
                  <div style={{ marginTop: 4 }}><b>{t("track.ours", { p: Math.round(x.hit90 * 100) })}</b> · {t("track.summed", { p: Math.round(x.hit90_indep * 100) })}</div>
                </div>
              ))}
            </div>
          </div>
        </Details>
      </section>
      <section className="form-box"><Details title={t("replay.title")}><Replay /></Details></section>
      <section className="form-box"><Details title={t("track.analysts")}><Analysts /></Details></section>
      <p className="small muted" style={{ margin: 0 }}>{t("track.simNote")}</p>
    </div>
  );
}

function WhyNumbers({ stage }) {
  const { t } = useT();
  const h = useQuery("/honesty");
  const s = h.data?.summary.find((x) => x.stage === stage);
  if (!s) return null;
  return <p className="small muted">{t("track.whyNumbers", { ours: pct(s.hit90), naive: pct(s.hit90_indep), n: s.n, stage: t(`stage.${stage}`).toLowerCase() })}</p>;
}

// ---------------------------------------------------------------- season replay
function Replay() {
  const { meta, crop } = useApp();
  const { t, lang } = useT();
  const years = useQuery(`/replay/years${qs({ crop })}`);
  const [year, setYear] = useState(null);
  const ys = years.data || [];
  useEffect(() => {
    if (ys.length && !ys.some((y) => y.year === year)) setYear(ys[ys.length - 1].year);
  }, [years.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = cropName(meta, crop, lang);
  return (
    <div className="stack">
      <CropTabs />
      <Loadable q={years} skeleton={<SkeletonBlock lines={2} h={40} />}
        empty={(d) => d.length === 0 && <Empty title={t("replay.none", { crop: name.toLowerCase() })}>{t("replay.noneBody")}</Empty>}>
        {(d) => (
          <div className="stack">
            <div className="year-list" role="group" aria-label={t("replay.years")}>
              {d.map((y) => (
                <button key={y.year} type="button" className="year-btn" aria-pressed={y.year === year} onClick={() => setYear(y.year)}>
                  {t("replay.season", { y: y.year })}
                  {y.tags[0] && <span className="tag">{tagText(t, y.tags[0])}</span>}
                </button>
              ))}
            </div>
            {year && <ReplayYear crop={crop} year={year} key={`${crop}-${year}`} />}
          </div>
        )}
      </Loadable>
    </div>
  );
}

function ReplayYear({ crop, year }) {
  const { t } = useT();
  const q = useQuery(`/replay${qs({ crop, year })}`);
  const [step, setStep] = useState(0);
  return (
    <Loadable q={q} skeleton={<SkeletonBlock lines={4} h={36} />}>
      {(r) => {
        const max = Math.max(r.actual, ...r.stages.map((s) => s.q90)) * 1.08 || 1;
        const x = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
        const reveal = step >= 3;
        const kept = r.actual >= r.stages[2].q10;
        return (
          <div className="stack">
            {r.tags.length > 0 && <p className="small">{r.tags.map((g) => tagText(t, g)).join(". ")}.</p>}
            <div>
              {r.stages.slice(0, Math.min(step + 1, 3)).map((s) => (
                <div key={s.stage} className="replay-stage">
                  <div>
                    <b>{t(`stage.${s.stage}`)}</b>
                    <div className="small muted">{fmtDate(s.date)} · {t(`stage.${s.stage}.brings`)}</div>
                  </div>
                  <div className="stack-sm">
                    <div className="track" role="img" aria-label={t("replay.trackLabel", { safe: t0(s.q10), mid: t0(s.q50), lo: t0(s.q10), hi: t0(s.q90) })
                      + (reveal ? ` ${t("replay.actualLabel", { a: t0(r.actual) })}` : "")}>
                      <div className="axis" />
                      <div className="r80" style={{ left: x(s.q10), width: `calc(${x(s.q90)} - ${x(s.q10)})` }} />
                      <div className="r40" style={{ left: x(s.q30), width: `calc(${x(s.q70)} - ${x(s.q30)})` }} />
                      <div className="safe" style={{ left: `calc(${x(s.q10)} - 2px)` }} />
                      {reveal && <div className="actual" style={{ left: `calc(${x(r.actual)} - 2px)`, background: "var(--forest-900)" }} />}
                    </div>
                    <div className="small tnum">{t("level.safe")} <b style={{ color: "var(--amber-text)" }}>{t0(s.q10)} t</b> · {t("chart.middle")} {t0(s.q50)} t</div>
                  </div>
                </div>
              ))}
            </div>
            {reveal && (
              <Note kind={kept ? "good" : "risk"} role="status">
                {t("replay.delivered", { a: t1(r.actual), share: pct(r.delivered_share) })}{" "}
                {kept ? t("replay.keptYes") : t("replay.keptNo", { short: t1(r.stages[2].q10 - r.actual) })}
              </Note>
            )}
            <div className="chart-legend">
              <span><i style={{ background: "var(--forest-100)", border: "1px solid var(--forest-400)", height: 10 }} />{t("chart.range80")}</span>
              <span><i style={{ background: "var(--amber-mark)", width: 4, height: 14 }} />{t("level.safe")}</span>
              {reveal && <span><i style={{ background: "var(--forest-900)", width: 4, height: 14 }} />{t("replay.actual")}</span>}
            </div>
            <div className="row wrap">
              <Button onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>{t("nr.back")}</Button>
              {step < 2 && <Button variant="primary" onClick={() => setStep((s) => s + 1)}>{t("replay.next", { stage: t(`stage.${r.stages[step + 1].stage}`) })}</Button>}
              {step === 2 && <Button variant="primary" onClick={() => setStep(3)}>{t("replay.reveal")}</Button>}
              {step === 3 && <Button onClick={() => setStep(0)}>{t("replay.again")}</Button>}
            </div>
          </div>
        );
      }}
    </Loadable>
  );
}

// ---------------------------------------------------------------- details for analysts (English)
function Analysts() {
  const h = useQuery("/honesty");
  return (
    <Loadable q={h} skeleton={<SkeletonBlock lines={6} />}>
      {(d) => (
        <div className="stack" lang="en">
          <p className="small">Rolling-origin backtest: for each past season Y, models are trained only on seasons before Y and the
            Safe level (10th percentile of simulated Grade A deliveries) is compared with what was actually delivered. Widening is
            learned sequentially from earlier backtests only, with a one-sided binomial test at the 5% level.</p>
          <p className="small">Assumptions to check with a real FPO. Grading: each member's delivery is graded separately, so a
            member's Grade A share is known; many collection points grade a whole lot together, which this model does not handle yet.
            Selection: the yield model learns from weighed deliveries plus self-reported harvests, and members who sell elsewhere
            cluster in high-price seasons, so those seasons are under-represented in training. The demo seasons are simulated, and the
            simulation shares these assumptions.</p>
          <div className="table-wrap">
            <table className="table">
              <caption style={{ textAlign: "left", fontWeight: 650, padding: "6px 0" }}>Coverage by stage</caption>
              <thead><tr><th scope="col">Stage</th><th scope="col" className="r">Seasons</th><th scope="col" className="r">Safe met</th>
                <th scope="col" className="r">Safe met, before widening</th><th scope="col" className="r">Balanced met</th>
                <th scope="col" className="r">Independent sum, Safe met</th><th scope="col" className="r">Within 80% range</th>
                <th scope="col" className="r">Median error</th><th scope="col" className="r">Final widening</th></tr></thead>
              <tbody>
                {d.summary.map((s) => (
                  <tr key={s.stage}><td>{s.stage}</td><td className="r tnum">{s.n}</td><td className="r tnum">{pct(s.hit90)}</td>
                    <td className="r tnum">{pct(s.hit90_raw)}</td><td className="r tnum">{pct(s.hit70)}</td><td className="r tnum">{pct(s.hit90_indep)}</td>
                    <td className="r tnum">{pct(s.within_80)}</td><td className="r tnum">{pct(s.wape_median, 1)}</td>
                    <td className="r tnum">{(d.final_widen[s.stage] ?? 1).toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table className="table">
              <caption style={{ textAlign: "left", fontWeight: 650, padding: "6px 0" }}>Plot-level calibration (weighed harvests only)</caption>
              <thead><tr><th scope="col">Stage</th><th scope="col" className="r">Stated level</th><th scope="col" className="r">Observed share below</th>
                <th scope="col" className="r">Members with no history: observed</th></tr></thead>
              <tbody>
                {d.member_calibration.filter((c) => !c.new_members).map((c, i) => {
                  const nw = d.member_calibration.find((x) => x.new_members && x.stage === c.stage && x.tau === c.tau);
                  return (
                    <tr key={i}><td>{c.stage}</td><td className="r tnum">{pct(c.tau)}</td><td className="r tnum">{pct(c.observed, 1)} (n={c.n})</td>
                      <td className="r tnum">{nw ? `${pct(nw.observed, 1)} (n=${nw.n})` : "-"}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table className="table">
              <caption style={{ textAlign: "left", fontWeight: 650, padding: "6px 0" }}>Side-selling model check (share of members delivering, at the realised harvest price)</caption>
              <thead><tr><th scope="col">Season</th><th scope="col">Crop</th><th scope="col">Stage</th><th scope="col" className="r">Mandi vs FPO price</th>
                <th scope="col" className="r">Predicted</th><th scope="col" className="r">Actual</th></tr></thead>
              <tbody>
                {d.delivery_calibration.filter((c) => c.stage === "mid").map((c, i) => (
                  <tr key={i}><td>{c.year}</td><td>{c.crop}</td><td>{c.stage}</td><td className="r tnum">{pct(c.price_gap)}</td>
                    <td className="r tnum">{pct(c.predicted)}</td><td className="r tnum">{pct(c.actual)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table className="table">
              <caption style={{ textAlign: "left", fontWeight: 650, padding: "6px 0" }}>Every backtest row (tonnes of Grade A delivered)</caption>
              <thead><tr><th scope="col">Season</th><th scope="col">Crop</th><th scope="col">Stage</th><th scope="col" className="r">Safe (q10)</th>
                <th scope="col" className="r">q10 before widening</th><th scope="col" className="r">Independent q10</th><th scope="col" className="r">Median</th>
                <th scope="col" className="r">q90</th><th scope="col" className="r">Actual</th><th scope="col">Safe met</th></tr></thead>
              <tbody>
                {d.rows.map((r, i) => (
                  <tr key={i}><td>{r.year}</td><td>{r.crop}</td><td>{r.stage}</td><td className="r tnum">{t1(r.q10)}</td><td className="r tnum">{t1(r.q10_raw)}</td>
                    <td className="r tnum">{t1(r.q10_indep)}</td><td className="r tnum">{t1(r.q50)}</td><td className="r tnum">{t1(r.q90)}</td>
                    <td className="r tnum">{t1(r.actual)}</td><td>{r.actual >= r.q10 ? "yes" : "no"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Loadable>
  );
}
