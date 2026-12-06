import { useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis, ZAxis,
} from "recharts";
import { CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import { CROP_EMOJI, pct, t0, useApi } from "../lib.js";
import { Card, ChartTip, Loader, PageHead, Seg } from "../ui.jsx";

const LABEL = { sowing: "At sowing", mid: "Mid-season", preharvest: "Before harvest" };
const COLORS = { sowing: "#8fc2a3", mid: "#2b7a55", preharvest: "#123026" };

/** P(X >= k) for X ~ Binomial(n, p). */
function binomTail(k, n, p) {
  let s = 0;
  for (let i = k; i <= n; i++) {
    let c = 1;
    for (let j = 0; j < i; j++) c = (c * (n - j)) / (j + 1);
    s += c * p ** i * (1 - p) ** (n - i);
  }
  return s;
}

export default function Honesty() {
  const h = useApi("/honesty");
  const [stage, setStage] = useState("mid");
  if (!h.data) return <Loader label="Loading backtest…" />;
  const d = h.data;
  const rows = d.rows.filter((r) => r.stage === stage).sort((a, b) => a.year - b.year || a.crop.localeCompare(b.crop));

  return (
    <div className="fade-in">
      <PageHead eyebrow="Honesty check" title={<>When Lakshya says “90% sure”, is it?</>}
        lede={`Every past season from ${Math.min(...d.rows.map((r) => r.year))} was replayed with models trained only on earlier seasons. A confidence level is only useful if it comes true about as often as it claims.`} />

      <div className="grid g3">
        {d.summary.map((s) => {
          const misses = Math.round((1 - s.hit90) * s.n);
          const tail = binomTail(misses, s.n, 0.1);
          const k = d.final_widen[s.stage];
          const ok = k <= 1.001;
          return (
            <Card key={s.stage}>
              <div className="row between"><b>{LABEL[s.stage]}</b>{ok ? <span className="pill green"><ShieldCheck size={12} /> Honest</span> : <span className="pill amber"><ShieldAlert size={12} /> Widening</span>}</div>
              <div className="row mt12" style={{ alignItems: "flex-end", gap: 10 }}>
                <div className="big-check num">{s.n - misses}<span style={{ fontSize: 26, color: "var(--ink-3)" }}>/{s.n}</span></div>
                <div className="small muted" style={{ paddingBottom: 8 }}>“90% safe” promises kept<br /><b style={{ color: "var(--ink)" }}>{pct(s.hit90)}</b> vs 90% stated</div>
              </div>
              <div className="divider" />
              <div className="grid g3 small" style={{ gap: 6 }}>
                <div><div className="muted">70% safe kept</div><b className="num">{pct(s.hit70)}</b></div>
                <div><div className="muted">Median error</div><b className="num">{pct(s.wape_median)}</b></div>
                <div><div className="muted">Naive sum kept</div><b className="num" style={{ color: "var(--clay-600)" }}>{pct(s.hit90_indep)}</b></div>
              </div>
              <div className="small muted mt12">
                {`${misses} miss${misses === 1 ? "" : "es"} of the 90% promise in ${s.n} seasons: ${tail >= 0.2 ? "within" : "more than"} what an honest forecast produces (p = ${tail.toFixed(2)}). `}
                {ok ? "No widening needed." : `Past promises ran slightly overconfident, so future ranges are widened ×${k.toFixed(2)}.`}
              </div>
            </Card>
          );
        })}
      </div>

      <div className="grid g2 mt16">
        <Card title="Plot-level calibration" sub="For every member plot in every backtested season: how often the real yield fell below each stated quantile. On the diagonal = honest.">
          <Calibration data={d.member_calibration} />
        </Card>
        <Card title="FPO-level promises: Lakshya vs adding up plots" sub="Share of past seasons where the 90%-safe volume was actually delivered">
          <Coverage summary={d.summary} />
        </Card>
      </div>

      <div className="grid g2 mt16">
        <Card title="Side-selling model check" sub="Predicted vs actual share of members delivering, each past season, at the real harvest price">
          <DeliveryCal data={d.delivery_calibration.filter((r) => r.stage === "preharvest")} />
        </Card>
        <Card title="How automatic widening works" sub="Ranges only ever get wider, never narrower">
          <ol className="small" style={{ paddingLeft: 18, margin: 0, lineHeight: 1.7 }}>
            <li>After each season, Lakshya counts how often its 90% and 70% promises were missed.</li>
            <li>If misses are <b>statistically more frequent</b> than stated (binomial test), it computes the smallest stretch factor that would have kept past promises.</li>
            <li>Future ranges are stretched by that factor. The factor for season <i>Y</i> uses only seasons before <i>Y</i>, so the numbers above are honest out-of-sample results.</li>
            <li>Members with no history, or with incomplete records, get their own (wider) calibration, so missing data makes ranges wider, never narrower.</li>
          </ol>
          <div className="row wrap mt16">
            {Object.entries(d.final_widen).map(([s, k]) => <span key={s} className="pill gray">{LABEL[s]}: ×{k.toFixed(2)}</span>)}
          </div>
        </Card>
      </div>

      <Card className="mt16 flush">
        <div className="row between" style={{ padding: "16px 20px 12px" }}>
          <div><h3 className="card-title">Backtest ledger</h3><div className="card-sub">Grade A tonnes delivered to the FPO vs what Lakshya said, season by season</div></div>
          <Seg value={stage} onChange={setStage} options={Object.entries(LABEL).map(([value, label]) => ({ value, label }))} />
        </div>
        <table className="table">
          <thead><tr><th>Season</th><th>Crop</th><th className="r">90% safe</th><th className="r">70% safe</th><th className="r">Most likely</th><th className="r">Actual</th><th className="r">Naive safe</th><th>Result</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.year + r.crop}>
                <td><b>Rabi {r.year}</b></td>
                <td>{CROP_EMOJI[r.crop]} {r.crop}</td>
                <td className="r num">{t0(r.q10)} t</td>
                <td className="r num">{t0(r.q30)} t</td>
                <td className="r num">{t0(r.q50)} t</td>
                <td className="r num"><b>{t0(r.actual)} t</b></td>
                <td className="r num muted">{t0(r.q10_indep)} t</td>
                <td>{r.actual >= r.q10 ? <span className="pill green"><CheckCircle2 size={12} /> Kept</span> : <span className="pill red">Missed</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Calibration({ data }) {
  const series = useMemo(() => {
    const taus = [...new Set(data.map((d) => d.tau))].sort();
    return taus.map((tau) => {
      const row = { tau, ideal: tau };
      for (const d of data.filter((x) => x.tau === tau)) row[d.new_members ? `new_${d.stage}` : d.stage] = d.observed;
      return row;
    });
  }, [data]);
  return (
    <div style={{ height: 300 }}>
      <ResponsiveContainer>
        <LineChart data={series} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
          <CartesianGrid stroke="#ece5d5" />
          <XAxis dataKey="tau" type="number" domain={[0, 1]} tickFormatter={(v) => `${v * 100}%`} tickLine={false} label={{ value: "Stated probability", position: "insideBottom", offset: -6, fontSize: 11, fill: "#7d8a82" }} />
          <YAxis domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} tickLine={false} width={44} />
          <Tooltip content={<ChartTip title={(p) => `Stated ${pct(p.tau)}`} rows={(p) => Object.entries(LABEL).filter(([k]) => p[k] != null).map(([k, l]) => [l, pct(p[k], 1)]).concat(p.new_mid != null ? [["New members (mid)", pct(p.new_mid, 1)]] : [])} />} />
          <Line dataKey="ideal" stroke="#d6ccb6" strokeDasharray="5 5" dot={false} name="Perfect honesty" />
          {Object.keys(LABEL).map((s) => <Line key={s} dataKey={s} stroke={COLORS[s]} strokeWidth={2.2} dot={{ r: 3 }} name={LABEL[s]} />)}
          <Line dataKey="new_mid" stroke="#e9a43a" strokeWidth={2} strokeDasharray="3 3" dot={{ r: 3 }} name="New members (mid)" />
          <Legend verticalAlign="top" height={28} iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Coverage({ summary }) {
  const data = summary.map((s) => ({ name: LABEL[s.stage], Lakshya: s.hit90, "Naive sum of plots": s.hit90_indep }));
  return (
    <div style={{ height: 300 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }} barGap={6}>
          <CartesianGrid vertical={false} stroke="#ece5d5" />
          <XAxis dataKey="name" tickLine={false} axisLine={false} />
          <YAxis domain={[0.5, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} tickLine={false} axisLine={false} width={44} />
          <Tooltip cursor={{ fill: "rgba(0,0,0,.03)" }} content={<ChartTip rows={(p) => [["Lakshya", pct(p.Lakshya)], ["Naive sum", pct(p["Naive sum of plots"])]]} />} />
          <ReferenceLine y={0.9} stroke="#e9a43a" strokeDasharray="5 4" label={{ value: "90% target", position: "insideTopLeft", fontSize: 11, fill: "#8a5a10" }} />
          <Bar dataKey="Lakshya" fill="#2b7a55" radius={[6, 6, 0, 0]} barSize={34} />
          <Bar dataKey="Naive sum of plots" fill="#d0603f" radius={[6, 6, 0, 0]} barSize={34} />
          <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 12 }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function DeliveryCal({ data }) {
  const pts = data.map((r) => ({ ...r, label: `${r.crop} ${r.year}` }));
  return (
    <div style={{ height: 280 }}>
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
          <CartesianGrid stroke="#ece5d5" />
          <XAxis dataKey="predicted" type="number" domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} name="Predicted" label={{ value: "Predicted", position: "insideBottom", offset: -6, fontSize: 11, fill: "#7d8a82" }} />
          <YAxis dataKey="actual" type="number" domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={44} name="Actual" />
          <ZAxis range={[90, 90]} />
          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke="#d6ccb6" strokeDasharray="5 5" />
          <Tooltip content={<ChartTip title={(p) => `${CROP_EMOJI[p.crop]} ${p.label}`} rows={(p) => [["Predicted", pct(p.predicted)], ["Actual", pct(p.actual)], ["Mandi vs FPO", `${p.price_gap > 0 ? "+" : ""}${pct(p.price_gap)}`]]} />} />
          <Scatter data={pts} fill="#2b7a55" />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
