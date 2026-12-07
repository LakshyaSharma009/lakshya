// Components used by more than one screen: crop tabs, member search, price risk panel.
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { cropName, useApp } from "./App.jsx";
import { useT } from "./i18n.jsx";
import { api, inr, pct, qs, t0, t1, useDebounced, usePostQuery, useQuery } from "./lib.js";
import { Button, Field, IconButton, Loadable, Sheet, SkeletonBlock, Updating } from "./ui.jsx";

/** Crop switch with each crop's Safe number. Shown only on screens that use the crop. */
export function CropTabs() {
  const { meta, crop, setCrop } = useApp();
  const { t, lang } = useT();
  const tabs = useQuery("/crops");
  const refs = useRef([]);
  const keys = meta.crops.map((c) => c.key);
  const byKey = Object.fromEntries((tabs.data || []).map((x) => [x.key, x]));
  const pick = (i) => { setCrop(keys[i]); refs.current[i]?.focus(); };
  return (
    <div className="croptabs" role="radiogroup" aria-label={t("common.crop")}>
      {meta.crops.map((c, i) => {
        const on = c.key === crop;
        const tab = byKey[c.key];
        return (
          <button key={c.key} type="button" role="radio" aria-checked={on} aria-selected={on} className="croptab"
            ref={(el) => (refs.current[i] = el)} tabIndex={on ? 0 : -1} onClick={() => setCrop(c.key)}
            onKeyDown={(e) => {
              const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
              if (d) { e.preventDefault(); pick((i + d + keys.length) % keys.length); }
            }}>
            <span className="ct-name">{cropName(meta, c.key, lang)}</span>
            <span className="ct-safe">
              {tab ? (tab.safe == null ? t("crop.noRecords") : <>{t("level.safe")}: <b className="tnum">{t0(tab.safe)} t</b></>)
                : tabs.error ? t("crop.safeUnknown") : " "}
            </span>
          </button>
        );
      })}
    </div>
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
    <Field label={label || t("member.label")} help={t("member.help")} error={error}>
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
  const one = rows.find((r) => r.topup_per_kg === 1);
  const base = rows[0];
  const name = cropName(meta, crop, lang).toLowerCase();
  return (
    <Sheet open={open} onClose={onClose} title={t("price.title", { crop: cropName(meta, crop, lang) })}>
      <div className="stack">
        <p className="muted">{t("price.sub")}</p>
        <div className="card">
          <Field label={t("price.slider", { price: t1(p) })} help={t("price.fpo", { fpo: t1(cm.fpo_price) })}>
            <input type="range" min={Math.round(cm.fpo_price * 0.6)} max={Math.round(cm.fpo_price * 2)} step={0.5}
              value={p} onChange={(e) => setPrice(Number(e.target.value))}
              aria-valuetext={`₹${t1(p)} ${t("common.perKg")}`} />
          </Field>
          <div className="row between wrap" style={{ marginTop: 8 }}>
            <div aria-live="polite">
              {base ? <span style={{ fontSize: 18 }}>{t("price.deliver", { share: pct(base.avg_delivery_prob) })}</span> : <span>&nbsp;</span>}
            </div>
            <Updating on={q.updating || p !== debounced} />
          </div>
        </div>
        <Loadable q={q} skeleton={<SkeletonBlock lines={5} />}>
          {() => (
            <div className="card stack">
              {one && <p style={{ fontSize: 17 }}>{t("price.topupLine", { gain: t0(one.gain_safe_t), cost: inr(one.expected_cost) })}</p>}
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
        <div className="card">
          <h3 className="section-title">{t("price.whyTitle")}</h3>
          <ol style={{ margin: "8px 0 0", paddingLeft: 22 }} className="stack-sm">
            <li>{t("price.why1")}</li><li>{t("price.why2")}</li><li>{t("price.why3")}</li>
          </ol>
        </div>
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
