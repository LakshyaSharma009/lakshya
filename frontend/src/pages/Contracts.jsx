import { useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { CROP_EMOJI, api, fmtDate, inr, pct, qs, t0, useApi } from "../lib.js";
import { Card, ErrorBox, Loader, PageHead, Seg, riskColor } from "../ui.jsx";

export default function Contracts({ meta, crop }) {
  const cm = meta.crops.find((c) => c.key === crop);
  const led = useApi(`/ledger${qs({ crop })}`);
  const all = useApi(`/contracts${qs({ crop })}`);
  const reload = () => { led.reload(); all.reload(); };
  const d = led.data;
  const optional = (all.data || []).filter((c) => c.kind === "optional");

  return (
    <div className="fade-in">
      <PageHead eyebrow={`${CROP_EMOJI[crop]} ${cm.name} · contract ledger`} title="Every promise, checked together"
        lede="Several buyers often want the same harvest. Lakshya allocates each simulated season's deliveries week by week: strict-grade contracts first, then A-or-B. The same tonne is never promised twice." />
      <ErrorBox error={led.error} />
      {!d ? <Loader /> : (
        <>
          <div className="grid g4">
            <Card>
              <div className="small muted">Chance every firm {cm.name.toLowerCase()} contract is met</div>
              <div className="big-check num" style={{ color: riskColor(1 - d.p_all_met) }}>{pct(d.p_all_met)}</div>
            </Card>
            <Card>
              <div className="small muted">Firm volume committed</div>
              <div className="big-check num">{t0(d.total_committed_t)}<span style={{ fontSize: 22 }}> t</span></div>
            </Card>
            <Card>
              <div className="small muted">Still safe to promise · Grade A</div>
              <div className="big-check num" style={{ color: "var(--forest-600)" }}>{t0(d.headroom.A.safe90)}<span style={{ fontSize: 22 }}> t</span></div>
              <div className="small muted">90% safe, after existing contracts</div>
            </Card>
            <Card>
              <div className="small muted">Still safe to promise · Grade A or B</div>
              <div className="big-check num" style={{ color: "var(--forest-600)" }}>{t0(d.headroom.AB.safe90)}<span style={{ fontSize: 22 }}> t</span></div>
              <div className="small muted">70% safe: {t0(d.headroom.AB.safe70)} t</div>
            </Card>
          </div>

          <Card className="mt16 flush">
            <table className="table">
              <thead><tr><th>Buyer</th><th>Grade</th><th>Window</th><th className="r">Volume</th><th className="r">Price</th><th className="r">Penalty / t</th><th style={{ width: 180 }}>Chance met</th><th className="r">Expected penalty</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.contracts.length === 0 && <tr><td colSpan={10} className="muted" style={{ textAlign: "center", padding: 30 }}>No firm contracts yet for {cm.name.toLowerCase()}.</td></tr>}
                {d.contracts.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.buyer}</b></td>
                    <td>{c.grade_rule === "A" ? <span className="pill green">A only</span> : <span className="pill gray">A or B</span>}</td>
                    <td className="small">{c.window_start ? `${fmtDate(c.window_start)} – ${fmtDate(c.window_end)}` : "Whole season"}</td>
                    <td className="r num"><b>{t0(c.volume_t)} t</b></td>
                    <td className="r num">₹{c.price_per_kg}</td>
                    <td className="r num">{inr(c.penalty_per_tonne)}</td>
                    <td>
                      <div className="row"><div className="meter" style={{ flex: 1 }}><span style={{ width: `${c.p_met * 100}%`, background: riskColor(1 - c.p_met) }} /></div><b className="num small">{pct(c.p_met)}</b></div>
                    </td>
                    <td className="r num">{inr(c.expected_penalty)}</td>
                    <td><span className={`pill ${c.status === "signed" ? "dark" : "amber"}`}>{c.status}</span></td>
                    <td><button className="btn ghost sm" title="Remove" onClick={async () => { await api(`/contracts/${c.id}`, { method: "DELETE" }); reload(); }}><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {optional.length > 0 && (
            <Card className="mt16" title="Optional volumes" sub="Confirmed closer to harvest, when the forecast is tighter. No penalty if not confirmed.">
              <div className="row wrap">
                {optional.map((c) => (
                  <span key={c.id} className="pill gray" style={{ padding: "6px 12px", fontSize: 13 }}>
                    {c.buyer}: +{t0(c.volume_t)} t
                    <button className="btn ghost sm" style={{ padding: 2 }} onClick={async () => { await api(`/contracts/${c.id}`, { method: "DELETE" }); reload(); }}><Trash2 size={12} /></button>
                  </span>
                ))}
              </div>
            </Card>
          )}

          <AddContract crop={crop} cm={cm} onAdded={reload} />
          <div className="callout green mt16"><ShieldCheck size={16} /><div>Lakshya records decisions; it does not sign contracts. Status changes from <b>proposed</b> to <b>signed</b> only when the FPO board approves.</div></div>
        </>
      )}
    </div>
  );
}

function AddContract({ crop, cm, onAdded }) {
  const [f, setF] = useState({ buyer: "", grade_rule: "A", volume_t: 50, price_per_kg: cm.fpo_price + 1, penalty_per_tonne: 5000, window_start: "", window_end: "", status: "proposed" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    try {
      await api("/contracts", { method: "POST", body: { ...f, crop, kind: "firm", volume_t: +f.volume_t, price_per_kg: +f.price_per_kg, penalty_per_tonne: +f.penalty_per_tonne, window_start: f.window_start || null, window_end: f.window_end || null } });
      setF({ ...f, buyer: "" });
      onAdded();
    } catch (x) { setErr(x); }
  };
  return (
    <Card className="mt16" title="Test a new buyer request against the ledger" sub="Add it as proposed to see how it changes the chance of meeting everything">
      <form onSubmit={submit} className="grid" style={{ gridTemplateColumns: "2fr 1.2fr 1fr 1fr 1fr 1.3fr 1.3fr auto", gap: 10, alignItems: "end" }}>
        <div className="field"><label>Buyer</label><input className="input" required minLength={2} value={f.buyer} onChange={set("buyer")} placeholder="e.g. Annapoorna Kitchens" /></div>
        <div className="field"><label>Grade</label><Seg value={f.grade_rule} onChange={set("grade_rule")} options={[{ value: "A", label: "A" }, { value: "AB", label: "A/B" }]} /></div>
        <div className="field"><label>Tonnes</label><input className="input num" type="number" min={1} value={f.volume_t} onChange={set("volume_t")} /></div>
        <div className="field"><label>₹/kg</label><input className="input num" type="number" step="0.5" value={f.price_per_kg} onChange={set("price_per_kg")} /></div>
        <div className="field"><label>Penalty/t</label><input className="input num" type="number" step="500" value={f.penalty_per_tonne} onChange={set("penalty_per_tonne")} /></div>
        <div className="field"><label>From (optional)</label><input className="input" type="date" value={f.window_start} onChange={set("window_start")} /></div>
        <div className="field"><label>To</label><input className="input" type="date" value={f.window_end} onChange={set("window_end")} /></div>
        <button className="btn primary" type="submit"><Plus size={15} /> Add</button>
      </form>
      <ErrorBox error={err} />
    </Card>
  );
}
