// API client, formatting helpers and small hooks shared by all pages.
import { useCallback, useEffect, useRef, useState } from "react";

export async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch { /* ignore */ }
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res.json();
}

export function qs(params) {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? "?" + new URLSearchParams(p).toString() : "";
}

/** Fetch on dependency change; keeps showing the previous data while reloading. */
export function useApi(path, deps = [], opts) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const id = ++seq.current;
    set((s) => ({ ...s, loading: true, error: null }));
    api(path, opts)
      .then((data) => id === seq.current && set({ data, error: null, loading: false }))
      .catch((error) => id === seq.current && set((s) => ({ ...s, error, loading: false })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, JSON.stringify(opts?.body)]);
  useEffect(load, [load, ...deps]);
  return { ...state, reload: load };
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------------------------------------------------------------- formatting
const nf0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
export const t0 = (x) => (x == null || Number.isNaN(x) ? "–" : nf0.format(Math.round(x)));
export const t1 = (x) => (x == null || Number.isNaN(x) ? "–" : nf1.format(x));
export const pct = (x, d = 0) => (x == null ? "–" : `${(x * 100).toFixed(d)}%`);

/** Indian rupee formatting with lakh / crore. */
export function inr(x, { compact = true } = {}) {
  if (x == null || Number.isNaN(x)) return "–";
  const a = Math.abs(x);
  const sign = x < 0 ? "−" : "";
  if (compact && a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (compact && a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)} lakh`;
  if (compact && a >= 1e3) return `${sign}₹${nf1.format(a / 1e3)}k`;
  return `${sign}₹${nf0.format(a)}`;
}

export function fmtDate(iso, opts = { day: "numeric", month: "short" }) {
  if (!iso) return "–";
  return new Date(iso + (iso.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", opts);
}

export const CROP_EMOJI = { tomato: "🍅", onion: "🧅", chilli: "🌶️" };
export const STAGE_ORDER = ["sowing", "mid", "preharvest"];

/** Quantile-array helpers: q is an array of N sorted values at evenly spaced probabilities 0..1. */
export function probBelow(q, v) {
  const n = q.length - 1;
  if (v <= q[0]) return 0;
  if (v >= q[n]) return 1;
  let lo = 0, hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (q[mid] < v) lo = mid; else hi = mid;
  }
  const f = q[hi] === q[lo] ? 0 : (v - q[lo]) / (q[hi] - q[lo]);
  return (lo + f) / n;
}

/** E[max(0, v - X)] approximated from quantiles. */
export function expectedShortfall(q, v) {
  let s = 0;
  for (let i = 0; i < q.length - 1; i++) {
    const mid = (q[i] + q[i + 1]) / 2;
    s += Math.max(0, v - mid);
  }
  return s / (q.length - 1);
}
