// Shared components. Every interactive element is a real button, input or link, reachable by keyboard.
import { Children, Component, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, AlertTriangle, ChevronRight, Info, RefreshCw, X } from "lucide-react";
import { useT } from "./i18n.jsx";
import { t0, useDelayed, useTween } from "./lib.js";

// ---------------------------------------------------------------- buttons
export function Button({ variant = "", pending = false, disabled, children, className = "", type = "button", ...rest }) {
  return (
    <button type={type} className={`btn ${variant} ${className}`} disabled={disabled || pending}
      aria-busy={pending || undefined} {...rest}>
      {pending && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className = "", ...rest }) {
  return (
    <button type="button" className={`btn icon ghost ${className}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- segmented control: a radio group
function moveFocus(e, count, index, select) {
  const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: "first", End: "last" };
  const k = keys[e.key];
  if (k === undefined) return;
  e.preventDefault();
  const next = k === "first" ? 0 : k === "last" ? count - 1 : (index + k + count) % count;
  select(next);
}

export function Seg({ label, options, value, onChange, dark = false, full = false, className = "" }) {
  const refs = useRef([]);
  const enabled = options.map((o, i) => (o.disabled ? null : i)).filter((i) => i !== null);
  const pick = (i) => {
    const o = options[i];
    if (!o || o.disabled) return;
    onChange(o.value);
    refs.current[i]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={`seg ${dark ? "dark" : ""} ${full ? "full" : ""} ${className}`}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} ref={(el) => (refs.current[i] = el)}
            tabIndex={on || (value == null && i === enabled[0]) ? 0 : -1} disabled={o.disabled} title={o.title}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => moveFocus(e, enabled.length, enabled.indexOf(i), (j) => pick(enabled[j]))}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Radio cards: large choices, one selected, arrow keys move between them. */
export function RadioCards({ label, options, value, onChange, render }) {
  const refs = useRef([]);
  return (
    <div role="radiogroup" aria-label={label} className="radio-cards">
      {options.map((o, i) => {
        const on = o.key === value;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} className="radio-card"
            ref={(el) => (refs.current[i] = el)} tabIndex={on || (value == null && i === 0) ? 0 : -1}
            onClick={() => onChange(o.key)}
            onKeyDown={(e) => moveFocus(e, options.length, i, (j) => { onChange(options[j].key); refs.current[j]?.focus(); })}>
            {render(o, on)}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- forms
/** Label above, helper and error as text below. Wires id, aria-describedby and aria-invalid into the control. */
export function Field({ label, help, error, warn, children, id: given, className = "", labelHidden = false }) {
  const auto = useId();
  const id = given || auto;
  const ids = [help && `${id}-help`, error && `${id}-err`, warn && `${id}-warn`].filter(Boolean).join(" ") || undefined;
  const child = Children.only(children);
  const control = isValidElement(child)
    ? cloneElement(child, { id, "aria-describedby": ids, "aria-invalid": error ? true : undefined })
    : child;
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id} className={labelHidden ? "sr-only" : undefined}>{label}</label>
      {control}
      {help && <div className="help" id={`${id}-help`}>{help}</div>}
      {error && <div className="err" id={`${id}-err`}><AlertCircle size={16} aria-hidden="true" /><span>{error}</span></div>}
      {warn && <div className="warn" id={`${id}-warn`} role="status">{warn}</div>}
    </div>
  );
}

/** A group of controls under one label (for radio groups and composite inputs). */
export function FieldGroup({ label, help, error, children }) {
  const id = useId();
  return (
    <div className="field" role="group" aria-labelledby={`${id}-l`}>
      <span className="label" id={`${id}-l`}>{label}</span>
      {children}
      {help && <div className="help">{help}</div>}
      {error && <div className="err"><AlertCircle size={16} aria-hidden="true" /><span>{error}</span></div>}
    </div>
  );
}

export function NumInput({ value, onChange, affix, pre = false, step = "any", ...rest }) {
  const input = (
    <input className="input tnum" type="text" inputMode="decimal" autoComplete="off" value={value ?? ""}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))} {...rest} />
  );
  if (!affix) return input;
  return (
    <div className={`input-affix ${pre ? "pre" : ""}`}>
      {cloneElement(input, rest)}
      <span className="affix" aria-hidden="true">{affix}</span>
    </div>
  );
}

/** Number from a text field: null when empty, NaN when not a number. */
export const num = (s) => (s === "" || s == null ? null : Number(s));

// ---------------------------------------------------------------- states
export function Skeleton({ h = 20, w = "100%", style }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} aria-hidden="true" />;
}

export function SkeletonBlock({ lines = 3, h = 18 }) {
  return (
    <div className="stack" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} h={h} w={i === lines - 1 ? "60%" : "100%"} />)}
    </div>
  );
}

export function Empty({ title, children, action }) {
  return (
    <div className="state" role="status">
      <div className="state-title">{title}</div>
      {children && <div className="small">{children}</div>}
      {action}
    </div>
  );
}

export function errorText(t, error) {
  if (!error) return "";
  if (error.code === "offline") return t("err.offline");
  if (error.code === "server") return t("err.server");
  if (error.code === "pin") return t("pin.needed");
  return error.message || t("err.server");
}

export function ErrorState({ error, onRetry, title }) {
  const { t } = useT();
  return (
    <div className="state error" role="alert">
      <div className="row"><AlertTriangle size={18} aria-hidden="true" /><span className="state-title">{title || t("err.title")}</span></div>
      <div className="small">{errorText(t, error)}</div>
      {onRetry && <Button onClick={onRetry}><RefreshCw size={16} aria-hidden="true" />{t("common.retry")}</Button>}
    </div>
  );
}

export function Updating({ on }) {
  const { t } = useT();
  const show = useDelayed(on, 150);
  return <span className="updating" role="status" aria-live="polite">{show ? <><span className="spinner" aria-hidden="true" />{t("common.updating")}</> : null}</span>;
}

/**
 * Loading, error and keep-previous-data states for one query.
 * First load: a skeleton shaped like the content, shown only after 300ms. Later loads: previous content dimmed.
 */
export function Loadable({ q, skeleton, children, empty, minHeight }) {
  const slow = useDelayed(q.loading, 300);
  if (q.data != null) {
    if (empty && empty(q.data)) return empty(q.data);
    return (
      <div className={q.stale ? "dim" : "undim"} aria-busy={q.updating || undefined}>
        {q.error && <div style={{ marginBottom: 12 }}><ErrorState error={q.error} onRetry={q.reload} /></div>}
        {children(q.data)}
      </div>
    );
  }
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  return <div style={{ minHeight }} aria-busy="true">{slow ? (skeleton || <SkeletonBlock />) : null}</div>;
}

// ---------------------------------------------------------------- numbers
export function AnimatedNumber({ value, format = t0 }) {
  const v = useTween(value);
  return <span className="tnum">{format(v)}</span>;
}

// ---------------------------------------------------------------- notes, details
const NOTE_ICON = { risk: AlertTriangle, info: Info, good: Info, demo: Info };
export function Note({ kind = "info", children, icon = true, role }) {
  const Icon = NOTE_ICON[kind] || Info;
  return (
    <div className={`note ${kind}`} role={role}>
      {icon && <Icon size={18} aria-hidden="true" />}
      <div>{children}</div>
    </div>
  );
}

/** A collapsed section. The body is only rendered once opened, so heavy charts load on demand. */
export function Details({ title, children, defaultOpen = false, onOpen }) {
  const [opened, setOpened] = useState(defaultOpen);
  return (
    <details className="more" open={defaultOpen || undefined}
      onToggle={(e) => { if (e.currentTarget.open && !opened) { setOpened(true); onOpen?.(); } }}>
      <summary>{title}<ChevronRight className="chev" size={18} aria-hidden="true" /></summary>
      <div className="more-body">{opened ? children : null}</div>
    </details>
  );
}

// ---------------------------------------------------------------- dialogs and sheets
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function useModal(open, onClose, ref) {
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const el = ref.current;
    const first = el?.querySelector("[data-autofocus]") || el?.querySelector(FOCUSABLE);
    (first || el)?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key !== "Tab" || !el) return;
      const items = [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const a = items[0], b = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
      else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function Dialog({ open, onClose, title, children, actions, labelClose }) {
  const ref = useRef(null);
  const id = useId();
  const { t } = useT();
  useModal(open, onClose, ref);
  if (!open) return null;
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} ref={ref} tabIndex={-1}>
        <div className="row between" style={{ alignItems: "flex-start" }}>
          <h2 id={`${id}-t`}>{title}</h2>
          <IconButton label={labelClose || t("common.close")} onClick={onClose}><X size={20} /></IconButton>
        </div>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Sheet({ open, onClose, title, children }) {
  const ref = useRef(null);
  const id = useId();
  const { t } = useT();
  useModal(open, onClose, ref);
  if (!open) return null;
  return createPortal(
    <div className="overlay sheet-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} ref={ref} tabIndex={-1}>
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2 id={`${id}-t`} className="section-title" style={{ fontSize: 20 }}>{title}</h2>
          <IconButton label={t("common.close")} onClick={onClose}><X size={20} /></IconButton>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- toasts with Undo
const ToastCtx = createContext(() => {});

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const { t } = useT();
  const remove = useCallback((id) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  // Undo toasts stay 10 seconds; every toast pauses while the pointer or keyboard focus is on it.
  const toast = useCallback((msg, { undo, kind = "", ms } = {}) => {
    const id = Math.random().toString(36).slice(2);
    setItems((xs) => [...xs.slice(-2), { id, msg, undo, kind, ms: ms ?? (undo ? 10000 : 5000) }]);
    return id;
  }, []);
  // toast.dismiss(id) takes back a toast that no longer holds, such as "Saved" when the save then failed.
  toast.dismiss = remove;
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" aria-live="polite" role="status">
        {items.map((x) => <Toast key={x.id} item={x} onClose={() => remove(x.id)} t={t} />)}
      </div>
    </ToastCtx.Provider>
  );
}

function Toast({ item, onClose, t }) {
  const [held, setHeld] = useState(false);
  const left = useRef(item.ms);
  useEffect(() => {
    if (held) return undefined;
    const started = Date.now();
    const id = setTimeout(onClose, left.current);
    return () => { clearTimeout(id); left.current = Math.max(1500, left.current - (Date.now() - started)); };
  }, [held]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`toast ${item.kind}`} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}>
      <span className="msg">{item.msg}</span>
      {item.undo && <button type="button" className="btn" onClick={() => { onClose(); item.undo(); }}>{t("common.undo")}</button>}
      <button type="button" className="btn icon" aria-label={t("common.dismiss")} onClick={onClose}><X size={18} /></button>
    </div>
  );
}

export const useToast = () => useContext(ToastCtx);

// ---------------------------------------------------------------- chart tooltip
export function ChartTip({ active, payload, label, rows, title }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="t-head">{title ? title(d, label) : label}</div>
      {rows(d).map(([k, v]) => (
        <div className="t-row" key={k}><span>{k}</span><b className="tnum">{v}</b></div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- brand mark (amber ring: the Safe number)
/** A quick-read tile: a short label, one big value, an optional one-line note. tone: safe | good | risk. */
export function Stat({ label, value, note, tone = "", big = false, children }) {
  return (
    <div className={`stat ${tone} ${big ? "big" : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value tnum">{value}</div>
      {note && <div className="stat-note">{note}</div>}
      {children}
    </div>
  );
}

/** The Lakshya wordmark: the name in the display face over a short amber bar. */
export function Wordmark({ dark = false, size = 26 }) {
  return <span className={`wordmark ${dark ? "on-dark" : ""}`} style={{ fontSize: size }}>Lakshya</span>;
}

/** Catches a page that fails to draw, so staff see a message and a retry button instead of a blank screen. */
export class PageBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    const { t } = this.props;
    return (
      <div className="state error" role="alert">
        <h2 className="card-title">{t("err.title")}</h2>
        <p>{t("err.page")}</p>
        <Button onClick={() => window.location.reload()}>{t("err.reload")}</Button>
      </div>
    );
  }
}

/** After a failed check, bring the first error into view and put the cursor in its field. */
export function showFirstError() {
  setTimeout(() => {
    const scope = document.querySelector("[role=dialog]") || document.getElementById("main") || document;
    const err = scope.querySelector(".err, [aria-invalid=\"true\"]");
    if (!err) return;
    const field = err.closest(".field, fieldset, .fieldgroup") || err.parentElement;
    const target = field?.querySelector(FOCUSABLE) || err;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    field?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    target.focus?.({ preventScroll: true });
  }, 0);
}
