import { useMemo, useState } from "react";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer,
  Scatter, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  AlertOctagon, AlertTriangle, ArrowRight, Check, CircleDot, Info, Landmark, Sprout, Users,
} from "lucide-react";
import { useT } from "../i18n.jsx";
import { CROP_EMOJI, STAGE_ORDER, fmtDate, inr, pct, qs, t0, t1, useApi } from "../lib.js";
import { Card, ChartTip, ErrorBox, Loader, Seg } from "../ui.jsx";

export default function Overview({ meta, crop, setCrop, go, alerts }) {
  const { t, lang } = useT();
  const cm = meta.crops.find((c) => c.key === crop);
  const [grade, setGrade] = useState("A");
  const [stage, setStage] = useState(null);
  const st = stage && cm.stages.includes(stage) ? stage : cm.current_stage;
  const f = useApi(`/forecast${qs({ crop, stage: st, grade_rule: grade })}`);
  const contracts = useApi(`/contracts${qs({ crop })}`);
  const prices = useApi(`/prices${qs({ crop })}`);
  const d = f.data;

  return (
    <div className="fade-in">
      <Hero meta={meta} cm={cm} d={d} st={st} grade={grade} setGrade={setGrade} setStage={setStage} go={go} />
      <ErrorBox error={f.error} />
      {!d ? <Loader /> : (
        <>
          {d.notes.length > 0 && (
            <div className="grid mt16" style={{ gap: 10 }}>
              {d.notes.map((n) => (
                <div key={n} className={`callout ${d.low_confidence ? "amber" : "green"}`}>
                  {d.low_confidence ? <AlertTriangle size={16} /> : <Info size={16} />}<div>{n}</div>
                </div>
              ))}
            </div>
          )}

          <Breakdown d={d} grade={grade} />

          <div className="grid g-main mt16">
            <Card title={t("narrowing")} sub="Range of Grade-A tonnes the FPO will receive, at each stage of information"
              right={<span className="legend"><span><i style={{ background: "rgba(43,122,85,.25)" }} />80% range</span>
                <span><i style={{ background: "rgba(43,122,85,.6)" }} />40% range</span>
                <span><i style={{ background: "var(--amber-500)" }} />90% safe</span></span>}>
              <FanChart d={d} cm={cm} />
            </Card>
            <AlertsCard alerts={alerts} go={go} />
          </div>

          <div className="grid g2 mt16">
            <Card title={t("weekly")} sub={`Delivered ${grade === "A" ? "Grade A" : "Grade A+B"} tonnes per week. Shaded: buyer delivery windows`}>
              <WeeklyChart d={d} contracts={contracts.data || []} />
            </Card>
            <Card title={t("price")} sub="Weekly modal price at the local mandi (Agmarknet-style), ₹/kg"
              right={<button className="btn sm" onClick={() => go("advisor", { tab: "price" })}>Price what-if <ArrowRight size={14} /></button>}>
              <PriceChart data={prices.data} d={d} today={meta.today} />
            </Card>
          </div>

          <div className="grid g3 mt16">
            {meta.crops.map((c) => <CropCard key={c.key} c={c} sel={c.key === crop} onClick={() => setCrop(c.key)} lang={lang} />)}
          </div>
        </>
      )}
    </div>
  );
}

function Hero({ meta, cm, d, st, grade, setGrade, setStage, go }) {
  const { t, lang } = useT();
  const lv = d?.levels;
  const cropName = lang === "kn" ? cm.name_kn : cm.name;
  return (
    <section className="hero">
      <div className="row wrap" style={{ alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 300 }}>
          <div className="eyebrow">{CROP_EMOJI[cm.key]} {cropName} · {grade === "A" ? t("gradeA") : t("gradeAB")} · {t("fullSeason")}</div>
          <div className="hero-q">{t("heroQ")}</div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Seg dark value={grade} onChange={setGrade}
            options={[{ value: "A", label: t("gradeA") }, { value: "AB", label: "A + B" }]} />
          <Seg dark value={st} onChange={setStage}
            options={STAGE_ORDER.map((s) => ({
              value: s, label: meta.stages.find((x) => x.key === s).label, disabled: !cm.stages.includes(s),
              title: cm.stages.includes(s) ? "" : "Not reached yet this season",
            }))} />
        </div>
      </div>
      <div className="promise-row">
        <div className="promise primary">
          <div className="p-label"><Check size={14} /> {t("safe90")}</div>
          <div className="p-value num">{lv ? t0(lv.safe90) : "…"}<small>{t("tonnes")}</small></div>
          <div className="p-note">Met in 9 of 10 simulated seasons</div>
        </div>
        <div className="promise">
          <div className="p-label">{t("safe70")}</div>
          <div className="p-value num">{lv ? t0(lv.safe70) : "…"}<small>{t("tonnes")}</small></div>
          <div className="p-note">Met in 7 of 10 seasons</div>
        </div>
        <div className="promise">
          <div className="p-label">{t("likely")}</div>
          <div className="p-value num">{lv ? t0(lv.likely) : "…"}<small>{t("tonnes")}</small></div>
          <div className="p-note">A coin flip: half the time less</div>
        </div>
      </div>
      <div className="hero-foot">
        <span><Users size={14} style={{ verticalAlign: -2 }} /> <b>{d ? d.plots : cm.plots}</b> {t("plots")} · <b>{t1(cm.area_acres)}</b> {t("acres")}</span>
        {d && <span><Sprout size={14} style={{ verticalAlign: -2 }} /> Harvest <b>{t0(d.produced.q10)}–{t0(d.produced.q90)} t</b></span>}
        {d && <span><Landmark size={14} style={{ verticalAlign: -2 }} /> FPO price <b>₹{t1(d.price.fpo)}/kg</b></span>}
        {d && <span>{d.sims.toLocaleString("en-IN")} simulated seasons</span>}
        <span className="spacer" />
        <button className="btn amber sm" onClick={() => go("advisor")}>Open decision room <ArrowRight size={14} /></button>
        <span className="board-stamp">⚖ {t("finalDecision")}</span>
      </div>
      <div className="divider" style={{ background: "rgba(255,255,255,.1)" }} />
      <div className="timeline">
        {STAGE_ORDER.map((s) => {
          const idx = STAGE_ORDER.indexOf(s), cur = STAGE_ORDER.indexOf(cm.current_stage);
          const cls = idx < cur ? "done" : idx === cur ? "now" : "";
          return (
            <div key={s} className={`tl-step ${cls}`}>
              <div className="tl-dot">{idx < cur ? <Check size={15} /> : <CircleDot size={15} />}</div>
              <div className="tl-name">{meta.stages[idx].label}{s === st && <span className="pill dark" style={{ marginLeft: 8 }}>viewing</span>}</div>
              <div className="tl-date">{fmtDate(cm.stage_dates[s])} · {meta.stages[idx].sources.slice(0, 2).join(", ")}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Breakdown({ d, grade }) {
  const steps = [
    { label: "Harvest (all grades)", v: d.produced.q50, note: "Median of member plot ranges" },
    { label: grade === "A" ? "Meets Grade A" : "Meets Grade A/B", v: d.produced.q50 * d.grade_share, note: `≈${pct(d.grade_share)} of the harvest makes the grade` },
    { label: "Delivered to FPO", v: d.levels.likely, note: `${pct(d.delivery.avg_prob)} of members expected to deliver at the forecast harvest price (₹${t1(d.price.expected_harvest)}/kg)` },
    { label: "Shared-shock margin", v: d.levels.likely - d.levels.safe90, note: "Rain, pests and price spikes hit everyone together", neg: true },
    { label: "Safe to promise (90%)", v: d.levels.safe90, note: "What the board can sign today", hl: true },
  ];
  const max = d.produced.q50 || 1;
  return (
    <Card className="mt16" title="How the number is built" sub="From member plots to one honest promise. Every step carries its own uncertainty">
      <div className="grid" style={{ gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: 12 }}>
        {steps.map((s, i) => (
          <div key={s.label} style={{ position: "relative" }}>
            <div className="small muted" style={{ fontWeight: 600 }}>{i + 1}. {s.label}</div>
            <div className="num" style={{ fontFamily: "var(--display)", fontSize: 26, fontWeight: 600, color: s.hl ? "var(--forest-600)" : s.neg ? "var(--clay-600)" : "var(--ink)" }}>
              {`${s.neg ? "−" : ""}${t0(s.v)} t`}
            </div>
            <div className="meter mt8"><span style={{ width: `${Math.min(100, (s.v / max) * 100)}%`, background: s.hl ? "var(--amber-500)" : s.neg ? "var(--clay-500)" : "var(--forest-500)" }} /></div>
            <div className="small muted mt8">{s.note}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function FanChart({ d, cm }) {
  const data = STAGE_ORDER.map((s) => {
    const f = d.fan.find((x) => x.stage === s);
    const label = { sowing: "At sowing", mid: "Mid-season", preharvest: "Before harvest" }[s];
    return f ? { name: label, r80: [f.q10, f.q90], r40: [f.q30, f.q70], q50: f.q50, safe: f.q10, ...f }
      : { name: label, pending: true };
  });
  const maxY = Math.max(...d.fan.map((f) => f.q95)) * 1.05;
  return (
    <div style={{ height: 300 }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }} barGap={-56}>
          <CartesianGrid vertical={false} stroke="#ece5d5" />
          <XAxis dataKey="name" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} domain={[0, Math.ceil(maxY / 50) * 50]} unit=" t" width={56} />
          <Tooltip cursor={{ fill: "rgba(0,0,0,.03)" }} content={<ChartTip rows={(p) => p.pending ? [["Status", "data not in yet"]] : [
            ["90% safe", `${t0(p.q10)} t`], ["70% safe", `${t0(p.q30)} t`], ["Most likely", `${t0(p.q50)} t`],
            ["10% chance above", `${t0(p.q90)} t`]]} />} />
          <Bar dataKey="r80" barSize={56} fill="rgba(43,122,85,.22)" radius={8} isAnimationActive />
          <Bar dataKey="r40" barSize={56} fill="rgba(43,122,85,.55)" radius={6} />
          <Scatter dataKey="q50" fill="#123026" shape={(p) => p.payload.pending ? null : <rect x={p.cx - 28} y={p.cy - 1.5} width={56} height={3} fill="#123026" rx={1} />} />
          <Scatter dataKey="safe" shape={(p) => p.payload.pending ? null : (
            <g><rect x={p.cx - 34} y={p.cy - 2} width={68} height={4} fill="#e9a43a" rx={2} />
              <text x={p.cx + 40} y={p.cy + 4} fontSize={12} fontWeight={700} fill="#8a5a10">{t0(p.payload.safe)} t</text></g>
          )} />
        </ComposedChart>
      </ResponsiveContainer>
      {cm.stages.length < 3 && <div className="small muted" style={{ textAlign: "center", marginTop: -6 }}>Later stages fill in as rainfall, satellite, field checks and mandi prices arrive.</div>}
    </div>
  );
}

function AlertsCard({ alerts, go }) {
  const { t } = useT();
  const icon = { high: AlertOctagon, medium: AlertTriangle, low: Info };
  const target = { whatif: ["advisor", { tab: "price" }], advisor: ["advisor"], contracts: ["contracts"], visits: ["field"], outlook: ["overview"] };
  return (
    <Card title={t("alerts")} sub="Raised before the shortfall happens" right={alerts.data && <span className="pill gray">{alerts.data.length}</span>}>
      {!alerts.data ? <Loader label="Checking…" /> : (
        <div style={{ maxHeight: 300, overflowY: "auto", marginRight: -8, paddingRight: 8 }}>
          {alerts.data.map((a, i) => {
            const I = icon[a.severity];
            return (
              <div className="alert" key={i}>
                <div className={`alert-icon ${a.severity}`}><I size={17} /></div>
                <div style={{ flex: 1 }}>
                  <div className="alert-title">{CROP_EMOJI[a.crop]} {a.title}</div>
                  <div className="alert-body">{a.body}</div>
                  {target[a.action] && <button className="btn ghost sm mt8" style={{ paddingLeft: 0 }}
                    onClick={() => go(...target[a.action])}>Act on this <ArrowRight size={13} /></button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function WeeklyChart({ d, contracts }) {
  const data = d.weekly.filter((w, i, arr) => w.q90 > 0.5 || (arr[i - 1]?.q90 > 0.5) || (arr[i + 1]?.q90 > 0.5))
    .map((w) => ({ ...w, label: fmtDate(w.start), band: [w.q10, w.q90] }));
  const first = data[0]?.start, last = data[data.length - 1]?.start;
  const windows = contracts.filter((c) => c.window_start && c.window_end);
  const nearest = (iso) => {
    let best = data[0];
    for (const w of data) if (w.start <= iso) best = w;
    return best?.label;
  };
  return (
    <div style={{ height: 280 }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#ece5d5" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={18} />
          <YAxis tickLine={false} axisLine={false} unit=" t" width={50} />
          {windows.map((c, i) => c.window_end >= first && c.window_start <= last && (
            <ReferenceArea key={c.id} x1={nearest(c.window_start)} x2={nearest(c.window_end)}
              fill={i % 2 ? "rgba(58,124,165,.10)" : "rgba(233,164,58,.14)"}
              label={{ value: c.buyer.split(" ")[0], position: "insideTop", fontSize: 11, fill: "#7d6a3d" }} />
          ))}
          <Tooltip content={<ChartTip title={(p) => `Week of ${p.label}`} rows={(p) => [
            ["Most likely", `${t1(p.q50)} t`], ["80% range", `${t0(p.q10)}–${t0(p.q90)} t`]]} />} />
          <Area dataKey="band" stroke="none" fill="rgba(43,122,85,.2)" type="monotone" />
          <Bar dataKey="q50" fill="#2b7a55" radius={[5, 5, 0, 0]} barSize={18} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function PriceChart({ data, d, today }) {
  if (!data) return <Loader label="Loading prices…" />;
  const rows = data.map((r) => ({ ...r, label: fmtDate(r.date, { month: "short", year: "2-digit" }) }));
  const last = rows[rows.length - 1];
  const gap = last ? last.price / last.fpo - 1 : 0;
  return (
    <>
      <div className="row" style={{ gap: 24, marginBottom: 6 }}>
        <div><div className="small muted">Mandi today</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600 }}>₹{t1(last?.price)}</div></div>
        <div><div className="small muted">FPO price</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600 }}>₹{t1(d.price.fpo)}</div></div>
        <div><div className="small muted">Gap</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600, color: gap > 0.12 ? "var(--clay-600)" : "var(--forest-600)" }}>{gap > 0 ? "+" : ""}{pct(gap)}</div></div>
        <div><div className="small muted">Delivery expected</div><div className="num" style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600 }}>{pct(d.delivery.avg_prob)}</div></div>
      </div>
      <div style={{ height: 210 }}>
        <ResponsiveContainer>
          <LineChart data={rows} margin={{ top: 6, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#ece5d5" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={40} />
            <YAxis tickLine={false} axisLine={false} unit="₹" width={44} domain={["auto", "auto"]} />
            <Tooltip content={<ChartTip title={(p) => fmtDate(p.date, { day: "numeric", month: "short", year: "numeric" })}
              rows={(p) => [["Mandi", `₹${t1(p.price)}`], ["FPO", `₹${t1(p.fpo)}`]]} />} />
            <Line dataKey="fpo" stroke="#e9a43a" strokeWidth={2} strokeDasharray="5 4" dot={false} type="stepAfter" />
            <Line dataKey="price" stroke="#123026" strokeWidth={2.2} dot={false} type="monotone" />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

function CropCard({ c, sel, onClick, lang }) {
  const f = useApi(`/forecast${qs({ crop: c.key })}`);
  const d = f.data;
  const max = d ? d.fan[d.fan.length - 1].q95 : 1;
  return (
    <section className={`card crop-card ${sel ? "sel" : ""}`} onClick={onClick}>
      <div className="row">
        <div className="crop-emoji">{CROP_EMOJI[c.key]}</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700 }}>{lang === "kn" ? c.name_kn : c.name}</div>
          <div className="small muted">{c.plots} plots · {t1(c.area_acres)} acres · {c.current_stage === "mid" ? "mid-season" : c.current_stage}</div>
        </div>
        {!c.has_history ? <span className="pill amber">New crop</span> : <span className="pill green">{c.members} growers</span>}
      </div>
      {d ? (
        <>
          <div className="rangebar">
            <div className="band" style={{ left: `${(d.levels.safe90 / max) * 100}%`, width: `${((d.fan[d.fan.length - 1].q90 - d.levels.safe90) / max) * 100}%` }} />
            <div className="tick" style={{ left: `${(d.levels.safe90 / max) * 100}%` }} />
          </div>
          <div className="row between small">
            <span><b className="num">{t0(d.levels.safe90)} t</b> <span className="muted">90% safe</span></span>
            <span><b className="num">{t0(d.levels.likely)} t</b> <span className="muted">likely</span></span>
            <span className="muted">Grade A</span>
          </div>
        </>
      ) : <div className="small muted mt12">Simulating…</div>}
    </section>
  );
}
