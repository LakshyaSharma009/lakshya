// Promised to buyers (design "Option A"): every contract, grouped by crop, with how sure each one is and what has
// been delivered against it. Proposed contracts can be signed (after the board signs) or removed, with undo.
import { useState } from "react";
import { Link, cropName, useApp } from "../App.jsx";
import { useT } from "../i18n.jsx";
import { api, clearPostCache, fmtDate, inr, invalidate, mutateCache, t0, t1, useQuery } from "../lib.js";
import { Button, Dialog, errorText, useToast } from "../ui.jsx";
import { seasonsText } from "./Home.jsx";

const FIELDS = ["buyer", "crop", "grade_rule", "window_start", "window_end", "volume_t", "kind", "price_per_kg", "penalty_per_tonne",
  "distress_price_per_kg", "request_id"];

function detail(t, c) {
  const win = c.window_start && c.window_end ? t("pr.window", { a: fmtDate(c.window_start), b: fmtDate(c.window_end) }) : t("pr.whole");
  const pen = c.kind === "optional" || !c.penalty_per_tonne ? t("ct.noPenalty") : t("ct.penalty", { inr: inr(c.penalty_per_tonne, { compact: false }) });
  return [`${t0(c.volume_t)} t${c.kind === "optional" ? ` ${t("pr.optional")}` : ""}`, c.grade_rule === "A" ? t("grade.A") : t("grade.AB"),
    win, `₹${t1(c.price_per_kg)}/kg`, pen].join(" · ");
}

export default function Requests() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const path = "/contracts";
  const q = useQuery(path);
  const [crop, setCrop] = useState("all");
  const [status, setStatus] = useState("all");
  const [confirm, setConfirm] = useState(null);
  const [pending, setPending] = useState(false);
  const refresh = () => { clearPostCache(); invalidate("/contracts", "/ledger", "/home", "/alerts", "/crops"); };

  const sign = async () => {
    setPending(true);
    try {
      await api(`/contracts/${confirm.id}/sign`, { method: "POST" });
      mutateCache(path, (d) => ({ ...d, contracts: d.contracts.map((x) => (x.id === confirm.id ? { ...x, status: "signed" } : x)) }));
      toast(t("ct.signedToast", { buyer: confirm.buyer }));
      setConfirm(null);
      refresh();
    } catch (e) { toast(errorText(t, e), { kind: "error" }); } finally { setPending(false); }
  };
  const remove = async (c) => {
    try {
      await api(`/contracts/${c.id}`, { method: "DELETE" });
      mutateCache(path, (d) => ({ ...d, contracts: d.contracts.filter((x) => x.id !== c.id) }));
      toast(t("ct.removed", { buyer: c.buyer }), { undo: () => restore(c) });
      refresh();
    } catch (e) { toast(errorText(t, e), { kind: "error" }); }
  };
  const restore = async (c) => {
    try {
      const body = Object.fromEntries(Object.entries(c).filter(([k, v]) => FIELDS.includes(k) && v != null));
      await api("/contracts", { method: "POST", body: { ...body, request_id: null } });
      toast(t("ct.restored"));
      refresh();
    } catch (e) { toast(errorText(t, e), { kind: "error" }); }
  };

  const all = q.data?.contracts || [];
  const shown = all.filter((c) => (crop === "all" || c.crop === crop) && (status === "all" || c.status === status));
  const groups = meta.crops.map((cr) => {
    const rows = shown.filter((c) => c.crop === cr.key);
    if (!rows.length) return null;
    const mine = all.filter((c) => c.crop === cr.key && c.kind === "firm");
    const signed = mine.filter((c) => c.status === "signed").reduce((s, c) => s + c.volume_t, 0);
    const prop = mine.filter((c) => c.status !== "signed").reduce((s, c) => s + c.volume_t, 0);
    return { key: cr.key, rows, signed, prop, p: q.data.crops?.[cr.key]?.p_signed_met };
  }).filter(Boolean);
  const name = (k) => cropName(meta, k, lang);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h-serif h1 big">{t("sh.promised")}</h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>{t("ct.sub")}</p>
        </div>
        <Link to={crop === "all" ? "/requests/new" : `/requests/new?crop=${crop}`} className="btn primary">{t("ct.asking")}</Link>
      </div>
      <div className="row wrap" style={{ gap: "12px 20px" }}>
        <label className="row" style={{ fontWeight: 600 }}>{t("ct.crop")}
          <select className="input" style={{ width: "auto" }} value={crop} onChange={(e) => setCrop(e.target.value)}>
            <option value="all">{t("ct.allCrops")}</option>
            {meta.crops.map((c) => <option key={c.key} value={c.key}>{name(c.key)}</option>)}
          </select>
        </label>
        <div className="seg" role="group" aria-label={t("ct.status")}>
          {["all", "proposed", "signed"].map((k) => (
            <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}>{t(`ct.st.${k}`)}</button>
          ))}
        </div>
      </div>

      {!q.data && <section className="card" aria-busy="true" style={{ minHeight: 240 }} />}
      {groups.map((g) => (
        <section key={g.key} className="card box rise" aria-label={name(g.key)}>
          <div className="row between wrap" style={{ alignItems: "baseline" }}>
            <h2 className="h-serif h2b">{name(g.key)}</h2>
            {g.p != null && g.signed > 0 && (
              <span className={g.p >= 0.9 ? "tone-good" : "tone-clay"} style={{ fontWeight: 600, fontSize: 15 }}>
                {t("ct.allSigned")}{seasonsText(t, g.p).toLowerCase()}</span>
            )}
          </div>
          <p className="muted" style={{ margin: "-8px 0 0" }}>
            {g.prop > 0 ? t("ct.sumProp", { s: t0(g.signed), p: t0(g.prop) }) : t("ct.sum", { s: t0(g.signed) })}</p>
          <ul className="ct-list">
            {g.rows.map((c) => {
              const firm = c.kind === "firm";
              const done = c.delivered_t || 0;
              return (
                <li key={c.id} className="ct-row">
                  <div className="ct-main">
                    <div className="row wrap" style={{ gap: 10 }}>
                      <b style={{ fontSize: 17 }}>{c.buyer}</b>
                      <span className={`sev-pill ${c.status === "signed" ? "low" : "plain"}`}>{t(c.status === "signed" ? "pr.statusSigned" : "pr.statusProposed")}</span>
                    </div>
                    <div className="small muted" style={{ marginTop: 4 }}>{detail(t, c)}</div>
                  </div>
                  {firm ? (
                    <div className="ct-prog">
                      <div className="row between small"><span className="muted">{t("ct.delivered")}</span><b className="tnum">{t("ct.ofT", { a: t1(done), b: t0(c.volume_t) })}</b></div>
                      <div className="bar" role="img" aria-label={t("ct.deliveredLabel", { a: t1(done), b: t0(c.volume_t) })}>
                        <div style={{ width: `${Math.min(100, (done / c.volume_t) * 100)}%` }} />
                      </div>
                      {c.p_met != null && <div className={`small ${c.p_met >= 0.9 ? "tone-good" : "tone-clay"}`} style={{ fontWeight: 600, marginTop: 6 }}>{seasonsText(t, c.p_met)}</div>}
                    </div>
                  ) : <div className="ct-prog small muted">{t("ct.optionalNote")}</div>}
                  {c.status !== "signed" && (
                    <div className="row wrap">
                      <Button onClick={() => setConfirm(c)}>{t("pr.markSigned")}</Button>
                      <Button variant="ghost" aria-label={t("ct.removeLabel", { buyer: c.buyer })} onClick={() => remove(c)}>{t("ct.remove")}</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {q.data && groups.length === 0 && (
        <section className="card empty-hero">
          <h2 className="h-serif h2b">{t("ct.empty")}</h2>
          <p className="muted">{t("ct.emptyBody")}</p>
          <Link to="/" className="btn primary">{t("ct.goSeason")}</Link>
        </section>
      )}
      <Dialog open={!!confirm} onClose={() => !pending && setConfirm(null)} title={t("pr.confirmTitle")}
        actions={<><Button onClick={() => setConfirm(null)} disabled={pending}>{t("pr.notYet")}</Button>
          <Button variant="primary" pending={pending} onClick={sign}>{t("pr.yesSigned")}</Button></>}>
        {confirm && <p>{t("pr.confirmBody", { buyer: confirm.buyer, t: t0(confirm.volume_t), crop: name(confirm.crop).toLowerCase() })}</p>}
      </Dialog>
    </div>
  );
}
