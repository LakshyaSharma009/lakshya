// Record a delivery: fast, repetitive entry at the collection point. Optimistic save with Undo.
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { cropName, useApp } from "../../App.jsx";
import { CropPicker, MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fmtLong, inr, invalidate, mutateCache, newId, qs, t0, t1, useLocalState, useQuery, useReducedMotion } from "../../lib.js";
import { Button, Details, Dialog, Field, FieldGroup, IconButton, Loadable, NumInput, Seg, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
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
  const [point, setPoint] = useLocalState("lakshya.point", "Main collection point");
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

  return (
    <>
      <RecordHead title={t("record.delivery")} />
      <div className="grid2" style={{ alignItems: "start" }}>
        <form className="card form" onSubmit={submit} noValidate aria-label={t("record.delivery")}>
          <MemberSearch value={f.member} onChange={pickMember} inputRef={searchRef} autoFocus error={errors.member} />
          {f.member && (
            <div className="field">
              <CropPicker block value={crop} onChange={set("crop")} options={cropOptions} />
              {plots.length === 0 && <div className="help">{t("del.noPlot")}</div>}
              {plot && <div className="help">{t("del.plot", { area: t1(plot.area_acres) })}</div>}
              {errors.crop && <div className="err" role="alert">{errors.crop}</div>}
            </div>
          )}
          <FieldGroup label={t("del.byGrade")}>
            <div className="fields-3">
              <Field label={t("del.kgA")} help={t("grade.A.short")} error={errors.a}><NumInput value={f.a} onChange={set("a")} affix="kg" /></Field>
              <Field label={t("del.kgB")} help={t("grade.B.short")} error={errors.b}><NumInput value={f.b} onChange={set("b")} affix="kg" /></Field>
              <Field label={t("del.kgC")} help={t("grade.C.short")} error={errors.c}><NumInput value={f.c} onChange={set("c")} affix="kg" /></Field>
            </div>
            <Details title={t("grade.what")}>
              <dl className="grade-defs">
                {["A", "B", "C"].map((g) => <div key={g}><dt>{t(`del.kg${g}`)}</dt><dd>{t(`grade.${g}.long`)}</dd></div>)}
              </dl>
              <p className="small muted" style={{ marginTop: 8 }}>{t("grade.rules")}</p>
            </Details>
          </FieldGroup>
          {total > 0 && <p className="small" aria-live="polite">{t("del.total", { kg: t0(total) })}</p>}
          {tooMuch && (
            <div className="note demo" role="alert" ref={warnRef}>
              {t("del.tooMuch", { kg: t0(total), area: t1(plot.area_acres), limit: t0(limit) })}
              {warnAck && <> {t("del.tooMuchAgain")}</>}
            </div>
          )}
          <Field label={t("del.date")} error={errors.day}>
            <input className="input" type="date" value={day} max={meta.today} onChange={(e) => setDay(e.target.value || meta.today)} style={{ maxWidth: 260 }} />
          </Field>
          <PaymentFields value={pay} onChange={setPay} minDate={day} maxDate={meta.today} errors={errors.pay}
            suggest={cm && kg[0] > 0 ? t("pay.suggest", { price: cm.fpo_price, amount: inr(kg[0] * cm.fpo_price, { compact: false }) }) : null} />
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
                          <div className="small">
                            {r.payment_date
                              ? <span className="chip st-ok">{r.payment_amount != null ? t("pay.paidAmt", { amount: inr(r.payment_amount, { compact: false }) }) : t("pay.paid")}{r.payment_method ? ` · ${r.payment_method === "upi" ? "UPI" : t(`pay.${r.payment_method}`)}` : ""}</span>
                              : <span className="chip st-check">{t("pay.notYet")}</span>}
                          </div>
                        </div>
                        {!r.payment_date && !String(r.id).startsWith("pending") && (
                          <Button variant="ghost" onClick={() => setPaying({ ...r, date: day })}>{t("pay.record")}</Button>
                        )}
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
      {paying && <RecordPayment row={paying} onClose={() => setPaying(null)} />}
    </>
  );
}
