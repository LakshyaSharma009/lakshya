import { useEffect, useMemo, useState } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip,
  XAxis, YAxis,
} from "recharts";
import { AlertTriangle, CheckCircle2, Gavel, IndianRupee, Scale, TrendingUp } from "lucide-react";
import { useT } from "../i18n.jsx";
import { CROP_EMOJI, api, expectedShortfall, fmtDate, inr, pct, probBelow, t0, t1, useApi, useDebounced } from "../lib.js";
import { Card, ChartTip, ErrorBox, Loader, PageHead, RiskPill, Seg, riskColor } from "../ui.jsx";

export default function Advisor({ meta, crop, go, params }) {
  const [tab, setTab] = useState(params.get("tab") === "price" ? "price" : "options");
  const { t } = useT();
  const cm = meta.crops.find((c) => c.key === crop);
  return (
    <div className="fade-in">
      <PageHead eyebrow={`${CROP_EMOJI[crop]} ${cm.name} · ${meta.stages.find((s) => s.key === cm.current_stage).label} forecast`}
        title={t("advisor")}
        lede="Each buyer request becomes a few clear options, each with its chance of falling short and its cost in rupees. Lakshya shows the trade-offs; the board decides."
        right={<Seg value={tab} onChange={setTab} options={[
          { value: "options", label: <><Scale size={14} /> Contract options</> },
          { value: "price", label: <><TrendingUp size={14} /> Side-selling & price</> }]} />} />
      {tab === "options" ? <Options meta={meta} crop={crop} cm={cm} go={go} /> : <PriceWhatIf crop={crop} cm={cm} />}
    </div>
  );
}

const DEFAULT_REQUEST = { tomato: 120, onion: 300, chilli: 40 };
const DEFAULT_WINDOWS = {
  tomato: ["2027-01-10", "2027-01-25"], onion: ["2027-03-05", "2027-03-31"], chilli: ["2027-01-01", "2027-01-31"],
};

function Options({ meta, crop, cm, go }) {
  const { t } = useT();
  const [buyer, setBuyer] = useState("FreshBasket Processing");
  const [requested, setRequested] = useState(DEFAULT_REQUEST[crop]);
  const [grade, setGrade] = useState("A");
  const [useWindow, setUseWindow] = useState(true);
  const [win, setWin] = useState(DEFAULT_WINDOWS[crop]);
  const [price, setPrice] = useState(cm.fpo_price + 1);
  const [penalty, setPenalty] = useState(6000);
  const [distress, setDistress] = useState(Math.round(cm.fpo_price * 0.45));
  const [sel, setSel] = useState("split");
  const [promise, setPromise] = useState(null);
  const [saved, setSaved] = useState(null);

  useEffect(() => { setWin(DEFAULT_WINDOWS[crop]); setPrice(+(cm.fpo_price + 1).toFixed(1)); setDistress(Math.round(cm.fpo_price * 0.45)); setRequested(DEFAULT_REQUEST[crop]); setPromise(null); }, [crop]);

  const body = useDebounced({
    crop, grade_rule: grade, window_start: useWindow ? win[0] : null, window_end: useWindow ? win[1] : null,
    price_per_kg: +price || 1, penalty_per_tonne: +penalty || 0, distress_price_per_kg: +distress || 0,
    requested_t: +requested || null,
  }, 350);
  const res = useApi("/advisor", [], { method: "POST", body });
  const d = res.data;
  const q = d?.distribution.quantiles;
  const opts = d?.options || [];
  const chosen = opts.find((o) => o.key === sel) || opts[0];
  const p = promise ?? (chosen ? chosen.volume_t : 0);

  const live = useMemo(() => {
    if (!q) return null;
    const short = probBelow(q, p);
    const es = expectedShortfall(q, p);
    return { short, es, penalty: es * (+penalty || 0) };
  }, [q, p, penalty]);

  const record = async () => {
    if (!chosen) return;
    const firm = chosen.firm_t ?? chosen.volume_t;
    const payload = {
      buyer, crop, grade_rule: grade, window_start: useWindow ? win[0] : null, window_end: useWindow ? win[1] : null,
      volume_t: firm, kind: "firm", price_per_kg: +price, penalty_per_tonne: +penalty, status: "signed",
    };
    await api("/contracts", { method: "POST", body: payload });
    if (chosen.optional_t) {
      await api("/contracts", { method: "POST", body: { ...payload, volume_t: chosen.optional_t, kind: "optional", status: "proposed" } });
    }
    setSaved(chosen);
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: "300px minmax(0,1fr)", alignItems: "start" }}>
      <Card title="Buyer request" sub="Terms come from the buyer's contract">
        <div className="grid" style={{ gap: 12 }}>
          <div className="field"><label>Buyer</label><input className="input" value={buyer} onChange={(e) => setBuyer(e.target.value)} /></div>
          <div className="field"><label>Volume the buyer asked for (t)</label><input className="input num" type="number" value={requested} onChange={(e) => setRequested(e.target.value)} /></div>
          <div className="field"><label>Grade accepted</label>
            <Seg value={grade} onChange={setGrade} options={[{ value: "A", label: "Grade A only" }, { value: "AB", label: "A or B" }]} /></div>
          <div className="field"><label>Delivery window</label>
            <Seg value={useWindow ? "w" : "all"} onChange={(v) => setUseWindow(v === "w")} options={[{ value: "w", label: "Fixed dates" }, { value: "all", label: t("fullSeason") }]} />
            {useWindow && <div className="row mt8">
              <input className="input" type="date" value={win[0]} onChange={(e) => setWin([e.target.value, win[1]])} />
              <input className="input" type="date" value={win[1]} onChange={(e) => setWin([win[0], e.target.value])} />
            </div>}
          </div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label>Price ₹/kg</label><input className="input num" type="number" step="0.5" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
            <div className="field" style={{ flex: 1 }}><label>Distress ₹/kg</label><input className="input num" type="number" step="0.5" value={distress} onChange={(e) => setDistress(e.target.value)} /></div>
          </div>
          <div className="field"><label>Penalty per tonne short (₹)</label><input className="input num" type="number" step="500" value={penalty} onChange={(e) => setPenalty(e.target.value)} /></div>
          <div className="small muted">Distress price: what unplanned surplus fetches if sold in a hurry.</div>
        </div>
      </Card>

      <div className="grid" style={{ gap: 18 }}>
        <ErrorBox error={res.error} />
        {d?.low_confidence && <div className="callout amber"><AlertTriangle size={16} /><div>{d.notes[0]}</div></div>}
        {!d ? <Card><Loader /></Card> : (
          <>
            <div className="options" style={{ opacity: res.loading ? 0.6 : 1, transition: "opacity .2s" }}>
              {opts.map((o) => (
                <div key={o.key} className={`option ${o.key === sel ? "sel" : ""}`} onClick={() => { setSel(o.key); setPromise(null); }}>
                  <div className="o-name">{o.name}{o.key === "split" && <span className="pill green">Flexible</span>}</div>
                  <div className="o-vol num">{o.key === "split" ? <>{t0(o.firm_t)}<small>t firm</small> <span style={{ fontSize: 20, color: "var(--ink-3)" }}>+{t0(o.optional_t)}</span></> : <>{t0(o.volume_t)}<small>t</small></>}</div>
                  <div className="o-desc">{o.description}</div>
                  <div>
                    <div className="o-kv"><span>Chance of falling short</span><b>{pct(o.p_shortfall)}</b></div>
                    <div className="meter mt8"><span style={{ width: `${Math.max(2, o.p_shortfall * 100)}%`, background: riskColor(o.p_shortfall) }} /></div>
                  </div>
                  <div className="o-kv"><span>Expected penalty</span><b>{inr(o.expected_penalty)}</b></div>
                  <div className="o-kv"><span>Bad-year penalty (1 in 10)</span><b>{inr(o.penalty_p90)}</b></div>
                  <div className="o-kv"><span>Expected revenue</span><b>{inr(o.expected_revenue)}</b></div>
                  <RiskPill p={o.p_shortfall} />
                </div>
              ))}
            </div>

            <Card title="What are the chances we have at least this much?"
              sub={`${grade === "A" ? "Grade A" : "Grade A+B"} tonnes delivered to the FPO${useWindow ? ` between ${fmtDate(win[0])} and ${fmtDate(win[1])}` : " over the season"}. ${meta.sims.toLocaleString("en-IN")} simulated seasons.`}>
              <Exceedance q={q} opts={opts} promise={p} requested={+requested} />
              <div className="grid g4 mt16" style={{ alignItems: "end" }}>
                <div className="span2">
                  <div className="row between small"><b>If we promise</b><span className="num" style={{ fontFamily: "var(--display)", fontSize: 26, fontWeight: 600 }}>{t0(p)} t</span></div>
                  <input type="range" min={0} max={Math.ceil(q[q.length - 1])} value={p} onChange={(e) => setPromise(+e.target.value)} />
                </div>
                <div><div className="small muted">Chance of falling short</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 26, fontWeight: 600, color: riskColor(live.short) }}>{pct(live.short)}</div></div>
                <div><div className="small muted">Expected penalty</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 26, fontWeight: 600 }}>{inr(live.penalty)}</div></div>
              </div>
            </Card>

            <div className="decision-bar">
              <Gavel size={20} color="#e9a43a" />
              <div className="grow">
                <div style={{ fontWeight: 700 }}>{saved ? `Recorded: ${saved.name} with ${buyer}` : `Board option selected: ${chosen?.name}`}</div>
                <div className="small" style={{ opacity: 0.75 }}>
                  {saved ? "Added to the contract ledger. Lakshya now tracks it against every other promise." :
                    "Lakshya never signs anything. Record the board's decision once it is taken."}
                </div>
              </div>
              {saved ? <button className="btn amber" onClick={() => go("contracts")}><CheckCircle2 size={16} /> View ledger</button>
                : <button className="btn amber" onClick={record}><Gavel size={16} /> Record board decision</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Exceedance({ q, opts, promise, requested }) {
  const n = q.length - 1;
  const xmax = Math.ceil(Math.max(q[Math.floor(n * 0.995)], requested || 0, promise) * 1.08);
  const data = q.map((x, i) => ({ x: +x.toFixed(1), p: 1 - i / n })).filter((d) => d.x <= xmax);
  const colors = { safe: "#2b7a55", balanced: "#e9a43a", aggressive: "#d0603f", requested: "#3a7ca5" };
  const pAt = probBelow(q, promise);
  return (
    <div style={{ height: 290 }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 18, right: 20, left: 0, bottom: 4 }}>
          <defs>
            <linearGradient id="exc" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2b7a55" stopOpacity={0.45} />
              <stop offset="100%" stopColor="#2b7a55" stopOpacity={0.04} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#ece5d5" vertical={false} />
          <XAxis dataKey="x" type="number" domain={[0, xmax]} tickLine={false} axisLine={false} tickFormatter={(v) => `${t0(v)} t`} allowDataOverflow />
          <YAxis dataKey="p" tickFormatter={(v) => `${Math.round(v * 100)}%`} tickLine={false} axisLine={false} width={44} domain={[0, 1]} />
          <Tooltip content={<ChartTip title={(d) => `At least ${t0(d.x)} t`} rows={(d) => [["Chance", pct(d.p)]]} />} />
          <Area dataKey="p" type="monotone" stroke="#123026" strokeWidth={2} fill="url(#exc)" isAnimationActive={false} />
          {opts.filter((o) => colors[o.key]).map((o, i) => (
            <ReferenceLine key={o.key} x={o.volume_t} stroke={colors[o.key]} strokeDasharray="4 3" strokeWidth={1.5}
              label={{ value: `${o.name} ${t0(o.volume_t)} t`, position: i % 2 ? "insideTopLeft" : "insideTopRight", fontSize: 11, fill: colors[o.key], fontWeight: 700, dy: i % 2 ? 22 : 0 }} />
          ))}
          <ReferenceDot x={promise} y={1 - pAt} r={7} fill="#e9a43a" stroke="#fff" strokeWidth={3} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function PriceWhatIf({ crop, cm }) {
  const [mandi, setMandi] = useState(null);
  const fc = useApi(`/forecast?crop=${crop}`);
  useEffect(() => { if (fc.data && mandi == null) setMandi(+(fc.data.price.observed || cm.fpo_price).toFixed(1)); }, [fc.data]);
  useEffect(() => setMandi(null), [crop]);
  const body = useDebounced(mandi ? { crop, mandi_price: mandi } : null, 300);
  const w = useApi(body ? "/whatif" : null, [], { method: "POST", body });
  const rows = w.data?.rows || [];
  const gap = mandi ? mandi / cm.fpo_price - 1 : 0;
  const base = rows[0];

  return (
    <div className="grid g-main" style={{ alignItems: "start" }}>
      <div className="grid" style={{ gap: 18 }}>
        <Card title="If the mandi price at harvest is…" sub="Members compare the trader's offer with the FPO price. Drag to see how many would still deliver.">
          <div className="row" style={{ gap: 28, alignItems: "flex-end" }}>
            <div>
              <div className="small muted">Mandi price</div>
              <div className="num" style={{ fontFamily: "var(--display)", fontSize: 44, fontWeight: 600, lineHeight: 1 }}>₹{t1(mandi)}<span style={{ fontSize: 16, color: "var(--ink-3)" }}>/kg</span></div>
            </div>
            <div>
              <div className="small muted">vs FPO ₹{t1(cm.fpo_price)}</div>
              <div className="num" style={{ fontFamily: "var(--display)", fontSize: 28, fontWeight: 600, color: gap > 0.12 ? "var(--clay-600)" : "var(--forest-600)" }}>{gap > 0 ? "+" : ""}{pct(gap)}</div>
            </div>
            {base && <div>
              <div className="small muted">Members expected to deliver</div>
              <div className="num" style={{ fontFamily: "var(--display)", fontSize: 28, fontWeight: 600 }}>{pct(base.avg_delivery_prob)}</div>
            </div>}
            {base && <div>
              <div className="small muted">90% safe promise</div>
              <div className="num" style={{ fontFamily: "var(--display)", fontSize: 28, fontWeight: 600 }}>{t0(base.safe90_t)} t</div>
            </div>}
          </div>
          <input className="mt16" type="range" min={+(cm.fpo_price * 0.6).toFixed(1)} max={+(cm.fpo_price * 2).toFixed(1)} step={0.1}
            value={mandi || cm.fpo_price} onChange={(e) => setMandi(+e.target.value)} />
          <div className="row between small muted"><span>₹{t1(cm.fpo_price * 0.6)}</span><span>FPO price ₹{t1(cm.fpo_price)}</span><span>₹{t1(cm.fpo_price * 2)}</span></div>
        </Card>

        <Card title="What a small price top-up buys" sub="Extra ₹/kg paid to members who deliver, against extra tonnes the board can safely promise">
          {!rows.length ? <Loader label="Re-simulating deliveries…" /> : (
            <>
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={rows.map((r) => ({ ...r, label: r.topup_per_kg ? `+₹${r.topup_per_kg}` : "No top-up" }))} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#ece5d5" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} />
                    <YAxis tickLine={false} axisLine={false} unit=" t" width={52} />
                    <Tooltip cursor={{ fill: "rgba(0,0,0,.03)" }} content={<ChartTip rows={(r) => [["90% safe", `${t0(r.safe90_t)} t`],
                      ["Delivery", pct(r.avg_delivery_prob)], ["Top-up cost", inr(r.expected_cost)]]} />} />
                    <Bar dataKey="safe90_t" radius={[6, 6, 0, 0]}>
                      {rows.map((r, i) => <Cell key={i} fill={i === 0 ? "#b9c9bf" : "#2b7a55"} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <table className="table mt12">
                <thead><tr><th>Top-up</th><th className="r">Members delivering</th><th className="r">90% safe</th><th className="r">Extra safe tonnes</th><th className="r">Expected cost</th><th className="r">Cost per extra tonne</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.topup_per_kg}>
                      <td><b>{r.topup_per_kg ? `₹${r.topup_per_kg}/kg` : "None"}</b></td>
                      <td className="r num">{pct(r.avg_delivery_prob)}</td>
                      <td className="r num">{t0(r.safe90_t)} t</td>
                      <td className="r num" style={{ color: "var(--forest-600)", fontWeight: 600 }}>{r.gain_safe90_t > 0.5 ? `+${t0(r.gain_safe90_t)} t` : "–"}</td>
                      <td className="r num">{inr(r.expected_cost)}</td>
                      <td className="r num">{r.gain_safe90_t > 0.5 ? inr(r.expected_cost / r.gain_safe90_t) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Card>
      </div>
      <Card title="Why members side-sell" sub="Learned from past seasons' delivery records">
        <div className="grid" style={{ gap: 14 }}>
          <Driver icon={<IndianRupee size={16} />} title="Mandi price above FPO price" body="The strongest driver. Every 10% gap in the trader's favour pulls a noticeable share of members away." />
          <Driver icon={<CheckCircle2 size={16} />} title="Past delivery record" body="Members who delivered reliably before tend to keep delivering." />
          <Driver icon={<AlertTriangle size={16} />} title="Slow payment last season" body="Long payment delays make members less likely to deliver next time. Paying within a week is a cheap way to protect supply." />
          <div className="callout green"><Scale size={16} /><div>Bad seasons are doubly risky: low yields push mandi prices up, and high prices pull members away. Lakshya simulates both together.</div></div>
        </div>
      </Card>
    </div>
  );
}

function Driver({ icon, title, body }) {
  return (
    <div className="row" style={{ alignItems: "flex-start" }}>
      <div className="alert-icon medium">{icon}</div>
      <div><div style={{ fontWeight: 650 }}>{title}</div><div className="small muted">{body}</div></div>
    </div>
  );
}
