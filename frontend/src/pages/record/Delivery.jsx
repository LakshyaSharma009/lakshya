// Record a delivery: fast, repetitive entry at the collection point. Optimistic save with Undo.
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { cropName, useApp } from "../../App.jsx";
import { MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fmtLong, invalidate, mutateCache, newId, qs, t0, t1, useLocalState, useQuery, useReducedMotion } from "../../lib.js";
import { Button, Field, IconButton, Loadable, NumInput, Seg, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";

const EMPTY = { member: null, crop: null, a: "", b: "", c: "", pay: "" };

export default function Delivery() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [point, setPoint] = useLocalState("lakshya.point", "Main collection point");
  const [f, setF] = useState(EMPTY);
  const [day, setDay] = useState(meta.today);
  const [errors, setErrors] = useState({});
  const warnRef = useRef(null);
  const reduced = useReducedMotion();
  const [warnAck, setWarnAck] = useState(false);
  const searchRef = useRef(null);
  const todayPath = `/deliveries/today${qs({ date: day, collection_point: point || undefined })}`;
  const today = useQuery(todayPath);
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setWarnAck(false); setErrors((e) => { const empty = "abc".includes(k) && e.a === t("del.err.empty"); return e[k] || empty ? { ...e, [k]: null, ...(empty ? { a: null } : {}) } : e; }); };

  const plots = f.member?.plots || [];
  const cropOptions = (plots.length ? plots.map((p) => p.crop) : meta.crops.map((c) => c.key));
  const crop = f.crop || (plots.length === 1 ? plots[0].crop : null);
  const plot = plots.find((p) => p.crop === crop);
  const kg = [num(f.a) || 0, num(f.b) || 0, num(f.c) || 0];
  const total = kg[0] + kg[1] + kg[2];
  const cm = meta.crops.find((c) => c.key === crop);
  const limit = plot && cm ? plot.area_acres * 2 * cm.base_yield_t_per_acre * 1000 : null;
  const tooMuch = limit != null && total > limit;

  const pickMember = (m) => {
    setF((x) => ({ ...x, member: m, crop: m && m.plots.length === 1 ? m.plots[0].crop : null }));
    setErrors({});
    setWarnAck(false);
  };

  const validate = () => {
    const e = {};
    if (!f.member) e.member = t("del.err.member");
    if (!crop) e.crop = t("del.err.crop");
    for (const [k, v] of [["a", f.a], ["b", f.b], ["c", f.c]]) if (v !== "" && Number.isNaN(num(v))) e[k] = t("del.err.number");
    if (!e.a && !e.b && !e.c && total <= 0) e.a = t("del.err.empty");
    if (day > meta.today) e.day = t("del.err.future");
    setErrors(e);
    if (Object.values(e).some(Boolean)) showFirstError();
    return Object.keys(e).length === 0;
  };

  const submit = (e) => {
    e.preventDefault();
    if (!validate()) return;
    if (tooMuch && !warnAck) { setWarnAck(true); warnRef.current?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" }); return; }
    const entry = { ...f, crop };
    const rid = newId();
    const body = {
      member_id: entry.member.member_id, crop, date: day, kg_a: kg[0], kg_b: kg[1], kg_c: kg[2],
      payment_date: entry.pay || null, collection_point: point || null, request_id: rid,
    };
    // optimistic: update the running total and clear the form for the next member at once
    mutateCache(todayPath, (d) => ({
      ...d, t: d.t + total / 1000, count: d.count + 1,
      members: d.recent.some((r) => r.member_id === entry.member.member_id) ? d.members : d.members + 1,
      recent: [{ id: `pending-${rid}`, member_id: entry.member.member_id, name: entry.member.name, crop, kg_a: kg[0], kg_b: kg[1], kg_c: kg[2] }, ...d.recent].slice(0, 8),
    }));
    setF(EMPTY);
    setErrors({});
    setWarnAck(false);
    setTimeout(() => searchRef.current?.focus(), 0);
    const saved = api("/deliveries", { method: "POST", body });
    const who = entry.member.name;
    const savedToast = toast(t("del.saved", { kg: t0(total), name: who }), {
      undo: async () => {
        try {
          const r = await saved;
          await api(`/deliveries/${r.id}`, { method: "DELETE" });
          toast(t("del.undone", { name: who }));
        } catch (err) { toast(errorText(t, err), { kind: "error" }); }
        invalidate("/deliveries", "/contracts");
      },
    });
    saved.then((r) => {
      for (const w of r.warnings || []) {
        if (w.kind === "implausible") toast(t("del.warnSeason", { name: who, kg: t0(w.season_kg), limit: t0(w.limit_kg) }), { kind: "error", ms: 8000 });
        if (w.kind === "no_sowing_record") toast(t("del.warnNoPlot", { name: who }), { ms: 8000 });
      }
      invalidate("/deliveries", "/contracts");
    }).catch((err) => {
      toast.dismiss(savedToast);
      // take the optimistic entry back out of today's list and total
      mutateCache(todayPath, (d) => d && ({
        ...d, t: d.t - total / 1000, count: Math.max(0, d.count - 1),
        recent: d.recent.filter((r) => r.id !== `pending-${rid}`),
        members: d.recent.some((r) => r.member_id === entry.member.member_id && r.id !== `pending-${rid}`) ? d.members : Math.max(0, d.members - 1),
      }));
      setF(entry);
      toast(t("del.failed", { msg: errorText(t, err) }), { kind: "error", ms: 9000 });
      invalidate("/deliveries");
    });
  };

  const remove = async (r) => {
    try {
      await api(`/deliveries/${r.id}`, { method: "DELETE" });
      toast(t("del.removed", { name: r.name }));
    } catch (err) { toast(errorText(t, err), { kind: "error" }); }
    invalidate("/deliveries", "/contracts");
  };

  return (
    <>
      <RecordHead title={t("record.delivery")} sub={t("del.sub")} />
      <div className="grid2" style={{ alignItems: "start" }}>
        <form className="card form" onSubmit={submit} noValidate aria-label={t("record.delivery")}>
          <MemberSearch value={f.member} onChange={pickMember} inputRef={searchRef} autoFocus error={errors.member} />
          {f.member && (
            <div className="field">
              <span className="label">{t("common.crop")}</span>
              <Seg label={t("common.crop")} value={crop} onChange={set("crop")}
                options={cropOptions.map((k) => ({ value: k, label: cropName(meta, k, lang) }))} />
              {plots.length === 0 && <div className="help">{t("del.noPlot")}</div>}
              {plot && <div className="help">{t("del.plot", { area: t1(plot.area_acres) })}</div>}
              {errors.crop && <div className="err" role="alert">{errors.crop}</div>}
            </div>
          )}
          <div className="fields-3">
            <Field label={t("del.kgA")} error={errors.a}><NumInput value={f.a} onChange={set("a")} affix="kg" /></Field>
            <Field label={t("del.kgB")} error={errors.b}><NumInput value={f.b} onChange={set("b")} affix="kg" /></Field>
            <Field label={t("del.kgC")} error={errors.c}><NumInput value={f.c} onChange={set("c")} affix="kg" /></Field>
          </div>
          {total > 0 && <p className="small" aria-live="polite">{t("del.total", { kg: t0(total) })}</p>}
          {tooMuch && (
            <div className="note demo" role="alert" ref={warnRef}>
              {t("del.tooMuch", { kg: t0(total), area: t1(plot.area_acres), limit: t0(limit) })}
              {warnAck && <> {t("del.tooMuchAgain")}</>}
            </div>
          )}
          <div className="fields-2">
            <Field label={t("del.date")} error={errors.day}>
              <input className="input" type="date" value={day} max={meta.today} onChange={(e) => setDay(e.target.value || meta.today)} />
            </Field>
            <Field label={t("del.pay")} help={t("common.optional")}>
              <input className="input" type="date" value={f.pay} onChange={(e) => set("pay")(e.target.value)} />
            </Field>
          </div>
          <Field label={t("del.point")} help={t("del.pointHelp")}>
            <input className="input" value={point} onChange={(e) => setPoint(e.target.value)} autoComplete="off" />
          </Field>
          <div className="sticky-actions">
            <Button type="submit" variant="primary block">{warnAck && tooMuch ? t("del.saveAnyway") : t("del.save")}</Button>
          </div>
        </form>

        <section className="card" aria-labelledby="today-h">
          <h2 className="card-title" id="today-h">{day === meta.today ? t("del.today") : fmtLong(day)}</h2>
          <Loadable q={today} skeleton={<SkeletonBlock lines={4} />}>
            {(d) => (
              <div className="stack">
                <p style={{ fontSize: 18 }} aria-live="polite">
                  {d.count === 0 ? t("del.none") : t("del.running", { t: t1(d.t), n: d.members })}
                </p>
                {d.recent.length > 0 && (
                  <ul className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                    {d.recent.map((r) => (
                      <li key={r.id} className="list-item" style={{ alignItems: "center" }}>
                        <div className="grow">
                          <b>{r.name}</b> <span className="small muted">{cropName(meta, r.crop, lang)}</span>
                          <div className="small tnum">A {t0(r.kg_a)} · B {t0(r.kg_b)} · C {t0(r.kg_c)} kg</div>
                        </div>
                        {String(r.id).startsWith("pending") ? <span className="updating"><span className="spinner" aria-hidden="true" />{t("common.saving")}</span>
                          : <IconButton label={t("del.removeLabel", { name: r.name })} onClick={() => remove(r)}><Trash2 size={18} /></IconButton>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Loadable>
        </section>
      </div>
    </>
  );
}
