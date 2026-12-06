import { useEffect, useState } from "react";
import { ChevronRight, Eye, RotateCcw, XCircle, CheckCircle2, Zap } from "lucide-react";
import { CROP_EMOJI, fmtDate, pct, qs, t0, useApi } from "../lib.js";
import { Card, ErrorBox, Loader, PageHead, Seg } from "../ui.jsx";

const NOTABLE = { "tomato-2019": "Price spike", "onion-2023": "Side-selling", "onion-2021": "Side-selling", "tomato-2022": "Bumper year" };

export default function Replay({ crop: globalCrop }) {
  const [crop, setCrop] = useState(globalCrop === "onion" ? "onion" : "tomato");
  const [year, setYear] = useState(2019);
  const [step, setStep] = useState(0);
  const r = useApi(`/replay${qs({ crop, year })}`);
  useEffect(() => setStep(0), [crop, year]);
  const d = r.data;
  const revealed = step >= 3;

  return (
    <div className="fade-in">
      <PageHead eyebrow="Season replay" title="Relive a past season, one stage at a time"
        lede="Lakshya is re-run as if it were that season, using only data available at each stage and models trained only on earlier seasons. Watch the range tighten, then see what really happened."
        right={<Seg value={crop} onChange={setCrop} options={["tomato", "onion"].map((c) => ({ value: c, label: `${CROP_EMOJI[c]} ${c[0].toUpperCase() + c.slice(1)}` }))} />} />
      <Card>
        <div className="row wrap between">
          <div className="year-chips">
            {(d?.years || [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]).map((y) => (
              <button key={y} className={`chip ${y === year ? "on" : ""} ${NOTABLE[`${crop}-${y}`] ? "flag" : ""}`} onClick={() => setYear(y)}>
                {y}{NOTABLE[`${crop}-${y}`] && <span style={{ marginLeft: 6, opacity: 0.8 }}>· {NOTABLE[`${crop}-${y}`]}</span>}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="btn sm" onClick={() => setStep(0)}><RotateCcw size={14} /> Restart</button>
            {!revealed ? (
              <button className="btn primary" onClick={() => setStep(step + 1)}>
                {step < 2 ? <>Next stage <ChevronRight size={15} /></> : <><Eye size={15} /> Reveal what happened</>}
              </button>
            ) : <span className="pill dark">Season complete</span>}
          </div>
        </div>
      </Card>
      <ErrorBox error={r.error} />
      {!d ? <Loader label="Replaying…" /> : <ReplayBody d={d} step={step} revealed={revealed} crop={crop} />}
    </div>
  );
}

function ReplayBody({ d, step, revealed, crop }) {
  const max = Math.max(...d.stages.map((s) => s.q90), d.actual) * 1.08;
  const x = (v) => `${(v / max) * 100}%`;
  const lastShown = d.stages[Math.min(step, 2)];
  const met = d.actual >= lastShown.q10;
  return (
    <div className="grid g-main mt16" style={{ alignItems: "start" }}>
      <Card title={`${CROP_EMOJI[crop]} ${d.crop[0].toUpperCase() + d.crop.slice(1)} · Rabi ${d.year}`} sub={`${d.members} members · Grade A tonnes delivered to the FPO`}
        right={<span className="legend"><span><i style={{ background: "rgba(43,122,85,.25)" }} />80% range</span><span><i style={{ background: "var(--amber-500)" }} />90% safe</span>{revealed && <span><i style={{ background: "var(--clay-500)" }} />Actual</span>}</span>}>
        {d.stages.map((s, i) => (
          <div key={s.stage} className="replay-stage" style={{ opacity: i <= step ? 1 : 0.25, transition: "opacity .5s" }}>
            <div>
              <div style={{ fontWeight: 700 }}>{s.label}</div>
              <div className="small muted">{fmtDate(s.date, { day: "numeric", month: "short", year: "numeric" })}</div>
              {i <= step && <div className="small mt8"><b className="num">{t0(s.q10)} t</b> <span className="muted">safe · range {t0(s.q10)}–{t0(s.q90)}</span></div>}
            </div>
            <div className="replay-track">
              <div className="axis" />
              {i <= step && <>
                <div className="r80" style={{ left: x(s.q10), width: `calc(${x(s.q90 - s.q10)})` }} />
                <div className="r40" style={{ left: x(s.q30), width: `calc(${x(s.q70 - s.q30)})` }} />
                <div className="safe" style={{ left: x(s.q10) }}><span>{t0(s.q10)} t</span></div>
                {revealed && <div className="actual" style={{ left: x(d.actual) }}>{i === 2 && <span>Actual {t0(d.actual)} t</span>}</div>}
              </>}
            </div>
          </div>
        ))}
        <div className="row between small muted mt8"><span>0 t</span><span>{t0(max / 2)} t</span><span>{t0(max)} t</span></div>
      </Card>

      <div className="grid" style={{ gap: 18 }}>
        <Card title={revealed ? "What happened" : `New information at: ${lastShown.label}`}>
          {!revealed ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {lastShown.sources.map((s) => <li key={s} className="small" style={{ marginBottom: 6 }}>{s}</li>)}
            </ul>
          ) : (
            <div className="fade-in">
              <div className="row" style={{ alignItems: "flex-start" }}>
                {met ? <CheckCircle2 size={30} color="var(--forest-500)" /> : <XCircle size={30} color="var(--clay-500)" />}
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{met ? "The 90% safe promise was kept" : "This was the 1-in-10 season"}</div>
                  <div className="small muted">Delivered {t0(d.actual)} t of Grade A against a pre-harvest safe promise of {t0(lastShown.q10)} t.</div>
                </div>
              </div>
              <div className="divider" />
              <div className="grid g2" style={{ gap: 12 }}>
                <div><div className="small muted">Total harvest</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 22, fontWeight: 600 }}>{t0(d.produced_actual)} t</div></div>
                <div><div className="small muted">Members who delivered</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 22, fontWeight: 600 }}>{pct(d.delivered_share)}</div></div>
              </div>
              {!met && <div className="callout amber mt12"><Zap size={16} /><div>
                A safe promise is safe 9 times in 10, not always. Misses like this are why Lakshya checks itself on past seasons
                and widens its ranges if misses happen more often than they should.</div></div>}
            </div>
          )}
        </Card>
        <Card title="Why not just add up plot forecasts?" sub="The naive approach treats every farm as independent">
          {d.stages.slice(0, step + 1).map((s) => (
            <div key={s.stage} className="row between small" style={{ padding: "6px 0", borderBottom: "1px dashed var(--line)" }}>
              <span>{s.label}</span>
              <span>naive safe <b className="num" style={{ color: "var(--clay-600)" }}>{t0(s.q10_indep)} t</b> vs Lakshya <b className="num" style={{ color: "var(--forest-600)" }}>{t0(s.q10)} t</b></span>
            </div>
          ))}
          <div className="small muted mt12">Rain, pests and price spikes hit every farm in the area together. Ignoring that makes the FPO look safer than it is, and the board over-promises.</div>
        </Card>
      </div>
    </div>
  );
}
