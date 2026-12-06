import { AlertTriangle } from "lucide-react";

export function Logo({ size = 40 }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.15)" />
      <circle cx="32" cy="32" r="19" fill="none" stroke="#e9a43a" strokeWidth="4" />
      <circle cx="32" cy="32" r="10" fill="none" stroke="#f6f1e4" strokeWidth="4" />
      <circle cx="32" cy="32" r="3.5" fill="#e9a43a" />
    </svg>
  );
}

export function Card({ title, sub, right, children, className = "", style }) {
  return (
    <section className={`card ${className}`} style={style}>
      {(title || right) && (
        <div className="card-head">
          <div>
            {title && <h3 className="card-title">{title}</h3>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {right && <div className="right">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHead({ eyebrow, title, lede, right }) {
  return (
    <div className="page-head fade-in">
      <div style={{ flex: 1, minWidth: 280 }}>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="title">{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {right}
    </div>
  );
}

export function Loader({ label = "Simulating 10,000 seasons…" }) {
  return (
    <div className="loader">
      <div className="spin" />
      <div className="small">{label}</div>
    </div>
  );
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div className="callout red">
      <AlertTriangle size={16} />
      <div>{String(error.message || error)}</div>
    </div>
  );
}

export function Seg({ options, value, onChange, dark }) {
  return (
    <div className={`seg ${dark ? "dark" : ""}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? "on" : ""} disabled={o.disabled}
          onClick={() => onChange(o.value)} title={o.title} role="tab" aria-selected={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, unit, foot }) {
  return (
    <div className="stat">
      <div className="s-label">{label}</div>
      <div className="s-value num">{value}{unit && <small>{unit}</small>}</div>
      {foot && <div className="s-foot">{foot}</div>}
    </div>
  );
}

export function RiskPill({ p }) {
  const cls = p <= 0.15 ? "green" : p <= 0.35 ? "amber" : "red";
  const label = p <= 0.15 ? "Low risk" : p <= 0.35 ? "Medium risk" : "High risk";
  return <span className={`pill ${cls}`}>{label}</span>;
}

export function riskColor(p) {
  return p <= 0.15 ? "var(--forest-500)" : p <= 0.35 ? "var(--amber-500)" : "var(--clay-500)";
}

export function ChartTip({ active, payload, label, rows, title }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="tooltip">
      <div className="t-head">{title ? title(d, label) : label}</div>
      {rows(d).map(([k, v]) => (
        <div className="t-row" key={k}><span>{k}</span><b className="num">{v}</b></div>
      ))}
    </div>
  );
}
