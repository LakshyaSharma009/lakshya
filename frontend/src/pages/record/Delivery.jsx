// Record a delivery: fast, repetitive entry at the collection point. Optimistic save with Undo.
import { useEffect, useRef, useState } from "react";
import { cropName, useApp } from "../../App.jsx";
import { CropPicker, MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fmtLong, inr, invalidate, mutateCache, newId, qs, t0, t1, useLocalState, useQuery, useReducedMotion } from "../../lib.js";
import { Button, Details, Dialog, Field, FieldGroup, NumInput, Seg, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";

const EMPTY = { member: null, crop: null, a: "", b: "", c: "", pay: null };
const NO_PAY = { paid: false, date: "", amount: "", method: "cash", ref: "" };

/** Payment for a delivery: not paid yet, or paid with date, amount, method and reference. */
function PaymentFields({ value, onChange, minDate, maxDate, suggest, errors = {} }) {
  const { t } = useT();
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  return (
    <FieldGroup label={t("pay.title")}>
      <Seg label={t("pay.title")} value={value.paid} onChange={(v) => onChange({ ...value, paid: v, date: value.date || maxDate })}
        options={[{ value: false, label: t("pay.notYet") }, { value: true, label: t("pay.paid") }]} />
      {value.paid && (
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="fields-2">
            <Field label={t("pay.date")} error={errors.date}>
              <input className="input" type="date" value={value.date} min={minDate} max={maxDate} onChange={(e) => set("date")(e.target.value)} />
            </Field>
            <Field label={t("pay.amount")} error={errors.amount} help={suggest}>
              <NumInput value={value.amount} onChange={set("amount")} affix="₹" pre />
            </Field>
          </div>
          <Seg label={t("pay.method")} value={value.method} onChange={set("method")}
            options={[{ value: "cash", label: t("pay.cash") }, { value: "upi", label: "UPI" }, { value: "bank", label: t("pay.bank") }]} />
          {value.method !== "cash" && (
            <Field label={t("pay.refOptional")}>
              <input className="input" value={value.ref} maxLength={60} autoComplete="off" onChange={(e) => set("ref")(e.target.value)} />
            </Field>
          )}
        </div>
      )}
    </FieldGroup>
  );
}

const payBody = (p) => (p.paid
  ? { payment_date: p.date || null, payment_amount: num(p.amount), payment_method: p.method, payment_ref: p.method !== "cash" ? p.ref.trim() || null : null }
  : { payment_date: null, payment_amount: null, payment_method: null, payment_ref: null });

function payErrors(p, t, deliveredOn, today) {
  const e = {};
  if (!p.paid) return e;
  if (!p.date) e.date = t("pay.err.date");
  else if (p.date < deliveredOn) e.date = t("pay.err.before");
  else if (p.date > today) e.date = t("del.err.future");
  if (p.amount !== "" && Number.isNaN(num(p.amount))) e.amount = t("del.err.number");
  return e;
}

/** Record the payment for a delivery saved earlier. */
function RecordPayment({ row, onClose }) {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const [p, setP] = useState({ ...NO_PAY, paid: true, date: meta.today });
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const save = async () => {
    const e = payErrors(p, t, row.date, meta.today);
    setErrors(e);
    if (Object.keys(e).length) return;
    setPending(true);
    try {
      await api(`/deliveries/${row.id}/payment`, { method: "PUT", body: payBody(p) });
      toast(t("pay.saved", { name: row.name }));
      invalidate("/deliveries");
      onClose();
    } catch (err) { toast(errorText(t, err), { kind: "error" }); } finally { setPending(false); }
  };
  return (
    <Dialog open onClose={onClose} title={t("pay.recordFor", { name: row.name })}
      actions={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" pending={pending} onClick={save}>{t("pay.save")}</Button></>}>
      <PaymentFields value={p} onChange={setP} minDate={row.date} maxDate={meta.today} errors={errors} />
    </Dialog>
  );
}

export default function Delivery() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [point, setPoint] = useLocalState("lakshya.point", "");
  const [f, setF] = useState(EMPTY);
  const [pay, setPay] = useState(NO_PAY);
  const [paying, setPaying] = useState(null);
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
    const pe = payErrors(pay, t, day, meta.today);
    if (Object.keys(pe).length) e.pay = pe;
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
      ...payBody(pay), collection_point: point || null, request_id: rid,
    };
    // optimistic: update the running total and clear the form for the next member at once
    mutateCache(todayPath, (d) => ({
      ...d, t: d.t + total / 1000, count: d.count + 1,
      members: d.recent.some((r) => r.member_id === entry.member.member_id) ? d.members : d.members + 1,
      recent: [{ id: `pending-${rid}`, member_id: entry.member.member_id, name: entry.member.name, crop, kg_a: kg[0], kg_b: kg[1], kg_c: kg[2], ...payBody(pay) }, ...d.recent].slice(0, 8),
    }));
    const entryPay = pay;
    setF(EMPTY);
    setPay(NO_PAY);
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
      setPay(entryPay);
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

  const villages = useQuery("/villages");
  useEffect(() => { if (!point && villages.data?.length) setPoint(villages.data[0].name); }, [villages.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const plotText = (m) => (m.plots?.length
    ? m.plots.map((p) => t("del.plotLine", { crop: cropName(meta, p.crop, lang).toLowerCase(), area: t1(p.area_acres) })).join(" · ")
    : t("del.noPlotPick"));
  const setKg = (k, v) => set(k)(v <= 0 ? "" : String(Math.round(v)));
  const recent = today.data?.recent || [];
  return (
    <>
      <RecordHead title={t("del.title")} sub={t("del.sub")} />
      <form className="form-box" onSubmit={submit} noValidate aria-label={t("record.delivery")}>
        <Field label={t("del.point")} help={t("del.pointHelp")} className="max-420">
          <input className="input" list="del-points" value={point} onChange={(e) => setPoint(e.target.value)} autoComplete="off" />
        </Field>
        <datalist id="del-points">{(villages.data || []).map((v) => <option key={v.cluster_id} value={v.name} />)}</datalist>
        <MemberSearch value={f.member} onChange={pickMember} inputRef={searchRef} autoFocus error={errors.member} detail={plotText} />
        {f.member && (plots.length !== 1) && (
          <div className="field max-420">
            <CropPicker block value={crop} onChange={set("crop")} options={cropOptions} />
            {errors.crop && <div className="err" role="alert">{errors.crop}</div>}
          </div>
        )}
        <fieldset className="kg-set" style={{ border: 0, margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <legend style={{ fontWeight: 600, marginBottom: 10 }}>{t("del.byGrade")}</legend>
          {["a", "b", "c"].map((k) => {
            const G = k.toUpperCase();
            return (
              <div key={k} className="kg-row">
                <label htmlFor={`kg-${k}`}>{t(`del.kg${G}`)}<span className="help">{t(`grade.${G}.short`)}</span></label>
                <div className="kg-step">
                  <Button aria-label={t("del.less", { g: t(`del.kg${G}`) })} onClick={() => setKg(k, (num(f[k]) || 0) - 10)}>−</Button>
                  <div className="kg-in">
                    <input id={`kg-${k}`} className="input tnum" inputMode="numeric" autoComplete="off" value={f[k]} placeholder="0"
                      aria-invalid={!!errors[k]} onChange={(e) => set(k)(e.target.value.replace(/[^\d.]/g, ""))} />
                    <span aria-hidden="true">kg</span>
                  </div>
                  <Button aria-label={t("del.more", { g: t(`del.kg${G}`) })} onClick={() => setKg(k, (num(f[k]) || 0) + 10)}>+</Button>
                </div>
              </div>
            );
          })}
          <div className="kg-total"><span>{t("del.totalLabel")}</span><b className="tnum">{t0(total)} kg</b></div>
          <Details title={t("grade.what")}>
            <dl className="grade-defs">
              {["A", "B", "C"].map((g) => <div key={g}><dt>{t(`del.kg${g}`)}</dt><dd>{t(`grade.${g}.long`)}</dd></div>)}
            </dl>
            <p className="small muted" style={{ marginTop: 8 }}>{t("grade.rules")}</p>
          </Details>
        </fieldset>
        {(errors.a || errors.b || errors.c) && <p role="alert" style={{ margin: 0, color: "var(--clay-text)" }}>{errors.a || errors.b || errors.c}</p>}
        {tooMuch && warnAck && (
          <div className="warn-box" role="alert" ref={warnRef}>
            {t("del.tooMuch", { kg: t0(total), area: t1(plot.area_acres), limit: t0(limit) })} {t("del.tooMuchAgain")}
          </div>
        )}
        <Details title={day === meta.today && !pay.paid ? t("del.morePay") : t("del.morePaySet", { date: fmtLong(day), pay: pay.paid ? t("pay.paid") : t("pay.notYet") })}>
          <div className="stack">
            <Field label={t("del.date")} error={errors.day}>
              <input className="input" type="date" value={day} max={meta.today} onChange={(e) => setDay(e.target.value || meta.today)} style={{ maxWidth: 260 }} />
            </Field>
            <PaymentFields value={pay} onChange={setPay} minDate={day} maxDate={meta.today} errors={errors.pay}
              suggest={cm && kg[0] > 0 ? t("pay.suggest", { price: cm.fpo_price, amount: inr(kg[0] * cm.fpo_price, { compact: false }) }) : null} />
          </div>
        </Details>
        <Button type="submit" variant="primary big">{warnAck && tooMuch ? t("del.saveAnyway") : t("del.save")}</Button>
      </form>

      <section className="form-box" aria-labelledby="today-h">
        <div className="row between wrap" style={{ alignItems: "baseline" }}>
          <h2 id="today-h" className="h-serif h2">{day === meta.today ? t("del.todayAt", { point: point || t("del.thisPoint") }) : t("del.dayAt", { date: fmtLong(day), point: point || t("del.thisPoint") })}</h2>
          {today.data && today.data.count > 0 && <b aria-live="polite">{t("del.running", { t: t1(today.data.t), n: today.data.members })}</b>}
        </div>
        {!today.data ? <SkeletonBlock lines={3} /> : recent.length === 0 ? <p className="muted" style={{ margin: 0 }}>{t("del.noneYet")}</p> : (
          <ul className="day-list">
            {recent.map((r) => {
              const pending = String(r.id).startsWith("pending");
              const parts = [["A", r.kg_a], ["B", r.kg_b], ["C", r.kg_c]].filter(([, v]) => v > 0).map(([g, v]) => `${t(`del.kg${g}`)} ${t0(v)} kg`);
              return (
                <li key={r.id} className="rise">
                  <div style={{ flex: "1 1 260px" }}>
                    <b>{r.name}</b> <span className="muted">· {cropName(meta, r.crop, lang)}</span>
                    <div className="small muted">{parts.join(", ")}</div>
                  </div>
                  {pending ? <span className="pill-wait">{t("common.saving")}</span>
                    : r.payment_date ? <span className="sev-pill low">{r.payment_amount != null ? t("pay.paidAmt", { amount: inr(r.payment_amount, { compact: false }) }) : t("pay.paid")}</span>
                    : <Button variant="ghost" onClick={() => setPaying({ ...r, date: day })}>{t("pay.record")}</Button>}
                  <b className="tnum" style={{ minWidth: 80, textAlign: "right" }}>{t0(r.kg_a + r.kg_b + r.kg_c)} kg</b>
                  {!pending && <Button variant="ghost" aria-label={t("del.removeLabel", { name: r.name })} onClick={() => remove(r)}>{t("ct.remove")}</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {paying && <RecordPayment row={paying} onClose={() => setPaying(null)} />}
    </>
  );
}
