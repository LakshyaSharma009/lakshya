// Settings › Crop list: crop requests from field staff (merge, add or reject), the crops with their other names,
// and adding a crop. One crop, many names: "tamatar" and "tomatoes" stay names of Tomato, never new crops.
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { cropName, useApp } from "../../App.jsx";
import { matchCrops } from "../../cropmatch.js";
import { useT } from "../../i18n.jsx";
import { api, clearPostCache, invalidate, useQuery } from "../../lib.js";
import { Button, Dialog, Field, Loadable, NumInput, Sheet, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";

const refresh = () => { clearPostCache(); invalidate("/"); };
const SHOWN = 8;

export function CropsCard() {
  const { t } = useT();
  const q = useQuery("/crop-list");
  const [adding, setAdding] = useState(null); // null | { prefill, ids }
  const [editing, setEditing] = useState(null);
  const [all, setAll] = useState(false);
  return (
    <section className="card stack" aria-labelledby="crops-h">
      <div className="row between wrap">
        <h2 className="card-title" id="crops-h">{t("cl.title")}</h2>
        <Button onClick={() => setAdding({ prefill: {} })}><Plus size={18} aria-hidden="true" />{t("cl.add")}</Button>
      </div>
      <Loadable q={q} skeleton={<SkeletonBlock lines={4} />}>
        {(d) => (
          <>
            {d.requests.length > 0 && <Requests requests={d.requests} crops={d.crops} onAdd={setAdding} />}
            <div className="table-wrap">
              <table className="table">
                <caption className="sr-only">{t("cl.title")}</caption>
                <thead><tr>
                  <th scope="col">{t("common.crop")}</th><th scope="col">{t("cl.other")}</th>
                  <th scope="col" className="r">{t("cl.plots")}</th><th scope="col"><span className="sr-only">{t("cl.edit")}</span></th>
                </tr></thead>
                <tbody>
                  {(all ? d.crops : d.crops.slice(0, SHOWN)).map((c) => (
                    <tr key={c.key}>
                      <th scope="row">{c.name}<div className="small muted" lang="kn">{c.name_kn}</div></th>
                      <td>{c.aliases.length ? c.aliases.join(", ") : <span className="muted">-</span>}</td>
                      <td className="r tnum">{c.plots_this_season}</td>
                      <td className="r"><Button variant="ghost" onClick={() => setEditing(c)} aria-label={t("cl.editFor", { crop: c.name })}>{t("cl.edit")}</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.crops.length > SHOWN && !all && (
              <div><Button variant="ghost" onClick={() => setAll(true)}>{t("cl.showAll", { n: d.crops.length })}</Button></div>
            )}
          </>
        )}
      </Loadable>
      <AddCrop open={!!adding} prefill={adding?.prefill} ids={adding?.ids} onClose={() => setAdding(null)} />
      <EditNames crop={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function Requests({ requests, crops, onAdd }) {
  const { t } = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [other, setOther] = useState({});
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); refresh(); } catch (err) { toast(errorText(t, err), { kind: "error" }); } finally { setBusy(null); }
  };
  const merge = (r, crop, note) => run(`${r.name}:merge`, async () => {
    const res = await api("/crop-requests/resolve", { method: "POST", body: { ids: r.ids, crop, note } });
    const name = crops.find((c) => c.key === crop)?.name || crop;
    toast(t("cl.merged", { n: res.saved, crop: name }));
    if (res.failed.length) toast(t("cl.someFailed", { n: res.failed.length, msg: res.failed[0].message }), { kind: "error", ms: 9000 });
  });
  const reject = (r) => run(`${r.name}:reject`, async () => {
    await api("/crop-requests/reject", { method: "POST", body: { ids: r.ids } });
    toast(t("cl.rejected", { name: r.name }));
  });
  return (
    <div className="stack-sm" aria-labelledby="req-h">
      <h3 className="section-title" id="req-h">{t("cl.requests")} <span className="muted tnum">{requests.length}</span></h3>
      <ul className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {requests.map((r) => (
          <li key={r.name} className="list-item wrap">
            <div className="grow" style={{ minWidth: 220 }}>
              <b>"{r.name}"</b> <span className="muted">· {t("cl.reports", { n: r.count })}</span>
              {r.suggest && <div className="small">{t("cl.looksLike", { crop: r.suggest.name })}</div>}
              {!r.suggest && r.standard && <div className="small muted">{t("cl.standard", { crop: r.standard.name, kn: r.standard.name_kn })}</div>}
            </div>
            <div className="row wrap">
              {r.suggest && (
                <Button variant="primary" pending={busy === `${r.name}:merge`} onClick={() => merge(r, r.suggest.key, r.suggest.note)}>
                  {t("cl.mergeInto", { crop: r.suggest.name })}
                </Button>
              )}
              <Button variant={r.suggest ? "" : "primary"} onClick={() => onAdd({
                ids: r.ids,
                prefill: r.standard ? { name: r.standard.name, name_kn: r.standard.name_kn, aliases: r.standard.aliases.join(", "), key: r.standard.key } : { name: r.name },
              })}>
                {r.standard && !r.suggest ? t("cl.addNamed", { crop: r.standard.name }) : t("cl.addNew")}
              </Button>
              <label className="sr-only" htmlFor={`m-${r.name}`}>{t("cl.mergeOther")}</label>
              <select id={`m-${r.name}`} className="input" style={{ width: "auto", minWidth: 150 }} value={other[r.name] || ""}
                onChange={(e) => { setOther((o) => ({ ...o, [r.name]: e.target.value })); if (e.target.value) merge(r, e.target.value, null); }}>
                <option value="">{t("cl.mergeOther")}</option>
                {crops.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
              </select>
              <Button variant="ghost" pending={busy === `${r.name}:reject`} onClick={() => reject(r)}>{t("cl.reject")}</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const EMPTY = { name: "", name_kn: "", aliases: "", key: null, yield: "", sowStart: "", sowDays: "30", duration: "", weeks: "3", mandi: "", fpo: "" };

function AddCrop({ open, prefill, ids, onClose }) {
  const { meta } = useApp();
  const { t, lang } = useT();
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [clash, setClash] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open) return;
    setF({ ...EMPTY, ...(prefill || {}) });
    setQ(prefill?.name || "");
    setErrors({}); setClash(null); setConfirm(false);
  }, [open, prefill]);
  const found = useQuery(open && q.trim().length >= 2 && !f.key ? `/crop-search?q=${encodeURIComponent(q.trim())}` : null);
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: null })); };
  const already = found.data?.crops.find((c) => c.rank <= 1);
  // The ready-made list of common crops not yet in this FPO: all of it before anything is typed, then filtered.
  const standard = useQuery(open ? "/crop-list" : null).data?.standard || [];
  const picks = q.trim() ? matchCrops(q, standard, standard.length).map((m) => m.crop) : standard;
  const pick = (s) => { setF((x) => ({ ...x, name: s.name, name_kn: s.name_kn, aliases: s.aliases.join(", "), key: s.key })); setQ(s.name); setErrors((e) => ({ ...e, name: null })); };

  const save = async (e) => {
    e.preventDefault();
    const er = {};
    if (f.name.trim().length < 2) er.name = t("cl.err.name");
    if (!(num(f.yield) > 0 && num(f.yield) <= 100)) er.yield = t("cl.err.yield");
    if (!f.sowStart) er.sowStart = t("cl.err.sowStart");
    if (!(num(f.duration) >= 20 && num(f.duration) <= 400)) er.duration = t("cl.err.duration");
    if (!(num(f.sowDays) >= 1 && num(f.sowDays) <= 120)) er.sowDays = t("cl.err.sowDays");
    if (!(num(f.weeks) >= 1 && num(f.weeks) <= 26)) er.weeks = t("cl.err.weeks");
    for (const k of ["mandi", "fpo"]) if (!(num(f[k]) > 0 && num(f[k]) < 1000)) er[k] = t("set.err.price");
    setErrors(er);
    if (Object.values(er).some(Boolean)) { showFirstError(); return; }
    setPending(true);
    try {
      const body = {
        name: f.name.trim(), name_kn: f.name_kn.trim() || null, key: f.key || null,
        aliases: f.aliases.split(",").map((a) => a.trim()).filter(Boolean), yield_t_per_acre: num(f.yield),
        sow_start: f.sowStart, sow_days: num(f.sowDays), duration_days: num(f.duration), harvest_weeks: num(f.weeks),
        mandi_price: num(f.mandi), fpo_price: num(f.fpo), confirm_new: confirm,
      };
      const res = await api("/crop-list", { method: "POST", body });
      let msg = t("cl.added", { crop: res.name });
      if (ids?.length) {
        const r = await api("/crop-requests/resolve", { method: "POST", body: { ids, crop: res.key } });
        msg = t("cl.addedSaved", { crop: res.name, n: r.saved });
      }
      refresh();
      toast(msg);
      onClose();
    } catch (err) {
      const m = err.message || "";
      if (/looks like/i.test(m)) setClash(m);
      else toast(errorText(t, err), { kind: "error" });
    } finally { setPending(false); }
  };

  return (
    <Sheet open={open} onClose={onClose} title={t("cl.add")}>
      <form className="form" onSubmit={save} noValidate>
        <p className="help">{t("cl.newNote")}</p>
        <Field label={t("cl.name")} error={errors.name}
          warn={already ? t("cl.already", { crop: cropName(meta, already.key, lang) }) : null}>
          <input className="input" value={f.name} autoComplete="off"
            onChange={(e) => { set("name")(e.target.value); setQ(e.target.value); setF((x) => ({ ...x, name: e.target.value, key: null })); setClash(null); }} />
        </Field>
        {!f.key && !already && picks.length > 0 && (
          <div className="stack-sm">
            <p className="small muted" id="cl-std">{t("cl.pickStandard", { n: picks.length })}</p>
            <div className="cf-chips cl-std" role="group" aria-labelledby="cl-std">
              {picks.map((s) => (
                <button key={s.key} type="button" className="cp-chip" onClick={() => pick(s)}>
                  {s.name} <span lang="kn" className="muted">{s.name_kn}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="fields-2">
          <Field label={t("cl.nameKn")}><input className="input" lang="kn" value={f.name_kn} onChange={(e) => set("name_kn")(e.target.value)} /></Field>
          <Field label={t("cl.otherComma")}><input className="input" value={f.aliases} onChange={(e) => set("aliases")(e.target.value)} /></Field>
        </div>
        <div className="fields-2">
          <Field label={t("cl.yield")} error={errors.yield}><NumInput value={f.yield} onChange={set("yield")} affix="t/acre" /></Field>
          <Field label={t("cl.sowStart")} error={errors.sowStart}><input className="input" type="date" value={f.sowStart} onChange={(e) => set("sowStart")(e.target.value)} /></Field>
          <Field label={t("cl.sowDays")} error={errors.sowDays}><NumInput value={f.sowDays} onChange={set("sowDays")} affix={t("cl.days")} /></Field>
          <Field label={t("cl.duration")} error={errors.duration}><NumInput value={f.duration} onChange={set("duration")} affix={t("cl.days")} /></Field>
          <Field label={t("cl.weeks")} error={errors.weeks}><NumInput value={f.weeks} onChange={set("weeks")} affix={t("cl.weeksUnit")} /></Field>
          <Field label={t("cl.mandi")} error={errors.mandi}><NumInput value={f.mandi} onChange={set("mandi")} affix={t("common.perKgShort")} /></Field>
          <Field label={t("cl.fpo")} error={errors.fpo}><NumInput value={f.fpo} onChange={set("fpo")} affix={t("common.perKgShort")} /></Field>
        </div>
        {clash && (
          <div className="note risk" role="alert" style={{ flexDirection: "column" }}>
            <p>{clash}</p>
            <label className="check"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />{t("cl.confirmNew")}</label>
          </div>
        )}
        <div className="sticky-actions">
          <Button type="submit" variant="primary" pending={pending} disabled={!!already}>{ids?.length ? t("cl.addAndSave", { n: ids.length }) : t("cl.add")}</Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
        </div>
      </form>
    </Sheet>
  );
}

function EditNames({ crop, onClose }) {
  const { t } = useT();
  const toast = useToast();
  const [aliases, setAliases] = useState("");
  const [kn, setKn] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  useEffect(() => { if (crop) { setAliases(crop.aliases.join(", ")); setKn(crop.name_kn); setError(null); } }, [crop]);
  const save = async () => {
    setPending(true); setError(null);
    try {
      await api(`/crop-list/${crop.key}`, { method: "PUT", body: {
        aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean), ...(crop.custom ? { name_kn: kn.trim() } : {}),
      } });
      refresh();
      toast(t("cl.namesSaved", { crop: crop.name }));
      onClose();
    } catch (err) { setError(errorText(t, err)); } finally { setPending(false); }
  };
  return (
    <Dialog open={!!crop} onClose={onClose} title={crop ? crop.name : ""}
      actions={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" pending={pending} onClick={save}>{t("common.save")}</Button></>}>
      <div className="stack">
        {crop?.custom && <Field label={t("cl.nameKn")}><input className="input" lang="kn" value={kn} onChange={(e) => setKn(e.target.value)} /></Field>}
        <Field label={t("cl.otherComma")} error={error}>
          <textarea className="input" value={aliases} onChange={(e) => setAliases(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
