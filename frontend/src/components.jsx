// Components used by more than one screen: crop picker, crop field, member search, price risk panel.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { cropName, useApp } from "./App.jsx";
import { useT } from "./i18n.jsx";
import { matchCrops } from "./cropmatch.js";
import { api, inr, pct, qs, t0, t1, useDebounced, useLocalState, usePostQuery, useQuery } from "./lib.js";
import { Button, Field, FieldGroup, IconButton, Loadable, Seg, Sheet, SkeletonBlock, Updating } from "./ui.jsx";

const SEV_RANK = { high: 0, medium: 1, low: 2 };
const sevRank = (row) => (row?.attention ? SEV_RANK[row.attention.severity] ?? 3 : 3);
// Flag colour by kind, as in the design: over-promised is clay, a first season is green, the rest amber.
const flagTone = (kind) => (kind === "overcommitted" ? "clay" : kind === "low_confidence" ? "green" : "amber");

/** Each crop's Safe number and its worst warning, keyed by crop. */
function useCropStats() {
  const tabs = useQuery("/crops");
  return useMemo(() => Object.fromEntries((tabs.data || []).map((x) => [x.key, x])), [tabs.data]);
}

/** Crop picker for any number of crops (design "This season A"): a button with the crop's name and Kannada name,
 * and a popover with search, sort chips and a list showing each crop's warning and Safe number.
 * options: crop keys to offer (default all). extra: entries such as "All crops" listed first, { value, label }. */
export function CropPicker({ value, onChange, options, extra = [], label, block = false, compact = false, id: given }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const byKey = useCropStats();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sort, setSort] = useLocalState("lakshya.cropSort", "attn");
  const [active, setActive] = useState(0);
  const [fromLeft, setFromLeft] = useState(false);
  const wrap = useRef(null);
  const button = useRef(null);
  const search = useRef(null);
  const auto = useId();
  const id = given || auto;
  const crops = useMemo(() => (options ? meta.crops.filter((c) => options.includes(c.key)) : meta.crops), [meta.crops, options]);
  const name = (c) => cropName(meta, c.key, lang);
  const other = (c) => (lang === "kn" ? c.name : c.name_kn);

  const list = useMemo(() => {
    const has = (c) => (byKey[c.key]?.plots ?? c.plots) > 0;
    const rows = q.trim() ? matchCrops(q, crops, 50).map((m) => m.crop) : [...crops];
    const by = {
      attn: (a, b) => (has(b) - has(a)) || sevRank(byKey[a.key]) - sevRank(byKey[b.key]) || (byKey[b.key]?.safe ?? -1) - (byKey[a.key]?.safe ?? -1),
      free: (a, b) => (has(b) - has(a)) || (byKey[b.key]?.still_safe_t ?? -1e9) - (byKey[a.key]?.still_safe_t ?? -1e9),
      az: (a, b) => name(a).localeCompare(name(b)),
    };
    const sorted = q.trim() ? rows : rows.sort(by[sort] || by.attn);
    const head = q.trim() ? [] : extra.map((x) => ({ extra: true, key: x.value, label: x.label }));
    return [...head, ...sorted];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, sort, crops, byKey, lang, extra]);

  useEffect(() => setActive(0), [q, sort]);
  useEffect(() => {
    if (!open) return undefined;
    setTimeout(() => search.current?.focus(), 0);
    const away = (e) => { if (wrap.current && !wrap.current.contains(e.target)) { setOpen(false); setQ(""); } };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const close = () => { setOpen(false); setQ(""); setTimeout(() => button.current?.focus(), 0); };
  const pick = (key) => { onChange(key); close(); };
  const cur = meta.crops.find((c) => c.key === value);
  const curExtra = extra.find((x) => x.value === value);

  return (
    <div className={`croppick ${block ? "block" : ""} ${compact ? "compact" : ""}`} ref={wrap}>
      <button ref={button} id={given} type="button" className="croppick-btn" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => {
          if (open) { close(); return; }
          // open toward the side with room: from the left edge when the button sits on the left of the page
          const r = button.current.getBoundingClientRect();
          setFromLeft(r.left + 400 <= window.innerWidth - 14);
          setOpen(true);
        }}>
        <span className="cp-text">
          {!compact && <span className="cp-label">{label || t("common.crop")}</span>}
          <b>{cur ? name(cur) : curExtra ? curExtra.label : t("cp.choose")}{cur && <span className="cp-kn"> {other(cur)}</span>}</b>
        </span>
        <ChevronDown size={20} aria-hidden="true" />
      </button>
      {open && (
        <div className={`croppick-pop ${fromLeft ? "from-left" : ""}`} role="dialog" aria-label={t("cp.choose")}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
          <label className="cp-search">
            <Search size={18} aria-hidden="true" />
            <input ref={search} type="search" autoComplete="off" role="combobox" aria-label={t("cp.search")}
              placeholder={t("cp.search")} value={q} aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
              aria-activedescendant={list[active] ? `${id}-o${active}` : undefined}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                else if (e.key === "Enter" && list[active]) { e.preventDefault(); pick(list[active].key); }
              }} />
          </label>
          <div className="cp-sorts" role="radiogroup" aria-label={t("cp.sort")}>
            {[["attn", t("cp.sortAttn")], ["free", t("cp.sortFree")], ["az", t("cp.sortAz")]].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={sort === k} className="cp-sort" onClick={() => setSort(k)}>{l}</button>
            ))}
          </div>
          {list.length ? (
            <ul className="cp-list" role="listbox" id={`${id}-list`} aria-label={t("set.crops")}>
              {list.map((c, i) => {
                if (c.extra) {
                  return (
                    <li key={`x-${c.key}`} id={`${id}-o${i}`} role="option" aria-selected={c.key === value}
                      className={i === active ? "active" : undefined}
                      onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c.key)}>
                      <span className="cp-name"><b>{c.label}</b></span>
                    </li>
                  );
                }
                const row = byKey[c.key];
                return (
                  <li key={c.key} id={`${id}-o${i}`} role="option" aria-selected={c.key === value}
                    className={i === active ? "active" : undefined}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c.key)}>
                    <span className="cp-name"><b>{name(c)}</b> <span className="cp-kn">{other(c)}</span></span>
                    {row?.attention && <span className={`cp-flag ${flagTone(row.attention.kind)}`}>{t(`cp.attn.${row.attention.kind}`)}</span>}
                    <span className="cp-num tnum">{row?.safe != null ? `${t0(row.safe)} t` : ""}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="small muted" role="status" style={{ margin: 0 }}>{t("cp.none")}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Quick buttons for the crops that need a look, worst first (design "This season A", below the heading). */
export function CropQuick({ value, onChange }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const byKey = useCropStats();
  const flagged = meta.crops.filter((c) => byKey[c.key]?.attention)
    .sort((a, b) => sevRank(byKey[a.key]) - sevRank(byKey[b.key])).slice(0, 3);
  if (!flagged.length) return null;
  return (
    <div className="cp-quick" role="group" aria-label={t("cp.needsLook")}>
      {flagged.map((c) => (
        <button key={c.key} type="button" className="cp-chip" aria-pressed={c.key === value} onClick={() => onChange(c.key)}>
          {cropName(meta, c.key, lang)} · {t(`cp.attn.${byKey[c.key].attention.kind}`)}
        </button>
      ))}
    </div>
  );
}

/** The app-wide crop (This season, Buyer requests, Track record). */
export function CropTabs(props) {
  const { crop, setCrop } = useApp();
  return <CropPicker value={crop} onChange={setCrop} {...props} />;
}

/** Crop field for data entry: this member's past crops and the FPO's main crops as buttons, a search for any
 * other crop (English, Kannada or another name, typing slips allowed), and "ask the admin" for one not in the list.
 * value: { crop, note } for a listed crop, or { request: "typed name" }. */
export function CropField({ value, onChange, suggest = [], error, allowRequest = true }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const name = (k) => cropName(meta, k, lang);
  const keys = [...new Set([...suggest, ...[...meta.crops].sort((a, b) => b.plots - a.plots).map((c) => c.key)])]
    .filter((k) => meta.crops.some((c) => c.key === k)).slice(0, 4);
  if (value?.crop && !keys.includes(value.crop)) keys.push(value.crop);
  const hits = q.trim() ? matchCrops(q, meta.crops, 6) : [];
  const listed = hits.some((h) => h.how !== "prefix");
  const options = [...hits.map((h) => ({ kind: "crop", h })),
    ...(allowRequest && q.trim().length >= 2 && !listed ? [{ kind: "request" }] : [])];
  useEffect(() => setActive(0), [q]);
  const choose = (o) => {
    if (!o) return;
    if (o.kind === "crop") onChange({ crop: o.h.crop.key, note: o.h.leftover || "" });
    else onChange({ request: q.trim() });
    setQ("");
  };

  if (value?.request) {
    return (
      <FieldGroup label={t("common.crop")} error={error}>
        <div className="picked">
          <div><b>{value.request}</b><div className="small muted">{t("cf.requestNote")}</div></div>
          <IconButton label={t("cf.change")} onClick={() => onChange({ crop: null })}><X size={20} /></IconButton>
        </div>
      </FieldGroup>
    );
  }
  return (
    <FieldGroup label={t("common.crop")} error={error}>
      <div className="cf-chips" role="radiogroup" aria-label={t("common.crop")}>
        {keys.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={value?.crop === k} className="cp-chip"
            onClick={() => onChange({ crop: k, note: "" })}>{name(k)}</button>
        ))}
      </div>
      {value?.crop && value.note && <div className="help">{t("cf.noteIs", { note: value.note })}</div>}
      <div>
        <input className="input" type="search" autoComplete="off" role="combobox" placeholder={t("cf.other")}
          aria-label={t("cf.other")} value={q} aria-expanded={options.length > 0} aria-controls={`${id}-list`}
          aria-autocomplete="list" aria-activedescendant={options[active] ? `${id}-o${active}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && options[active]) { e.preventDefault(); choose(options[active]); }
            else if (e.key === "Escape") setQ("");
          }} />
        {options.length > 0 && (
          <ul className="results" role="listbox" id={`${id}-list`} style={{ marginTop: 6 }}>
            {options.map((o, i) => (
              <li key={o.kind === "crop" ? o.h.crop.key : "request"} id={`${id}-o${i}`} role="option" aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>
                {o.kind === "crop" ? (
                  <>
                    <b>{name(o.h.crop.key)}</b> <span className="small muted">{lang === "kn" ? o.h.crop.name : o.h.crop.name_kn}</span>
                    {o.h.leftover && <div className="small muted">{t("cf.noteIs", { note: o.h.leftover })}</div>}
                  </>
                ) : (
                  <span className="cf-ask">{t("cf.ask", { name: q.trim() })}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </FieldGroup>
  );
}

/** Type-ahead member search by name, village or phone. Arrow keys move, Enter picks. */
export function MemberSearch({ value, onChange, inputRef, label, autoFocus = false, error }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = useDebounced(text.trim(), 200);
  const res = useQuery(q.length >= 1 && open ? `/members${qs({ q, limit: 8 })}` : null);
  const list = res.data?.members || [];
  const id = useId();
  useEffect(() => setActive(0), [q]);
  if (value) {
    return (
      <div className="field">
        <span className="label">{label || t("member.label")}</span>
        <div className="picked">
          <div>
            <b>{value.name}</b>
            <div className="small muted">{value.village}{value.phone_last4 ? ` · ${t("member.phoneEnds", { d: value.phone_last4 })}` : ""} · ID {value.member_id}</div>
          </div>
          <IconButton label={t("member.change")} onClick={() => { onChange(null); setText(""); setTimeout(() => inputRef?.current?.focus(), 0); }}>
            <X size={20} />
          </IconButton>
        </div>
      </div>
    );
  }
  const pick = (m) => { onChange(m); setOpen(false); setText(""); };
  return (
    <Field label={label || t("member.label")} error={error}>
      <div>
        <input ref={inputRef} className="input" type="search" autoComplete="off" role="combobox" autoFocus={autoFocus}
          aria-expanded={open && list.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={open && list[active] ? `${id}-o${active}` : undefined}
          placeholder={t("member.placeholder")} value={text}
          onChange={(e) => { setText(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && open && list[active]) { e.preventDefault(); pick(list[active]); }
            else if (e.key === "Escape") setOpen(false);
          }} />
        {open && q && (
          <div style={{ marginTop: 6 }}>
            {list.length > 0 ? (
              <ul className="results" role="listbox" id={`${id}-list`}>
                {list.map((m, i) => (
                  <li key={m.member_id} id={`${id}-o${i}`} role="option" aria-selected={i === active}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => pick(m)}>
                    <b>{m.name}</b> <span className="small muted">{m.village}{m.phone_last4 ? ` · ${m.phone_last4}` : ""} · ID {m.member_id}</span>
                  </li>
                ))}
              </ul>
            ) : res.error ? (
              <div className="small" role="alert" style={{ color: "var(--clay-strong)" }}>{t("err.offline")}</div>
            ) : res.data && !res.stale ? (
              <div className="small muted" role="status">{t("member.none", { q })}</div>
            ) : null}
          </div>
        )}
      </div>
    </Field>
  );
}

/** Price risk: drag the mandi price, see deliveries; what a member top-up buys. */
export function PriceSheet({ crop, open, onClose }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const cm = meta.crops.find((c) => c.key === crop);
  const [price, setPrice] = useState(null);
  const p = price ?? cm.fpo_price;
  const debounced = useDebounced(p, 300);
  const q = usePostQuery("/whatif", { crop, mandi_price: Math.round(debounced * 10) / 10 }, open);
  useEffect(() => { if (open) setPrice(null); }, [open, crop]);
  const rows = q.data?.rows || [];
  const base = rows[0];
  const name = cropName(meta, crop, lang).toLowerCase();
  return (
    <Sheet open={open} onClose={onClose} title={t("price.title", { crop: cropName(meta, crop, lang) })}>
      <div className="stack">
        <div className="card">
          <Field label={t("price.slider", { price: t1(p) })}>
            <input type="range" min={Math.round(cm.fpo_price * 0.6)} max={Math.round(cm.fpo_price * 2)} step={0.5}
              value={p} onChange={(e) => setPrice(Number(e.target.value))}
              aria-valuetext={`₹${t1(p)} ${t("common.perKg")}`} />
          </Field>
          <div className="row between wrap" style={{ marginTop: 8 }}>
            <div aria-live="polite">
              {base ? <span className="big-stat"><b className="tnum">{pct(base.avg_delivery_prob)}</b> {t("price.deliverShort")}</span> : <span>&nbsp;</span>}
            </div>
            <Updating on={q.updating || p !== debounced} />
          </div>
        </div>
        <Loadable q={q} skeleton={<SkeletonBlock lines={5} />}>
          {() => (
            <div className="card stack">
              <div className="table-wrap">
                <table className="table">
                  <caption className="sr-only">{t("price.tableCaption", { crop: name })}</caption>
                  <thead><tr>
                    <th scope="col">{t("price.topup")}</th><th scope="col" className="r">{t("price.safeT")}</th>
                    <th scope="col" className="r">{t("price.gain")}</th><th scope="col" className="r">{t("price.cost")}</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.topup_per_kg}>
                        <td className="nw">{r.topup_per_kg === 0 ? t("price.none") : `₹${t1(r.topup_per_kg)} ${t("common.perKg")}`}</td>
                        <td className="r tnum">{t0(r.safe_t)} t</td>
                        <td className="r tnum">{r.topup_per_kg === 0 ? "-" : `+${t0(r.gain_safe_t)} t`}</td>
                        <td className="r tnum">{r.topup_per_kg === 0 ? "-" : inr(r.expected_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Loadable>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </div>
    </Sheet>
  );
}

/** Download a template through the API (it needs the staff PIN header, so a plain link would not work). */
export async function downloadFile(path, filename) {
  const res = await api(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
