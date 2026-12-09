// The app's frame (design "Option A"): one header with the FPO's name, a Record button for every data-entry job and a
// Menu for everything else. No sidebar and no tab bar: the same header works on a phone and a desktop.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Minus, Plus, X } from "lucide-react";
import { Link, cropName, useApp, useRouter } from "./App.jsx";
import { matchCrops } from "./cropmatch.js";
import { useT } from "./i18n.jsx";
import { api, invalidate, setPin, t0, useDebounced, useQuery } from "./lib.js";
import { Button, IconButton, Seg, errorText, useToast } from "./ui.jsx";
import { createPortal } from "react-dom";

// ---------------------------------------------------------------- bottom sheet (Record, Crops, Add a crop)
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function BottomSheet({ open, onClose, title, sub, children, anchor }) {
  const ref = useRef(null);
  // On wide screens a sheet with an anchor drops down under that button instead of rising from the bottom.
  const [drop, setDrop] = useState(null);
  useLayoutEffect(() => {
    if (!open || !anchor) { setDrop(null); return undefined; }
    const place = () => {
      const b = document.querySelector(anchor);
      if (!b || window.innerWidth < 720) { setDrop(null); return; }
      const r = b.getBoundingClientRect();
      setDrop({ top: r.bottom + 8, right: Math.max(12, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, anchor]);
  const { t } = useT();
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const el = ref.current;
    (el?.querySelector("[data-autofocus]") || el)?.focus();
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
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; prev?.focus?.(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  return createPortal(
    <>
      <div className={`bs-scrim${drop ? " light" : ""}`} onMouseDown={onClose} aria-hidden="true" />
      <section className={`bs rise${drop ? " drop" : ""}`} style={drop || undefined} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        {!drop && <div className="bs-grip" aria-hidden="true" />}
        <div className="bs-head">
          <div>
            <h2 className="bs-title">{title}</h2>
            {sub && <div className="small muted">{sub}</div>}
          </div>
          <IconButton label={t("common.close")} onClick={onClose}><X size={20} /></IconButton>
        </div>
        {children}
      </section>
    </>,
    document.body,
  );
}

// ---------------------------------------------------------------- header
export function Header({ onRecord, onCrops, onShare }) {
  const { meta } = useApp();
  const { t, lang, setLang } = useT();
  const { go } = useRouter();
  const [open, setOpen] = useState(false);
  const online = useOnline();
  const wrap = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const synthetic = meta && (meta.demo || Object.values(meta.data_sources || {}).some((s) => s.status !== "real"));
  const item = (to, title, sub) => (
    <Link className="mi" to={to} onClick={() => setOpen(false)}><b>{title}</b><span>{sub}</span></Link>
  );
  return (
    <header className="hdr">
      <div className="hdr-in" ref={wrap}>
        <Link to="/" className="hdr-brand">
          <span className="hdr-word">Lakshya</span>
          {meta && <span className="hdr-fpo">{meta.fpo}</span>}
        </Link>
        {!online && <span className="hdr-pill off" role="status">{t("sh.offline")}</span>}
        {synthetic && <span className="hdr-pill demo">{t("sh.demo")}</span>}
        <Button variant="primary" onClick={onRecord} data-record-btn><Plus size={18} aria-hidden="true" />{t("sh.record")}</Button>
        <Button aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>{t("sh.menu")}</Button>
        {open && (
          <div className="menu-pop rise">
            <button type="button" className="mi mi-btn" onClick={() => { setOpen(false); onCrops(); }}>
              <b>{t("sh.crops")}</b><span>{t("sh.cropsSub")}</span>
            </button>
            <nav aria-label={t("sh.menu")} className="menu-nav">
              {item("/requests", t("sh.promised"), t("sh.promisedSub"))}
              {item("/track", t("nav.track"), t("sh.trackSub"))}
              <button type="button" className="mi mi-btn" onClick={() => { setOpen(false); onShare(); }}>
                <b>{t("shell.share")}</b><span>{t("sh.shareSub")}</span>
              </button>
              {item("/settings", t("nav.settings"), t("sh.settingsSub"))}
              <button type="button" className="mi mi-btn" onClick={() => { setOpen(false); setPin(""); go("/"); window.dispatchEvent(new Event("lakshya:pin")); }}>
                <b>{t("sh.signOut")}</b><span>{t("sh.signOutSub")}</span>
              </button>
            </nav>
            <div className="menu-lang">
              <span className="small muted">{t("shell.language")}</span>
              <Seg label={t("shell.language")} value={lang} onChange={setLang}
                options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

export function useOnline() {
  const [on, setOn] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return on;
}

// ---------------------------------------------------------------- Record: every data-entry job in one place
export const RECORD_TILES = [
  { key: "delivery", path: "/record/delivery" },
  { key: "sowing", path: "/record/sowing" },
  { key: "visit", path: "/record/visit" },
  { key: "members", path: "/record/members" },
  { key: "import", path: "/record/import" },
  { key: "whatsapp", path: "/record/whatsapp" },
];

export function RecordSheet({ open, onClose }) {
  const { t } = useT();
  return (
    <BottomSheet open={open} onClose={onClose} title={t("sh.record")} anchor="[data-record-btn]">
      <div className="tiles">
        {RECORD_TILES.map((x) => (
          <Link key={x.key} to={x.path} className="tile" onClick={onClose}>
            <b>{t(`rec.${x.key}`)}</b><span>{t(`rec.${x.key}.who`)}</span>
          </Link>
        ))}
      </div>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- Crops: switch crop or add one
const SEV = { high: 0, medium: 1, low: 2 };

export function CropsSheet({ open, onClose, onAdd }) {
  const { meta, crop, setCrop } = useApp();
  const { t, lang } = useT();
  const { go, path } = useRouter();
  const tabs = useQuery("/crops");
  const [q, setQ] = useState("");
  useEffect(() => { if (open) setQ(""); }, [open]);
  const byKey = useMemo(() => Object.fromEntries((tabs.data || []).map((x) => [x.key, x])), [tabs.data]);
  const hits = q.trim() ? matchCrops(q, meta.crops, 60).map((m) => m.crop) : meta.crops;
  const rank = (c) => (byKey[c.key]?.attention ? SEV[byKey[c.key].attention.severity] ?? 3 : 3);
  const pick = (key) => { setCrop(key); onClose(); if (path !== "/") go("/"); };
  const row = (c) => {
    const r = byKey[c.key];
    const has = (r?.plots ?? c.plots) > 0;
    const still = r?.still_safe_t;
    const sub = !has ? t("cs.noReports")
      : `${still > 0.5 ? t("cs.stillSafe", { t: t0(still) }) : t("cs.nothingSafe")}${r?.low_confidence ? ` · ${t("cs.first")}` : ""}`;
    const tone = !has ? "muted" : still > 0.5 ? "amber" : "clay";
    return (
      <button key={c.key} type="button" className={`tile row-tile ${c.key === crop ? "on" : ""}`} onClick={() => pick(c.key)}>
        <span><b>{cropName(meta, c.key, lang)}</b> <span className="muted" lang={lang === "kn" ? "en" : "kn"}>{lang === "kn" ? c.name : c.name_kn}</span></span>
        <span className={`small tone-${tone}`}>{sub}</span>
      </button>
    );
  };
  const withReports = hits.filter((c) => (byKey[c.key]?.plots ?? c.plots) > 0).sort((a, b) => rank(a) - rank(b));
  const without = hits.filter((c) => !((byKey[c.key]?.plots ?? c.plots) > 0));
  return (
    <BottomSheet open={open} onClose={onClose} title={t("sh.crops")}>
      <div className="stack">
        <input className="input" type="search" data-autofocus placeholder={t("cs.find")} aria-label={t("cs.findLabel")}
          value={q} onChange={(e) => setQ(e.target.value)} />
        {withReports.length > 0 && (
          <div className="stack-sm">
            <h3 className="cs-group">{t("cs.thisSeason")}</h3>
            {withReports.map(row)}
          </div>
        )}
        {without.length > 0 && (
          <div className="stack-sm">
            <h3 className="cs-group">{t("cs.noneYet")}</h3>
            {without.map(row)}
          </div>
        )}
        {q.trim() && hits.length === 0 && <p className="muted" style={{ margin: 0 }}>{t("cs.notOnList", { q: q.trim() })}</p>}
        <div>
          <Button onClick={() => onAdd(q.trim())}><Plus size={18} aria-hidden="true" />
            {q.trim() && hits.length === 0 ? t("cs.addNamed", { q: q.trim() }) : t("cl.add")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}

const MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
const EMPTY_ADD = { step: 1, q: "", pick: null, month: "", days: "", weeks: 3, yield: "", fpo: "", mandi: "" };

/** Add a crop in three short steps: which crop, when it grows, and the numbers Lakshya will not guess. */
export function AddCropSheet({ open, start = "", requestIds, onClose }) {
  const { meta, setCrop } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const { go } = useRouter();
  const [a, setA] = useState(EMPTY_ADD);
  const [errs, setErrs] = useState({});
  const [pending, setPending] = useState(false);
  const [clash, setClash] = useState(null);
  useEffect(() => { if (open) { setA({ ...EMPTY_ADD, q: start }); setErrs({}); setClash(null); } }, [open, start]);
  const dq = useDebounced(a.q.trim(), 200);
  const found = useQuery(open && a.step === 1 && dq.length >= 2 ? `/crop-search?q=${encodeURIComponent(dq)}` : null);
  const set = (k) => (e) => { const v = e.target.value; setA((x) => ({ ...x, [k]: v })); setErrs((x) => ({ ...x, [k]: null })); };
  const listed = found.data?.crops || [];
  const std = (found.data?.standard || []).filter((s) => !listed.some((c) => c.key === s.key)).slice(0, 5);
  const exactListed = listed.find((c) => c.rank <= 1);
  const name = a.pick?.name || "";

  const open_ = (key) => { setCrop(key); onClose(); go("/"); };
  const next = async () => {
    if (a.step === 2) {
      const e = {};
      if (!a.month) e.month = t("add.err.month");
      if (!(Number(a.days) >= 20 && Number(a.days) <= 400)) e.days = t("add.err.days");
      setErrs(e);
      if (!Object.keys(e).length) setA((x) => ({ ...x, step: 3 }));
      return;
    }
    const e = {};
    const pos = (v) => v !== "" && Number(v) > 0;
    if (!(pos(a.yield) && Number(a.yield) <= 100)) e.yield = t("add.err.yield");
    if (!pos(a.fpo) || Number(a.fpo) >= 1000) e.fpo = t("add.err.fpo");
    if (!pos(a.mandi) || Number(a.mandi) >= 1000) e.mandi = t("add.err.mandi");
    setErrs(e);
    if (Object.keys(e).length) return;
    const m = Number(a.month);
    const year = m >= 6 ? meta.year : meta.year + 1;
    setPending(true);
    try {
      const res = await api("/crop-list", { method: "POST", body: {
        name: a.pick.name, name_kn: a.pick.name_kn || null, key: a.pick.key || null, aliases: a.pick.aliases || [],
        yield_t_per_acre: Number(a.yield), sow_start: `${year}-${a.month}-01`, sow_days: 30, duration_days: Number(a.days),
        harvest_weeks: a.weeks, mandi_price: Number(a.mandi), fpo_price: Number(a.fpo), confirm_new: !!clash,
      } });
      let msg = t("add.done", { crop: res.name });
      if (requestIds?.length) {
        const r = await api("/crop-requests/resolve", { method: "POST", body: { ids: requestIds, crop: res.key } });
        msg = t("cl.addedSaved", { crop: res.name, n: r.saved });
      }
      invalidate("/");
      setCrop(res.key);
      toast(msg);
      onClose();
      go("/");
    } catch (err) {
      if (/looks like/i.test(err.message || "")) setClash(err.message);
      else toast(errorText(t, err), { kind: "error" });
    } finally { setPending(false); }
  };

  const title = a.step === 1 ? t("cl.add") : t("add.titleNamed", { crop: name });
  return (
    <BottomSheet open={open} onClose={onClose} title={title} sub={t("add.step", { n: a.step })}>
      <div className="stack">
        <div className="steps" aria-hidden="true">{[1, 2, 3].map((i) => <span key={i} className={i <= a.step ? "on" : ""} />)}</div>
        {a.step === 1 && (
          <>
            <label className="field"><span className="label">{t("add.name")}</span>
              <input className="input" type="search" data-autofocus placeholder={t("add.namePh")} value={a.q}
                onChange={(e) => setA((x) => ({ ...x, q: e.target.value }))} />
            </label>
            <div className="stack-sm">
              {listed.map((c) => (
                <button key={c.key} type="button" className="tile row-tile listed" onClick={() => open_(c.key)}>
                  <span><b>{cropName(meta, c.key, lang)}</b> <span className="muted">{lang === "kn" ? c.name : c.name_kn}</span></span>
                  <span className="small muted">{t("add.onList")}</span>
                </button>
              ))}
              {std.map((s) => (
                <button key={s.key} type="button" className="tile row-tile"
                  onClick={() => { setA((x) => ({ ...x, pick: s, step: 2 })); setErrs({}); }}>
                  <span><b>{s.name}</b> <span className="muted" lang="kn">{s.name_kn}</span>
                    {s.aliases?.length > 0 && <span className="small muted"> · {t("add.also", { names: s.aliases.slice(0, 2).join(", ") })}</span>}</span>
                </button>
              ))}
              {a.q.trim().length >= 2 && !exactListed && !std.some((s) => s.name.toLowerCase() === a.q.trim().toLowerCase()) && (
                <button type="button" className="tile row-tile dash"
                  onClick={() => { setA((x) => ({ ...x, pick: { name: x.q.trim().replace(/^./, (c) => c.toUpperCase()), name_kn: "" }, step: 2 })); setErrs({}); }}>
                  {t("add.custom", { q: a.q.trim() })}
                </button>
              )}
            </div>
          </>
        )}
        {a.step === 2 && (
          <>
            <p className="muted" style={{ margin: 0 }}>{t("add.guess")}</p>
            <label className="field"><span className="label">{t("add.month")}</span>
              <select className="input" value={a.month} onChange={set("month")} aria-invalid={!!errs.month}>
                <option value="">{t("add.monthPh")}</option>
                {MONTHS.map((m) => <option key={m} value={m}>{new Date(2026, Number(m) - 1, 1).toLocaleString(lang === "kn" ? "kn-IN" : "en-IN", { month: "long" })}</option>)}
              </select>
              {errs.month && <span className="err">{errs.month}</span>}
            </label>
            <label className="field"><span className="label">{t("add.days")}</span>
              <input className="input" type="number" inputMode="numeric" min="20" max="400" placeholder={t("add.daysPh")}
                value={a.days} onChange={set("days")} aria-invalid={!!errs.days} />
              {errs.days && <span className="err">{errs.days}</span>}
            </label>
            <div className="row between wrap">
              <span className="label">{t("add.weeks")}</span>
              <Stepper value={a.weeks} unit={t("add.weeksUnit", { n: a.weeks })} onChange={(v) => setA((x) => ({ ...x, weeks: Math.min(26, Math.max(1, v)) }))}
                lessLabel={t("add.weekLess")} moreLabel={t("add.weekMore")} step={1} />
            </div>
          </>
        )}
        {a.step === 3 && (
          <>
            <p className="note demo" style={{ margin: 0 }}>{t("add.noGuess")}</p>
            <label className="field"><span className="label">{t("add.yield")}</span>
              <input className="input" type="number" inputMode="decimal" min="0" step="0.1" placeholder={t("add.yieldPh")}
                value={a.yield} onChange={set("yield")} aria-invalid={!!errs.yield} />
              <span className="help">{Number(a.yield) > 0 ? t("add.quintals", { q: Math.round(Number(a.yield) * 10) }) : t("add.quintalHint")}</span>
              {errs.yield && <span className="err">{errs.yield}</span>}
            </label>
            <div className="fields-2">
              <label className="field"><span className="label">{t("add.fpo")}</span>
                <input className="input" type="number" inputMode="decimal" min="0" value={a.fpo} onChange={set("fpo")} aria-invalid={!!errs.fpo} />
                {errs.fpo && <span className="err">{errs.fpo}</span>}
              </label>
              <label className="field"><span className="label">{t("add.mandi")}</span>
                <input className="input" type="number" inputMode="decimal" min="0" value={a.mandi} onChange={set("mandi")} aria-invalid={!!errs.mandi} />
                {errs.mandi && <span className="err">{errs.mandi}</span>}
              </label>
            </div>
            {clash && (
              <div className="note risk" role="alert" style={{ flexDirection: "column" }}>
                <p style={{ margin: 0 }}>{clash}</p>
                <p className="small" style={{ margin: 0 }}>{t("add.clashAgain")}</p>
              </div>
            )}
          </>
        )}
        <div className="row between wrap">
          <Button onClick={() => (a.step === 1 ? onClose() : setA((x) => ({ ...x, step: x.step - 1 })))}>
            {a.step === 1 ? t("common.cancel") : t("common.back")}</Button>
          {a.step > 1 && <Button variant="primary" pending={pending} onClick={next}>{a.step === 3 ? t("add.addNamed", { crop: name }) : t("common.next")}</Button>}
        </div>
      </div>
    </BottomSheet>
  );
}

/** − value + : big targets for counting with one thumb. */
export function Stepper({ value, unit, onChange, step = 10, lessLabel, moreLabel }) {
  return (
    <div className="stepper">
      <Button className="step-btn" aria-label={lessLabel} onClick={() => onChange(value - step)}><Minus size={18} /></Button>
      <span className="step-val tnum">{unit}</span>
      <Button className="step-btn" aria-label={moreLabel} onClick={() => onChange(value + step)}><Plus size={18} /></Button>
    </div>
  );
}

export { ChevronDown };
