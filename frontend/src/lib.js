// API client (staff PIN, plain errors), a small SWR-style cache, timing hooks and formatting helpers.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

// ---------------------------------------------------------------- API client
const PIN_KEY = "lakshya.pin";
export const getPin = () => localStorage.getItem(PIN_KEY) || "";
export const setPin = (p) => (p ? localStorage.setItem(PIN_KEY, p) : localStorage.removeItem(PIN_KEY));

export class ApiError extends Error {
  constructor(message, { status = 0, code = "error", fields = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export async function api(path, { method = "GET", body, raw = false, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal,
      headers: { "Content-Type": "application/json", "X-Staff-PIN": getPin() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("offline", { code: "offline" });
  }
  if (!res.ok) {
    let detail = null;
    try { detail = (await res.json()).detail; } catch { /* not JSON */ }
    const code = detail?.code || (res.status >= 500 ? "server" : "error");
    if (res.status === 401 && code === "pin") window.dispatchEvent(new Event("lakshya:pin"));
    const message = typeof detail === "string" ? detail : detail?.message || res.statusText || "server";
    throw new ApiError(message, { status: res.status, code, fields: detail?.fields || null });
  }
  return raw ? res : res.json();
}

export function qs(params) {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? "?" + new URLSearchParams(p).toString() : "";
}

// ---------------------------------------------------------------- SWR-style cache
// One entry per GET path. Components read through useQuery; moving between screens shows cached data at once
// and refreshes it in the background. Mutations call invalidate() with a path prefix.
const cache = new Map(); // path -> { data, error, ts, promise }
const listeners = new Map(); // path -> Set<fn>

function emit(path) {
  (listeners.get(path) || []).forEach((fn) => fn());
}

function load(path) {
  const e = cache.get(path) || {};
  if (e.promise) return e.promise;
  const promise = api(path)
    .then((data) => { cache.set(path, { data, error: null, ts: Date.now(), promise: null }); emit(path); return data; })
    .catch((error) => { cache.set(path, { ...cache.get(path), error, promise: null }); emit(path); throw error; });
  cache.set(path, { ...e, promise });
  emit(path);
  return promise;
}

export function prefetch(path) {
  const e = cache.get(path);
  if (!e || (!e.promise && Date.now() - (e.ts || 0) > 15000)) load(path).catch(() => {});
}

/** Mark cached paths starting with any prefix as stale; refetch those on screen now. */
export function invalidate(...prefixes) {
  for (const path of [...cache.keys()]) {
    if (!prefixes.some((p) => path.startsWith(p))) continue;
    if ((listeners.get(path)?.size || 0) > 0) load(path).catch(() => {});
    else cache.delete(path);
  }
}

/** Set cached data directly (optimistic updates). */
export function mutateCache(path, fn) {
  const e = cache.get(path);
  if (!e?.data) return;
  cache.set(path, { ...e, data: fn(e.data) });
  emit(path);
}

/**
 * Read a GET path through the cache.
 * data: the current path's data, or the previous path's while the new one loads (keep previous data).
 * loading: nothing to show yet. updating: showing older data while fresh data loads.
 */
export function useQuery(path) {
  const subscribe = useCallback((fn) => {
    if (!path) return () => {};
    if (!listeners.has(path)) listeners.set(path, new Set());
    listeners.get(path).add(fn);
    return () => listeners.get(path)?.delete(fn);
  }, [path]);
  const snap = useSyncExternalStore(subscribe, () => (path ? cache.get(path) : undefined));
  useEffect(() => {
    if (!path) return;
    const e = cache.get(path);
    if (!e || (!e.promise && (e.error || Date.now() - (e.ts || 0) > 15000))) load(path).catch(() => {});
  }, [path]);
  const last = useRef(null);
  if (snap?.data !== undefined && snap?.data !== null) last.current = snap.data;
  const data = snap?.data ?? last.current;
  const reload = useCallback(() => path && load(path).catch(() => {}), [path]);
  return {
    data,
    error: snap?.error && !snap?.promise ? snap.error : null,
    loading: data == null && !(snap?.error && !snap?.promise),
    updating: !!snap?.promise && data != null,
    stale: data != null && snap?.data == null,
    reload,
  };
}

/**
 * A read-only POST (a simulation question). Results are cached by path and body, and the previous result stays
 * on screen, dimmed, while a new one is computed.
 */
const postCache = new Map();
export function usePostQuery(path, body, enabled = true) {
  const key = path + JSON.stringify(body);
  const [st, set] = useState(() => ({ data: postCache.get(key) ?? null, error: null, pending: false }));
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    const hit = postCache.get(key);
    if (hit) { set({ data: hit, error: null, pending: false }); return; }
    set((s) => ({ ...s, pending: true, error: null }));
    api(path, { method: "POST", body })
      .then((data) => {
        postCache.set(key, data);
        if (postCache.size > 60) postCache.delete(postCache.keys().next().value);
        if (id === seq.current) set({ data, error: null, pending: false });
      })
      .catch((error) => id === seq.current && set((s) => ({ ...s, error, pending: false })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { if (enabled) run(); }, [run, enabled]);
  return {
    data: st.data, error: st.pending ? null : st.error,
    loading: st.data == null && !st.error, updating: st.pending && st.data != null, stale: st.pending && st.data != null,
    reload: () => { postCache.delete(key); run(); },
  };
}
export const clearPostCache = () => postCache.clear();

/** Run a mutation with a pending flag and an error, without double submits. */
export function useMutation(fn) {
  const [state, set] = useState({ pending: false, error: null });
  const busy = useRef(false);
  const run = useCallback(async (...args) => {
    if (busy.current) return undefined;
    busy.current = true;
    set({ pending: true, error: null });
    try {
      const r = await fn(...args);
      set({ pending: false, error: null });
      return r;
    } catch (error) {
      set({ pending: false, error });
      throw error;
    } finally {
      busy.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn]);
  return { ...state, run, reset: () => set({ pending: false, error: null }) };
}

// ---------------------------------------------------------------- timing hooks
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** True only once `flag` has stayed true for `ms` (skeletons appear only for slow loads). */
export function useDelayed(flag, ms = 300) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!flag) { setOn(false); return undefined; }
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return on;
}

const motionQuery = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
export function useReducedMotion() {
  return useSyncExternalStore(
    (fn) => { motionQuery?.addEventListener?.("change", fn); return () => motionQuery?.removeEventListener?.("change", fn); },
    () => !!motionQuery?.matches,
  );
}

/** Tween a number to its new value over `ms` so the eye follows the change. Instant under reduced motion. */
export function useTween(target, ms = 250) {
  const reduced = useReducedMotion();
  const [v, setV] = useState(target);
  const from = useRef(target);
  const raf = useRef(0);
  useEffect(() => {
    if (target == null || Number.isNaN(target)) { setV(target); return undefined; }
    const start = from.current;
    if (reduced || start == null || Number.isNaN(start) || start === target) {
      from.current = target; setV(target); return undefined;
    }
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const x = start + (target - start) * e;
      from.current = x;
      setV(x);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [target, ms, reduced]);
  return v;
}

/** Throttle a value to one update per animation frame (sliders at 60fps without re-rendering heavy charts). */
export function useRafValue(initial) {
  const [v, setV] = useState(initial);
  const pending = useRef(null);
  const raf = useRef(0);
  const set = useCallback((x) => {
    pending.current = x;
    if (!raf.current) {
      raf.current = requestAnimationFrame(() => { raf.current = 0; setV(pending.current); });
    }
  }, []);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return [v, set];
}

export function useLocalState(key, initial) {
  const [v, setV] = useState(() => {
    const s = localStorage.getItem(key);
    return s == null ? initial : s;
  });
  const set = useCallback((x) => { setV(x); if (x == null) localStorage.removeItem(key); else localStorage.setItem(key, x); }, [key]);
  return [v, set];
}

export const newId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "")
  : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`);

// ---------------------------------------------------------------- formatting
const nf0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
export const NONE = "-";
export const t0 = (x) => (x == null || Number.isNaN(x) ? NONE : nf0.format(Math.round(x)));
export const t1 = (x) => (x == null || Number.isNaN(x) ? NONE : nf1.format(x));
export const pct = (x, d = 0) => (x == null || Number.isNaN(x) ? NONE : `${(x * 100).toFixed(d)}%`);
/** "in X of 10 seasons" style: a probability as a count out of 10. */
export const of10 = (p) => Math.round(p * 10);

/** Indian rupee formatting with lakh and crore. */
export function inr(x, { compact = true } = {}) {
  if (x == null || Number.isNaN(x)) return NONE;
  const a = Math.abs(x);
  const sign = x < 0 ? "-" : "";
  if (compact && a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} crore`;
  if (compact && a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)} lakh`;
  return `${sign}₹${nf0.format(Math.round(a))}`;
}

// Dates follow the interface language; numbers stay in Indian digit grouping with Western digits in both.
let dateLocale = "en-IN";
export const setDateLocale = (lang) => { dateLocale = lang === "kn" ? "kn-IN" : "en-IN"; };
export function fmtDate(iso, opts = { day: "numeric", month: "short" }) {
  if (!iso) return NONE;
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return Number.isNaN(d.getTime()) ? NONE : d.toLocaleDateString(dateLocale, opts);
}
export const fmtLong = (iso) => fmtDate(iso, { day: "numeric", month: "long", year: "numeric" });

/** Acres as "1 acre 20 guntas" (1 acre = 40 guntas). */
export function splitArea(acres) {
  if (acres == null || Number.isNaN(acres)) return null;
  let a = Math.floor(acres + 1e-9);
  let g = Math.round((acres - a) * 40);
  if (g === 40) { a += 1; g = 0; }
  return { acres: a, guntas: g };
}

export const STAGES = ["sowing", "mid", "preharvest"];
export const CROPS = ["tomato", "onion", "chilli"];

/** Quantile-array helpers: q holds N sorted values at evenly spaced probabilities 0..1. */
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

/** E[max(0, v - X)] from quantiles. */
export function expectedShortfall(q, v) {
  let s = 0;
  for (let i = 0; i < q.length - 1; i++) s += Math.max(0, v - (q[i] + q[i + 1]) / 2);
  return s / (q.length - 1);
}

/** The value of X with probability p of being at or above it. */
export function quantileAt(q, p) {
  const n = q.length - 1;
  const i = Math.min(n, Math.max(0, (1 - p) * n));
  const lo = Math.floor(i), hi = Math.ceil(i);
  return q[lo] + (q[hi] - q[lo]) * (i - lo);
}

/** Penalty in a bad year (1 in 10): the 90th percentile of max(0, v - X) * penalty. */
export function badYearShortfall(q, v) {
  return Math.max(0, v - quantileAt(q, 0.9));
}

/** Resize an image file to a JPEG data URL no larger than `max` pixels on its longest side. */
export function resizeImage(file, max = 1280, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image")); };
    img.src = url;
  });
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}
