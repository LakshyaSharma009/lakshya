import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { Link2, Lock, Printer } from "lucide-react";
import { CROP_EMOJI, fmtDate, pct, t0, useApi } from "../lib.js";
import { ChartTip, Loader, Seg } from "../ui.jsx";
import { Logo } from "../ui.jsx";

export default function Trust({ params }) {
  const [stage, setStage] = useState(params.get("stage") || "mid");
  const [copied, setCopied] = useState(false);
  const r = useApi(`/trust?stage=${stage}`);
  const d = r.data;
  const copy = () => {
    navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}#/trust?stage=${stage}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="fade-in">
      <div className="row between no-print" style={{ margin: "10px 0 18px" }}>
        <div>
          <div className="eyebrow">Shareable with buyers</div>
          <div className="small muted">Buyers see FPO-level totals only. No member data ever leaves the FPO.</div>
        </div>
        <div className="row">
          <Seg value={stage} onChange={setStage} options={[{ value: "sowing", label: "Promised at sowing" }, { value: "mid", label: "Mid-season" }, { value: "preharvest", label: "Before harvest" }]} />
          <button className="btn" onClick={copy}><Link2 size={15} /> {copied ? "Link copied" : "Copy link"}</button>
          <button className="btn primary" onClick={() => window.print()}><Printer size={15} /> Print / PDF</button>
        </div>
      </div>
      {!d ? <Loader /> : (
        <article className="report">
          <div className="row between" style={{ alignItems: "flex-start" }}>
            <div>
              <div className="row" style={{ gap: 10 }}>
                <div style={{ background: "var(--forest-800)", borderRadius: 12, padding: 4, display: "grid" }}><Logo size={34} /></div>
                <div className="eyebrow">Lakshya supply track record</div>
              </div>
              <h2>{d.fpo}</h2>
              <div className="muted">Grade A supply promises made {d.stage_label.toLowerCase()}, and what was actually delivered · generated {fmtDate(d.generated, { day: "numeric", month: "long", year: "numeric" })}</div>
            </div>
            <div className="seal"><div><b>{pct(d.hit_rate)}</b>PROMISES<br />KEPT</div></div>
          </div>

          <div className="grid g4 mt24">
            <div className="stat"><div className="s-label">Seasons on record</div><div className="s-value num">{d.n}</div><div className="s-foot">tomato and onion</div></div>
            <div className="stat"><div className="s-label">“90% safe” promises kept</div><div className="s-value num">{d.met}<small>of {d.n}</small></div><div className="s-foot">stated rate: 9 in 10</div></div>
            <div className="stat"><div className="s-label">Total promised</div><div className="s-value num">{t0(d.total_promised)}<small>t</small></div></div>
            <div className="stat"><div className="s-label">Total delivered</div><div className="s-value num">{t0(d.total_delivered)}<small>t</small></div><div className="s-foot">{pct(d.total_delivered / d.total_promised - 1)} above promises</div></div>
          </div>

          <div style={{ height: 300 }} className="mt24">
            <ResponsiveContainer>
              <ComposedChart data={d.rows.map((x) => ({ ...x, name: `${x.crop === "tomato" ? "🍅" : "🧅"} ${x.year}` }))} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#ece5d5" />
                <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} unit=" t" width={52} />
                <Tooltip cursor={{ fill: "rgba(0,0,0,.03)" }} content={<ChartTip title={(p) => `${p.crop} · Rabi ${p.year}`} rows={(p) => [["Promised (90% safe)", `${t0(p.promised_90)} t`], ["Delivered", `${t0(p.actual)} t`], ["Result", p.met ? "Kept" : "Missed"]]} />} />
                <Bar dataKey="promised_90" name="Promised (90% safe)" fill="#d6ccb6" radius={[4, 4, 0, 0]} barSize={14} />
                <Bar dataKey="actual" name="Delivered" radius={[4, 4, 0, 0]} barSize={14} fill="#2b7a55"
                  shape={(p) => <rect x={p.x} y={p.y} width={p.width} height={p.height} rx={4} fill={p.payload.met ? "#2b7a55" : "#d0603f"} />} />
                <Legend verticalAlign="top" height={30} wrapperStyle={{ fontSize: 12 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <table className="table mt16">
            <thead><tr><th>Season</th><th>Crop</th><th className="r">Promised (90% safe)</th><th className="r">Delivered</th><th>Result</th></tr></thead>
            <tbody>
              {d.rows.map((x) => (
                <tr key={x.year + x.crop}>
                  <td>Rabi {x.year}</td><td>{CROP_EMOJI[x.crop]} {x.crop}</td>
                  <td className="r num">{t0(x.promised_90)} t</td><td className="r num"><b>{t0(x.actual)} t</b></td>
                  <td>{x.met ? <span className="pill green">Kept</span> : <span className="pill red">Missed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="divider" />
          <div className="grid g2 small muted" style={{ gap: 24 }}>
            <div><b style={{ color: "var(--ink)" }}>How to read this.</b> A “90% safe” promise should be met in about 9 of 10 seasons; an occasional miss is expected and honest. Each season was forecast using only information available at that point.</div>
            <div><Lock size={12} style={{ verticalAlign: -1 }} /> <b style={{ color: "var(--ink)" }}>Privacy.</b> This report contains only FPO-level totals. Member-level records stay with the FPO and are used only with member consent.</div>
          </div>
        </article>
      )}
    </div>
  );
}
