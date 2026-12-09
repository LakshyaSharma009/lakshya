// Proposal (design "Option A"): turn a buyer's ask into what the FPO offers. Recorded as proposed; only the board signs.
import { useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, cropName, useApp, useRouter } from "../App.jsx";
import { useT } from "../i18n.jsx";
import { api, invalidate, newId, probBelow, qs, t0, useQuery } from "../lib.js";
import { Button, Details, Field, NumInput, errorText, num, useToast } from "../ui.jsx";
import { seasonsText } from "./Home.jsx";

export default function Propose() {
  const { meta, crop } = useApp();
  const { t, lang } = useT();
  const { params, go } = useRouter();
  const toast = useToast();
  const ask = Math.max(1, Math.round(Number(params.get("ask")) || 10));
  const grade = params.get("grade") === "AB" ? "AB" : "A";
  const q = useQuery(`/home${qs({ crop, grade_rule: grade })}`);
  const name = cropName(meta, crop, lang);
  const lower = name.toLowerCase();
  const [buyer, setBuyer] = useState("");
  const [choice, setChoice] = useState(null);
  const [price, setPrice] = useState(null);
  const [penalty, setPenalty] = useState(null);
  const [err, setErr] = useState({});
  const [pending, setPending] = useState(false);
  const rid = useRef(newId());
  if (!q.data) return <div className="page" aria-busy="true"><div className="sk" style={{ height: 300 }} /></div>;

  const d = q.data;
  const still = Math.max(0, Math.round(d.unsold.still_safe_t));
  const chance = (firm) => 1 - probBelow(d.quantiles, firm + d.committed_t);
  const fpo = d.price?.fpo || 1;
  const priceV = price ?? String(Math.round(fpo * 10) / 10);
  const penaltyV = penalty ?? String(Math.round((fpo * 350) / 500) * 500);
  const opts = still <= 0
    ? [{ v: "optional", firm: 0, opt: ask, title: t("prop.optOnly", { t: ask }), sub: t("prop.optOnlySub") },
      { v: "all", firm: ask, opt: 0, title: t("prop.all", { t: ask }), sub: t("prop.allPast") }]
    : ask <= still
      ? [{ v: "all", firm: ask, opt: 0, title: t("prop.all", { t: ask }), sub: t("prop.within") }]
      : [{ v: "split", firm: still, opt: ask - still, title: t("prop.split", { firm: still, extra: ask - still }), sub: t("prop.splitSub") },
        { v: "all", firm: ask, opt: 0, title: t("prop.all", { t: ask }), sub: t("prop.allSub") },
        { v: "safe", firm: still, opt: 0, title: t("prop.safe", { t: still }), sub: t("prop.safeSub") }];
  const sel = opts.find((o) => o.v === choice) || opts[0];

  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (buyer.trim().length < 2) er.buyer = t("prop.err.buyer");
    if (!(num(priceV) > 0)) er.price = t("nr.err.price");
    if (num(penaltyV) == null || num(penaltyV) < 0) er.penalty = t("nr.err.penalty");
    setErr(er);
    if (Object.keys(er).length) return;
    setPending(true);
    try {
      const base = { buyer: buyer.trim(), crop, grade_rule: grade, price_per_kg: num(priceV), penalty_per_tonne: num(penaltyV),
        request_id: rid.current };
      if (sel.firm > 0) await api("/requests", { method: "POST", body: { ...base, volume_t: sel.firm, kind: "firm", optional_t: sel.opt || null } });
      else await api("/contracts", { method: "POST", body: { ...base, volume_t: sel.opt, kind: "optional", penalty_per_tonne: 0 } });
      invalidate("/");
      toast(t("prop.done", { buyer: buyer.trim() }));
      go("/");
    } catch (er2) { toast(errorText(t, er2), { kind: "error" }); } finally { setPending(false); }
  };

  return (
    <div className="page narrow">
      <Link to="/" className="back-link"><ArrowLeft size={18} aria-hidden="true" />{t("prop.back", { crop: lower })}</Link>
      <h1 className="h-serif h1">{t("prop.title", { t: ask, crop: lower, grade: grade === "A" ? t("grade.Aonly") : t("grade.AB") })}</h1>
      <form className="stack" onSubmit={submit} noValidate>
        <Field label={t("prop.buyer")} error={err.buyer}>
          <input className="input" value={buyer} onChange={(e) => { setBuyer(e.target.value); setErr((x) => ({ ...x, buyer: null })); }} data-autofocus />
        </Field>
        <fieldset className="radio-cards">
          <legend className="label">{t("prop.offer")}</legend>
          {opts.map((o) => {
            const p = o.firm > 0 ? chance(o.firm) : 1;
            const good = p >= 0.9;
            return (
              <label key={o.v} className={`rc ${sel.v === o.v ? "on" : ""}`}>
                <input type="radio" name="offer" checked={sel.v === o.v} onChange={() => setChoice(o.v)} />
                <span className="grow">
                  <b>{o.title}</b>
                  <span className="small muted" style={{ display: "block" }}>{o.sub}</span>
                  {o.firm > 0 && <span className={`small ${good ? "tone-good" : "tone-clay"}`} style={{ display: "block", fontWeight: 600 }}>{t("prop.firmPart")}{seasonsText(t, p).toLowerCase()}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
        <Details title={t("prop.terms", { price: priceV, penalty: t0(num(penaltyV)) })}>
          <div className="fields-2">
            <Field label={t("nr.price")} error={err.price}><NumInput value={priceV} onChange={setPrice} affix="₹" pre /></Field>
            <Field label={t("nr.penalty")} error={err.penalty}><NumInput value={penaltyV} onChange={setPenalty} affix="₹" pre /></Field>
          </div>
        </Details>
        <p className="muted" style={{ margin: 0 }}>{t("prop.board")}</p>
        <div><Button type="submit" variant="primary" pending={pending}>{t("prop.record")}</Button></div>
      </form>
    </div>
  );
}
