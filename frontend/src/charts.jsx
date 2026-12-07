// Charts (Recharts). Loaded on demand. Animate only the first draw; never on data updates or under reduced motion.
import { useEffect, useRef } from "react";
import {
  Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { useT } from "./i18n.jsx";
import { fmtDate, t0, t1, useReducedMotion } from "./lib.js";
import { ChartTip } from "./ui.jsx";

const C = {
  band: "#c6dccd", bandEdge: "#5b8c72", inner: "#5b8c72", mid: "#18402f", safe: "#b9790f", grid: "#e4dccb",
  mandi: "#1f5a40", fpo: "#4b5a52", today: "#58655e", window: "#efe9db", windowEdge: "#8f8570", ndvi: "#2b7a55",
};
const AXIS = { stroke: "#8f8570", tickLine: false };

function useFirstDraw() {
  const reduced = useReducedMotion();
  const first = useRef(true);
  useEffect(() => { first.current = false; }, []);
  return first.current && !reduced;
}

export function Legend({ items }) {
  return (
    <div className="chart-legend">
      {items.map(([label, color, dashed]) => (
        <span key={label}><i style={{ background: dashed ? "none" : color, borderTop: dashed ? `3px dashed ${color}` : undefined }} />{label}</span>
      ))}
    </div>
  );
}

/** How sure we are as the season goes: the range at each stage. */
export function FanChart({ fan, height = 260 }) {
  const { t } = useT();
  const anim = useFirstDraw();
  const data = fan.map((f) => ({ ...f, name: t(`stage.${f.stage}`), outer: [f.q10, f.q90], inner: [f.q30, f.q70] }));
  return (
    <div className="stack">
      <Legend items={[[t("chart.range80"), C.band], [t("chart.range40"), C.inner], [t("chart.middle"), C.mid], [t("level.safe"), C.safe]]} />
      <div className="chart" style={{ height }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" {...AXIS} />
            <YAxis {...AXIS} width={48} tickFormatter={(v) => t0(v)} unit=" t" />
            <Tooltip content={<ChartTip rows={(d) => [[t("level.safe"), `${t0(d.q10)} t`], [t("chart.middle"), `${t0(d.q50)} t`], [t("chart.high"), `${t0(d.q90)} t`]]} />} />
            <Area dataKey="outer" fill={C.band} stroke={C.bandEdge} isAnimationActive={anim} />
            <Area dataKey="inner" fill={C.inner} fillOpacity={0.45} stroke="none" isAnimationActive={anim} />
            <Line dataKey="q50" stroke={C.mid} strokeWidth={2.5} dot={{ r: 4, fill: C.mid }} isAnimationActive={anim} />
            <Line dataKey="q10" stroke={C.safe} strokeWidth={3} dot={{ r: 5, fill: C.safe }} isAnimationActive={anim} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Deliveries week by week, with buyer delivery windows shaded. */
export function WeeklyChart({ weekly, contracts = [], height = 280 }) {
  const { t } = useT();
  const anim = useFirstDraw();
  const data = weekly.map((w) => ({ ...w, band: [w.q10, w.q90] }));
  const first = data[0]?.start;
  const last = data[data.length - 1]?.start;
  const clamp = (d) => (d < first ? first : d > last ? last : d);
  const wk = (iso) => {
    if (!iso) return null;
    let best = data[0]?.start;
    for (const w of data) if (w.start <= iso) best = w.start;
    return best;
  };
  return (
    <div className="stack">
      <Legend items={[[t("chart.range80"), C.band], [t("chart.middle"), C.mid], [t("chart.window"), C.windowEdge, true]]} />
      <div className="chart" style={{ height }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="start" {...AXIS} tickFormatter={(d) => fmtDate(d)} minTickGap={24} />
            <YAxis {...AXIS} width={44} tickFormatter={(v) => t0(v)} unit=" t" />
            {contracts.filter((c) => c.window_start || c.window_end).map((c) => (
              <ReferenceArea key={c.id} x1={wk(clamp(c.window_start || first))} x2={wk(clamp(c.window_end || last))}
                fill={C.window} fillOpacity={0.7} stroke={C.windowEdge} strokeDasharray="5 4" ifOverflow="hidden"
                label={{ value: c.buyer, position: "insideTop", fill: "#4b5a52", fontSize: 13 }} />
            ))}
            <Tooltip content={<ChartTip title={(d) => t("chart.weekOf", { date: fmtDate(d.start) })}
              rows={(d) => [[t("chart.middle"), `${t1(d.q50)} t`], [t("chart.range80"), `${t("common.range", { a: t1(d.q10), b: t1(d.q90) })} t`]]} />} />
            <Area dataKey="band" fill={C.band} stroke={C.bandEdge} isAnimationActive={anim} />
            <Line dataKey="q50" stroke={C.mid} strokeWidth={2.5} dot={false} isAnimationActive={anim} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Mandi price against the FPO purchase price. */
export function PriceChart({ points, today, height = 260 }) {
  const { t } = useT();
  const anim = useFirstDraw();
  return (
    <div className="stack">
      <Legend items={[[t("chart.mandi"), C.mandi], [t("chart.fpo"), C.fpo, true]]} />
      <div className="chart" style={{ height }}>
        <ResponsiveContainer>
          <LineChart data={points} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="date" {...AXIS} tickFormatter={(d) => fmtDate(d, { month: "short", year: "2-digit" })} minTickGap={40} />
            <YAxis {...AXIS} width={48} tickFormatter={(v) => `₹${t0(v)}`} />
            <Tooltip content={<ChartTip title={(d) => fmtDate(d.date, { day: "numeric", month: "short", year: "numeric" })}
              rows={(d) => [[t("chart.mandi"), `₹${t1(d.price)}/kg`], [t("chart.fpo"), d.fpo == null ? "-" : `₹${t1(d.fpo)}/kg`]]} />} />
            {today && <ReferenceLine x={points.reduce((b, p) => (p.date <= today ? p.date : b), points[0]?.date)}
              stroke={C.today} strokeDasharray="3 3" label={{ value: t("chart.today"), position: "insideTopRight", fill: "#4b5a52", fontSize: 13 }} />}
            <Line dataKey="price" stroke={C.mandi} strokeWidth={2} dot={false} isAnimationActive={anim} />
            <Line dataKey="fpo" stroke={C.fpo} strokeWidth={2} strokeDasharray="6 4" dot={false} type="stepAfter" isAnimationActive={anim} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Satellite crop greenness (NDVI) over the season. */
export function NdviChart({ points, height = 200 }) {
  const { t } = useT();
  const anim = useFirstDraw();
  return (
    <div className="chart" style={{ height }}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="date" {...AXIS} tickFormatter={(d) => fmtDate(d)} minTickGap={28} />
          <YAxis {...AXIS} width={40} domain={[0, 1]} tickFormatter={(v) => v.toFixed(1)} />
          <Tooltip content={<ChartTip title={(d) => fmtDate(d.date)} rows={(d) => [[t("ndvi.value"), d.ndvi.toFixed(2)]]} />} />
          <Line dataKey="ndvi" stroke={C.ndvi} strokeWidth={2.5} dot={{ r: 3, fill: C.ndvi }} isAnimationActive={anim} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
