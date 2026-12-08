// Settings: FPO details, prices, the date (and so each crop's stage), data sources, retraining and closing the season.
import { useEffect, useState } from "react";
import { cropName, useApp } from "../../App.jsx";
import { useT } from "../../i18n.jsx";
import { api, clearPostCache, fmtLong, invalidate, setPin, useQuery } from "../../lib.js";
import { Button, Dialog, Field, Loadable, Note, NumInput, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { CropsCard } from "./CropList.jsx";

const everything = () => { clearPostCache(); invalidate("/"); };

export default function Settings() {
  const { t } = useT();
  const q = useQuery("/settings");
  return (
    <div className="page">
      <RecordHead title={t("record.settings")} />
      <Loadable q={q} skeleton={<SkeletonBlock lines={8} h={28} />}>
        {(s) => (
          <div className="stack">
            <FpoCard s={s} />
            <CropsCard />
            <PricesCard s={s} />
            <DateCard s={s} />
            <SourcesCard s={s} />
            <ModelsCard s={s} reload={q.reload} />
          </div>
        )}
      </Loadable>
    </div>
  );
}

function FpoCard({ s }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [name, setName] = useState(s.fpo_name);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) { setError(t("set.err.fpoName")); return; }
    setPending(true); setError(null);
    try {
      await api("/settings", { method: "PUT", body: { fpo_name: name.trim() } });
      everything();
      toast(t("set.fpoSaved"));
    } catch (err) { setError(errorText(t, err)); }
    finally { setPending(false); }
  };
  return (
    <form className="card form" onSubmit={save} noValidate aria-labelledby="fpo-h">
      <h2 className="card-title" id="fpo-h">{t("set.fpo")}</h2>
      <Field label={t("set.fpoName")} error={error}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" style={{ maxWidth: 420 }} />
      </Field>
      <dl className="facts">
        <div><dt>{t("set.season")}</dt><dd>{fmtLong(s.season_window[0])} – {fmtLong(s.season_window[1])}</dd></div>
        <div><dt>{t("set.villages")}</dt><dd>{meta.villages.length}: {meta.villages.map((v) => v.name).join(", ")}</dd></div>
      </dl>
      <div className="row wrap">
        <Button type="submit" variant="primary" pending={pending}>{t("set.saveFpo")}</Button>
        <Button onClick={() => { setPin(""); window.location.assign("/"); }}>{t("set.signOut")}</Button>
      </div>
    </form>
  );
}

function PricesCard({ s }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [prices, setPrices] = useState(() => Object.fromEntries(Object.entries(s.fpo_prices).map(([k, v]) => [k, String(v)])));
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    const er = {};
    for (const [k, v] of Object.entries(prices)) if (!(num(v) > 0 && num(v) < 1000)) er[k] = t("set.err.price");
    setErrors(er);
    if (Object.values(er).some(Boolean)) showFirstError();
    if (Object.keys(er).length) return;
    setPending(true);
    try {
      await api("/settings", { method: "PUT", body: { fpo_prices: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, num(v)])) } });
      everything();
      toast(t("set.pricesSaved"));
    } catch (err) { toast(errorText(t, err), { kind: "error" }); }
    finally { setPending(false); }
  };
  return (
    <form className="card form" onSubmit={save} noValidate aria-labelledby="price-h">
      <h2 className="card-title" id="price-h">{t("set.prices")}</h2>
      <p className="help">{t("set.pricesHelp")}</p>
      <div className="fields-3">
        {meta.crops.map((c) => (
          <Field key={c.key} label={cropName(meta, c.key, lang)} error={errors[c.key]}>
            <NumInput value={prices[c.key]} onChange={(v) => setPrices((p) => ({ ...p, [c.key]: v }))} affix={t("common.perKgShort")} />
          </Field>
        ))}
      </div>
      <div><Button type="submit" variant="primary" pending={pending}>{t("set.savePrices")}</Button></div>
    </form>
  );
}

function DateCard({ s }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [day, setDay] = useState(s.demo_date);
  const [over, setOver] = useState(() => ({ ...Object.fromEntries(meta.crops.map((c) => [c.key, "auto"])), ...s.stage_override }));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    if (!day || day < s.season_window[0] || day > s.season_window[1]) { setError(t("set.err.date", { a: fmtLong(s.season_window[0]), b: fmtLong(s.season_window[1]) })); return; }
    setPending(true); setError(null);
    try {
      await api("/settings", { method: "PUT", body: { demo_date: day, stage_override: Object.fromEntries(Object.entries(over).map(([k, v]) => [k, v === "auto" ? null : v])) } });
      everything();
      toast(t("set.dateSaved"));
    } catch (err) { setError(errorText(t, err)); }
    finally { setPending(false); }
  };
  return (
    <form className="card form" onSubmit={save} noValidate aria-labelledby="date-h">
      <h2 className="card-title" id="date-h">{t("set.date")}</h2>
      <p className="help">{s.demo_mode ? t("set.dateHelpDemo") : t("set.dateHelp")}</p>
      <Field label={t("set.today")} error={error}>
        <input className="input" type="date" value={day} min={s.season_window[0]} max={s.season_window[1]} onChange={(e) => setDay(e.target.value)} style={{ maxWidth: 260 }} />
      </Field>
      <div className="fields-3">
        {meta.crops.map((c) => (
          <Field key={c.key} label={t("set.stageFor", { crop: cropName(meta, c.key, lang) })}
            help={t("set.fromDate", { stage: t(`stage.${s.stages[c.key].derived}`) })}>
            <select className="input" value={over[c.key] || "auto"} onChange={(e) => setOver((o) => ({ ...o, [c.key]: e.target.value }))}>
              <option value="auto">{t("set.auto")}</option>
              {["sowing", "mid", "preharvest"].map((st) => <option key={st} value={st}>{t(`stage.${st}`)}</option>)}
            </select>
          </Field>
        ))}
      </div>
      <div><Button type="submit" variant="primary" pending={pending}>{t("set.saveDate")}</Button></div>
    </form>
  );
}

function SourcesCard({ s }) {
  const { t } = useT();
  const rows = [["rainfall", t("src.rain")], ["mandi_prices", t("src.prices")], ["satellite", t("src.sat")]];
  return (
    <section className="card" aria-labelledby="src-h">
      <h2 className="card-title" id="src-h" style={{ marginBottom: 10 }}>{t("set.sources")}</h2>
      <ul className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {rows.map(([k, label]) => {
          const d = s.data_sources[k] || { status: "simulated" };
          return (
            <li key={k} className="list-item">
              <div className="grow"><b>{label}</b>
                <div className="small muted">{d.status === "real" ? t("src.realFrom", { source: d.source, date: d.updated ? fmtLong(d.updated) : "-" }) : t("src.simulatedBody")}</div>
              </div>
              <span className={`chip ${d.status === "real" ? "st-ok" : "proposed"}`}>{d.status === "real" ? t("src.real") : t("src.simulated")}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ModelsCard({ s, reload }) {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const [job, setJob] = useState(s.job);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState(null);
  const [closed, setClosed] = useState(null);
  const running = job?.state === "running";

  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(async () => {
      try {
        const j = await api("/retrain");
        setJob(j);
        if (j.state !== "running") {
          everything();
          reload();
          toast(j.state === "done" ? t("set.retrainDone") : t("set.retrainFailed", { msg: j.error || "" }), { kind: j.state === "done" ? "" : "error" });
        }
      } catch { /* keep polling */ }
    }, 1000);
    return () => clearInterval(id);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  const retrain = async () => {
    try { setJob(await api("/retrain", { method: "POST" })); }
    catch (err) { toast(errorText(t, err), { kind: "error" }); }
  };

  const close = async () => {
    setClosing(true); setCloseError(null);
    try {
      const r = await api("/season/close", { method: "POST" });
      setClosed(r);
      setCloseOpen(false);
      setJob(await api("/retrain"));
      everything();
    } catch (err) { setCloseError(errorText(t, err)); }
    finally { setClosing(false); }
  };

  return (
    <section className="card stack" aria-labelledby="model-h">
      <h2 className="card-title" id="model-h">{t("set.models")}</h2>
      <p className="small">{t("set.trained", { n: s.models.seasons.length, date: s.models.trained_at ? fmtLong(s.models.trained_at.slice(0, 10)) : "-" })}</p>
      <p className="help">{t("set.retrainHelp")}</p>
      {running && (
        <div className="stack-sm" role="status" aria-live="polite">
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}
            aria-label={t("set.retraining")}>
            <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          <span className="small">{t("set.progress", { pct: Math.round(job.progress * 100), label: job.label })}</span>
        </div>
      )}
      {job?.state === "failed" && <Note kind="risk" role="alert">{t("set.retrainFailed", { msg: job.error || "" })}</Note>}
      {closed && <Note kind="good" role="status">{t("set.closedNote", { year: closed.closed, next: closed.new_year, d: closed.from_deliveries, s: closed.from_simulation, n: closed.not_delivered })}</Note>}
      <div className="row wrap">
        <Button onClick={retrain} pending={running} disabled={running}>{running ? t("set.retraining") : t("set.retrain")}</Button>
        <Button variant="danger" onClick={() => { setCloseError(null); setCloseOpen(true); }} disabled={running}>{t("set.close", { year: meta.year })}</Button>
      </div>
      <Dialog open={closeOpen} onClose={() => !closing && setCloseOpen(false)} title={t("set.closeTitle", { year: meta.year })}
        actions={<>
          <Button onClick={() => setCloseOpen(false)} disabled={closing} data-autofocus>{t("common.cancel")}</Button>
          <Button variant="danger" pending={closing} onClick={close}>{t("set.closeConfirm")}</Button>
        </>}>
        <div className="stack">
          <p>{t("set.closeBody", { year: meta.year, next: meta.year + 1 })}</p>
          {s.demo_mode && <p className="small muted">{t("set.closeDemo")}</p>}
          {closeError && <div className="note risk" role="alert">{closeError}</div>}
        </div>
      </Dialog>
    </section>
  );
}

