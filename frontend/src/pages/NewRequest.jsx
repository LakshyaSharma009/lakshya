// New buyer request: a four-step guided flow. Lakshya records a proposal; only the board signs.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { cropName, useApp, useRouter } from "../App.jsx";
import { PriceSheet } from "../components.jsx";
import { useT } from "../i18n.jsx";
import {
  api, badYearShortfall, clearPostCache, expectedShortfall, inr, invalidate, newId, pct, probBelow, t0, t1, useDebounced,
  qs, usePostQuery, useQuery, useRafValue,
} from "../lib.js";
import { Button, Field, Loadable, NumInput, Note, RadioCards, Seg, SkeletonBlock, Updating, errorText, num, useToast, showFirstError } from "../ui.jsx";

const STEPS = ["request", "options", "effect", "record"];

/** "Falls short in X of 10 seasons", with honest wording for rare and common cases. */
export function shortText(t, p) {
  if (p < 0.05) return t("opt.shortRare");
  if (p > 0.95) return t("opt.shortAlmost");
  return t("opt.shortX", { n: Math.max(1, Math.round(p * 10)) });
}

export default function NewRequest() {
  const { meta, crop: appCrop } = useApp();
  const { params, go } = useRouter();
  const { t, lang } = useT();
  const toast = useToast();
  const crop = meta.crops.some((c) => c.key === params.get("crop")) ? params.get("crop") : appCrop;
  const cm = meta.crops.find((c) => c.key === crop);
  const name = cropName(meta, crop, lang);
  const requestId = useRef(newId());
  const heading = useRef(null);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(() => ({
    buyer: "", tonnes: "", grade: "A", ws: "", we: "",
    price: String(Math.round(cm.fpo_price * 1.1 * 2) / 2),
    penalty: String(Math.round((cm.fpo_price * 350) / 500) * 500),
    distress: String(Math.round(cm.fpo_price * 0.45)),
  }));
  const [errors, setErrors] = useState({});
  const [choice, setChoice] = useState(null);
  const [custom, setCustom] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);
  const home = useQuery(`/home${qs({ crop, grade_rule: form.grade })}`);
  const signed = home.data?.unsold;
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setErrors((e) => (e[k] || ((k === "ws" || k === "we") && e.we) ? { ...e, [k]: null, ...(k === "ws" ? { we: null } : {}) } : e)); };

  useEffect(() => { heading.current?.focus(); }, [step]);

  const validate = () => {
    const e = {};
    if (form.buyer.trim().length < 2) e.buyer = t("nr.err.buyer");
    const tn = num(form.tonnes);
    if (!(tn > 0) || tn > 100000) e.tonnes = t("nr.err.tonnes");
    if (!(num(form.price) > 0)) e.price = t("nr.err.price");
    if (num(form.penalty) == null || Number.isNaN(num(form.penalty)) || num(form.penalty) < 0) e.penalty = t("nr.err.penalty");
    if (num(form.distress) == null || Number.isNaN(num(form.distress)) || num(form.distress) < 0) e.distress = t("nr.err.distress");
    if (form.ws && form.we && form.we < form.ws) e.we = t("nr.err.dates");
    setErrors(e);
    if (Object.values(e).some(Boolean)) showFirstError();
    return Object.keys(e).length === 0;
  };

  const body = useMemo(() => ({
    crop, grade_rule: form.grade, window_start: form.ws || null, window_end: form.we || null,
    price_per_kg: num(form.price) || 1, penalty_per_tonne: num(form.penalty) ?? 0,
    distress_price_per_kg: num(form.distress) ?? 0, requested_t: num(form.tonnes) || null,
  }), [crop, form]);
  const adv = usePostQuery("/advisor", body, step >= 1);
  const customT = useDebounced(custom, 300);
  const customQ = usePostQuery("/advisor", { ...body, requested_t: customT }, choice === "custom" && customT > 0);
  const options = adv.data?.options || [];
  const chosen = choice === "custom"
    ? customQ.data?.options.find((o) => o.key === "requested") && { ...customQ.data.options.find((o) => o.key === "requested"), key: "custom" }
    : options.find((o) => o.key === choice);
  const firm = chosen ? chosen.firm_t : null;
  const optional = chosen?.key === "split" ? chosen.optional_t : 0;

  const preview = usePostQuery("/ledger/preview", {
    buyer: form.buyer.trim() || null, crop, grade_rule: form.grade, window_start: form.ws || null, window_end: form.we || null,
    volume_t: firm || 1, penalty_per_tonne: num(form.penalty) ?? 0,
  }, step >= 2 && firm > 0);

  const next = () => {
    if (step === 0 && !validate()) return;
    if (step === 1 && !chosen) { setErrors({ choice: t("nr.err.choice") }); showFirstError(); return; }
    setErrors({});
    setStep((s) => Math.min(s + 1, 3));
  };

  const record = async () => {
    setSaving(true); setSaveError(null);
    try {
      await api("/requests", {
        method: "POST",
        body: {
          buyer: form.buyer.trim(), crop, grade_rule: form.grade, window_start: form.ws || null, window_end: form.we || null,
          volume_t: firm, optional_t: optional || null, kind: "firm", price_per_kg: num(form.price),
          penalty_per_tonne: num(form.penalty), distress_price_per_kg: num(form.distress), request_id: requestId.current,
        },
      });
      clearPostCache();
      invalidate("/contracts", "/ledger", "/home", "/alerts", "/crops");
      toast(t("nr.saved", { buyer: form.buyer.trim() }));
      go("/requests");
    } catch (e) {
      setSaveError(errorText(t, e));
    } finally { setSaving(false); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("nr.title", { crop: name })}</h1>
          <p className="page-sub">{t("nr.sub")}</p>
        </div>
        <Button onClick={() => go("/requests")}><ArrowLeft size={18} aria-hidden="true" />{t("nr.backToList")}</Button>
      </div>
      <ol className="stepper" aria-label={t("nr.steps")}>
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined} className={i < step ? "done" : ""}>
            <span className="n" aria-hidden="true">{i < step ? <Check size={14} /> : i + 1}</span>
            {i < step ? <button type="button" className="btn ghost" style={{ minHeight: 32, padding: "0 4px" }} onClick={() => setStep(i)}>
              {t(`nr.step.${s}`)}</button> : t(`nr.step.${s}`)}
          </li>
        ))}
      </ol>

      <section className="card stack" aria-labelledby="step-h">
        <h2 className="section-title" id="step-h" ref={heading} tabIndex={-1}>{`${step + 1}. ${t(`nr.step.${STEPS[step]}`)}`}</h2>

        {step === 0 && (
          <form className="form" noValidate onSubmit={(e) => { e.preventDefault(); next(); }}>
            <Field label={t("nr.buyer")} help={t("nr.buyerHelp")} error={errors.buyer}>
              <input className="input" value={form.buyer} placeholder={t("nr.buyerPh")} autoComplete="organization"
                onChange={(e) => set("buyer")(e.target.value)} />
            </Field>
            <div className="fields-2">
              <Field label={t("nr.tonnes")} help={t("nr.tonnesHelp")} error={errors.tonnes}>
                <NumInput value={form.tonnes} onChange={set("tonnes")} affix="t" />
              </Field>
              <div className="field">
                <span className="label" id="grade-l">{t("nr.grade")}</span>
                <Seg label={t("nr.grade")} value={form.grade} onChange={set("grade")} full
                  options={[{ value: "A", label: t("grade.Aonly") }, { value: "AB", label: t("grade.AB") }]} />
                <div className="help">{t("nr.gradeHelp")}</div>
              </div>
            </div>
            <div className="fields-2">
              <Field label={t("nr.ws")} help={t("nr.wsHelp")}>
                <input className="input" type="date" value={form.ws} onChange={(e) => set("ws")(e.target.value)} />
              </Field>
              <Field label={t("nr.we")} error={errors.we} help={t("nr.weHelp")}>
                <input className="input" type="date" value={form.we} min={form.ws || undefined} onChange={(e) => set("we")(e.target.value)} />
              </Field>
            </div>
            <div className="fields-3">
              <Field label={t("nr.price")} help={t("nr.priceHelp", { fpo: t1(cm.fpo_price) })} error={errors.price}>
                <NumInput value={form.price} onChange={set("price")} affix="₹" pre />
              </Field>
              <Field label={t("nr.penalty")} help={t("nr.penaltyHelp")} error={errors.penalty}>
                <NumInput value={form.penalty} onChange={set("penalty")} affix="₹" pre />
              </Field>
              <Field label={t("nr.distress")} help={t("nr.distressHelp")} error={errors.distress}>
                <NumInput value={form.distress} onChange={set("distress")} affix="₹" pre />
              </Field>
            </div>
            <div className="sticky-actions">
              <Button type="submit" variant="primary">{t("nr.next")}<ArrowRight size={18} aria-hidden="true" /></Button>
            </div>
          </form>
        )}

        {step === 1 && (
          <div className="stack">
            <Loadable q={adv} skeleton={<SkeletonBlock lines={6} h={26} />}>
              {(d) => (
                <div className="stack">
                  {d.low_confidence && <Note kind="risk">{t("home.lowConfidence")}</Note>}
                  <div className="row between wrap">
                    <p>{t("nr.optionsIntro", { safe: t0(d.levels.safe), crop: name.toLowerCase() })}</p>
                    {signed && signed.signed_t > 0 && <p className="small">{t("nr.signedAlready", { signed: t0(signed.signed_t), still: t0(signed.still_safe_t) })}</p>}
                    <Updating on={adv.updating} />
                  </div>
                  <RadioCards label={t("nr.step.options")} options={d.options} value={choice}
                    onChange={(k) => { setChoice(k); setErrors({}); }}
                    render={(o) => <OptionCard o={o} />} />
                  {errors.choice && <div className="field"><div className="err" role="alert">{errors.choice}</div></div>}
                  <OwnNumber d={d} penalty={num(form.penalty) ?? 0} custom={custom}
                    onUse={(v) => { setCustom(v); setChoice("custom"); setErrors({}); }} chosen={choice === "custom"} />
                  {choice === "custom" && (customQ.data && chosen
                    ? <div className="card"><OptionCard o={{ ...chosen, name: t("opt.custom") }} /></div>
                    : <SkeletonBlock lines={2} />)}
                  {chosen && <BuyerCost o={chosen} a={d.buyer_cost_assumption} price={num(form.price)} />}
                  <div><Button onClick={() => setPriceOpen(true)}>{t("nr.priceRisk")}</Button></div>
                </div>
              )}
            </Loadable>
            <div className="sticky-actions">
              <Button onClick={() => setStep(0)}><ArrowLeft size={18} aria-hidden="true" />{t("nr.back")}</Button>
              <Button variant="primary" onClick={next} disabled={!adv.data}>{t("nr.next")}<ArrowRight size={18} aria-hidden="true" /></Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="stack">
            <Loadable q={preview} skeleton={<SkeletonBlock lines={4} />}>
              {(p) => (
                <div className="stack">
                  <p style={{ fontSize: 18 }}>
                    {p.n_before === 0
                      ? t("nr.effectFirst", { crop: name.toLowerCase(), n: Math.round(p.new_p_met * 10) })
                      : t("nr.effect", { a: pct(p.p_all_met_before), b: pct(p.p_all_met_after) })}
                  </p>
                  {p.p_all_met_after < 0.7 && <Note kind="risk">{t("nr.effectRisk")}</Note>}
                  <div className="table-wrap">
                    <table className="table">
                      <caption className="sr-only">{t("nr.effectCaption")}</caption>
                      <thead><tr>
                        <th scope="col">{t("req.buyer")}</th><th scope="col" className="r">{t("req.tonnes")}</th>
                        <th scope="col">{t("req.status")}</th><th scope="col">{t("nr.metAfter")}</th>
                      </tr></thead>
                      <tbody>
                        {p.contracts_after.map((c, i) => (
                          <tr key={c.id ?? `new-${i}`}>
                            <td><b>{c.id == null ? `${c.buyer} (${t("nr.thisRequest")})` : c.buyer}</b></td>
                            <td className="r tnum">{t0(c.volume_t)} t</td>
                            <td>{c.id == null ? <span className="chip proposed">{t("status.new")}</span>
                              : <span className={`chip ${c.status}`}>{t(`status.${c.status}`)}</span>}</td>
                            <td>{t("req.metX", { n: Math.round(c.p_met * 10) })}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Loadable>
            <div className="sticky-actions">
              <Button onClick={() => setStep(1)}><ArrowLeft size={18} aria-hidden="true" />{t("nr.back")}</Button>
              <Button variant="primary" onClick={next}>{t("nr.next")}<ArrowRight size={18} aria-hidden="true" /></Button>
            </div>
          </div>
        )}

        {step === 3 && chosen && (
          <div className="stack">
            <dl className="stack-sm" style={{ margin: 0 }}>
              <div className="kv"><dt>{t("nr.buyer")}</dt><dd style={{ margin: 0 }}><b>{form.buyer.trim()}</b></dd></div>
              <div className="kv"><dt>{t("common.crop")}</dt><dd style={{ margin: 0 }}><b>{name}, {form.grade === "A" ? t("grade.Aonly") : t("grade.AB")}</b></dd></div>
              <div className="kv"><dt>{t("nr.firm")}</dt><dd style={{ margin: 0 }}><b>{t0(firm)} t</b></dd></div>
              {optional > 0 && <div className="kv"><dt>{t("nr.optional")}</dt><dd style={{ margin: 0 }}><b>{t0(optional)} t</b></dd></div>}
              <div className="kv"><dt>{t("req.window")}</dt><dd style={{ margin: 0 }}><b>{form.ws || form.we ? t("common.range", { a: form.ws || t("req.anyStart"), b: form.we || t("req.anyEnd") }) : t("req.wholeSeason")}</b></dd></div>
              <div className="kv"><dt>{t("nr.price")}</dt><dd style={{ margin: 0 }}><b>₹{t1(num(form.price))} {t("common.perKg")}</b></dd></div>
              <div className="kv"><dt>{t("nr.penalty")}</dt><dd style={{ margin: 0 }}><b>{inr(num(form.penalty), { compact: false })}</b></dd></div>
            </dl>
            <Note>{t("nr.boardSigns")}</Note>
            {saveError && <Note kind="risk" role="alert">{saveError}</Note>}
            <div className="sticky-actions">
              <Button onClick={() => setStep(2)} disabled={saving}><ArrowLeft size={18} aria-hidden="true" />{t("nr.back")}</Button>
              <Button variant="primary" pending={saving} onClick={record}>{t("nr.record")}</Button>
            </div>
          </div>
        )}
      </section>
      <PriceSheet crop={crop} open={priceOpen} onClose={() => setPriceOpen(false)} />
    </div>
  );
}

function OptionCard({ o }) {
  const { t } = useT();
  const title = { safe: t("level.safe"), balanced: t("level.balanced"), risky: t("level.risky"), split: t("opt.split"), requested: t("opt.requested") }[o.key] || o.name;
  const desc = {
    safe: t("level.safe.line"), balanced: t("level.balanced.line"), risky: t("level.risky.line"),
    split: t("opt.split.desc", { firm: t0(o.firm_t), optional: t0(o.optional_t) }),
    requested: t("opt.requested.desc", { t: t0(o.volume_t) }),
  }[o.key];
  return (
    <>
      <span className="rc-head"><span>{title}</span><span className="rc-mark" aria-hidden="true" /></span>
      <span className={`rc-vol tnum ${o.key === "safe" ? "safe" : ""}`}>
        {o.key === "split" ? <>{t0(o.firm_t)} t <small>+ {t0(o.optional_t)} t {t("opt.optionalWord")}</small></> : <>{t0(o.volume_t)} <small>t</small></>}
      </span>
      {desc && <span className="rc-desc">{desc}</span>}
      <span className="kv"><span className={o.p_shortfall > 0.3 ? "risk" : ""}>{shortText(t, o.p_shortfall)}</span></span>
      <span className="kv"><span>{t("opt.expPenalty")}</span><b>{inr(o.expected_penalty)}</b></span>
      <span className="kv"><span>{t("opt.badYear")}</span><b>{inr(o.penalty_p90)}</b></span>
      <span className="kv"><span>{t("opt.income")}</span><b>{inr(o.expected_revenue)}</b></span>
    </>
  );
}

function OwnNumber({ d, penalty, onUse, chosen, custom }) {
  const { t } = useT();
  const q = d.distribution.quantiles;
  const lo = Math.max(0, Math.floor(q[Math.round(q.length * 0.01)]));
  const hi = Math.ceil(q[Math.round(q.length * 0.99) - 1]);
  const [v, setV] = useRafValue(custom ?? Math.round(d.levels.balanced));
  const p = probBelow(q, v);
  return (
    <div className="card stack" style={{ background: "#fff" }}>
      <h3 className="section-title">{t("nr.own")}</h3>
      <Field label={t("nr.ownLabel", { t: t0(v) })}>
        <input type="range" min={lo} max={hi} step={1} value={v} onChange={(e) => setV(Number(e.target.value))}
          aria-valuetext={`${t0(v)} t`} />
      </Field>
      <div className="grid3" aria-live="polite">
        <div><div className="small muted">{t("opt.shortLabel")}</div><b className={p > 0.3 ? "risk" : ""}>{shortText(t, p)}</b></div>
        <div><div className="small muted">{t("opt.expPenalty")}</div><b className="tnum">{inr(expectedShortfall(q, v) * penalty)}</b></div>
        <div><div className="small muted">{t("opt.badYear")}</div><b className="tnum">{inr(badYearShortfall(q, v) * penalty)}</b></div>
      </div>
      <div><Button onClick={() => onUse(v)} aria-pressed={chosen}>{t("nr.useOwn", { t: t0(v) })}</Button></div>
    </div>
  );
}

function BuyerCost({ o, a, price }) {
  const { t } = useT();
  if (o.buyer_extra_cost == null) return null;
  return (
    <div className="card stack-sm">
      <h3 className="section-title">{t("nr.buyerSide")}</h3>
      <p style={{ fontSize: 17 }}>{o.buyer_extra_cost < 500 ? t("nr.buyerCostNone") : t("nr.buyerCost", { cost: inr(o.buyer_extra_cost) })}</p>
      <p className="small muted">{t("nr.buyerAssume", {
        mandi: t1(a.expected_mandi_price), lo: t1(a.mandi_price_range[0]), hi: t1(a.mandi_price_range[1]),
        markup: pct(a.handling_markup), price: t1(price),
      })}</p>
    </div>
  );
}
