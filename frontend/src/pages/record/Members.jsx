// Members: search by name, village or the last digits of a phone number; add and edit.
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Link, cropName, useApp } from "../../App.jsx";
import { CropPicker } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, qs, t1, useDebounced, useQuery } from "../../lib.js";
import { Button, Details, Field, FieldGroup, Loadable, NumInput, Seg, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { changedData } from "./Sowing.jsx";

export default function Members() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const [text, setText] = useState("");
  const [village, setVillage] = useState("");
  const [crop, setCrop] = useState("");
  const [sort, setSort] = useState("name");
  const [limit, setLimit] = useState(30);
  const q = useDebounced(text.trim(), 250);
  useEffect(() => setLimit(30), [q, village, crop, sort]);
  const res = useQuery(`/members${qs({ q, limit, village: village || undefined, crop: crop || undefined, sort })}`);
  const [edit, setEdit] = useState(null); // null | "new" | member
  const filtered = !!(q || village || crop);
  const total = res.data && !filtered ? res.data.total : null;
  const all = useQuery("/members?limit=1");
  const open = (m) => { setEdit(m); window.scrollTo({ top: 0, behavior: "smooth" }); };
  return (
    <>
      <RecordHead title={t("record.members")}
        sub={all.data ? t("mem.sub", { n: all.data.total, v: meta.villages.length }) : null}
        right={<div className="row wrap">
          <Link to="/record/import" className="btn">{t("rec.import")}</Link>
          <Button variant="primary" onClick={() => open("new")}><Plus size={18} aria-hidden="true" />{t("mem.add")}</Button>
        </div>} />
      {edit && (
        <section className="form-box rise" aria-labelledby="ed-h" style={{ borderColor: "var(--forest-600)" }}>
          <h2 id="ed-h" className="h-serif h2b">{edit === "new" ? t("mem.add") : t("mem.editTitle", { name: edit.name })}</h2>
          <MemberForm key={edit === "new" ? "new" : edit.member_id} member={edit === "new" ? null : edit} start={edit === "new" ? text.trim() : ""} onDone={() => setEdit(null)} />
        </section>
      )}
      <section className="form-box" aria-label={t("record.members")} role="search">
        <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
          placeholder={t("mem.searchPh")} aria-label={t("mem.search")} />
        <div className="row wrap" style={{ gap: 12 }}>
          <label style={{ flex: "1 1 180px" }}><span className="sr-only">{t("mem.village")}</span>
            <select className="input" value={village} onChange={(e) => setVillage(e.target.value)}>
              <option value="">{t("mem.allVillages")}</option>
              {meta.villages.map((v) => <option key={v.cluster_id} value={v.cluster_id}>{v.name}</option>)}
            </select>
          </label>
          <div style={{ flex: "1 1 180px" }}>
            <CropPicker block id="mem-crop" value={crop} onChange={setCrop} label={t("mem.cropSeason")}
              extra={[{ value: "", label: t("mem.anyCrop") }, { value: "none", label: t("mem.noPlots") }]} />
          </div>
          <label style={{ flex: "1 1 180px" }}><span className="sr-only">{t("filter.sort")}</span>
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
              {["name", "village", "joined", "area"].map((k) => <option key={k} value={k}>{t(`mem.sortBy.${k}`)}</option>)}
            </select>
          </label>
        </div>
        <Loadable q={res} skeleton={<SkeletonBlock lines={8} h={26} />}
          empty={(d) => d.total === 0 && (
            <p className="muted" style={{ margin: 0, padding: "20px 0", borderTop: "1px solid var(--line)" }}>
              {t("mem.noMatchShort")} {text.trim() && <button type="button" className="linkish" onClick={() => open("new")}>{t("mem.addNamed", { q: text.trim() })}</button>}
            </p>
          )}>
          {(d) => (
            <>
              <div>
                {d.members.map((m) => (
                  <div key={m.member_id} className="mrow">
                    <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                      <b style={{ fontSize: 17 }}>{m.name}</b> <span className="muted">#{m.member_id}</span>
                      <div className="muted" style={{ fontSize: 15, marginTop: 2 }}>
                        {[m.village, m.phone_last4 ? `••••${m.phone_last4}` : t("mem.noPhone"), m.irrigation ? t(`irr.${m.irrigation}`) : null].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div style={{ flex: "1 1 200px", display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {m.plots.length ? m.plots.map((p) => <span key={p.planting_id ?? p.crop} className="tag">{cropName(meta, p.crop, lang)} {t1(p.area_acres)} {t("mem.ac")}</span>)
                        : <span className="small muted">{t("mem.noPlotsSeason")}</span>}
                    </div>
                    <Button onClick={() => open(m)} aria-label={t("mem.editLabel", { name: m.name })}>{t("mem.edit")}</Button>
                  </div>
                ))}
              </div>
              <div className="row between wrap">
                <p className="small muted" style={{ margin: 0 }} aria-live="polite">
                  {d.members.length < d.total ? t("mem.showing", { shown: d.members.length, total: d.total }) : t("mem.showingAll", { total: d.total })}</p>
                {d.members.length < d.total && <Button onClick={() => setLimit((l) => l + 30)} pending={res.updating}>{t("mem.more")}</Button>}
              </div>
            </>
          )}
        </Loadable>
      </section>
    </>
  );
}

function MemberForm({ member, start = "", onDone }) {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const full = useQuery(member ? `/members/${member.member_id}` : null);
  const [f, setF] = useState(null);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!member) setF({ name: start, village: "", phone: "", irrigation: null, joined: String(meta.year), n: "", p: "", k: "", ph: "", oc: "" });
    else if (full.data && !f) {
      const m = full.data;
      const s = (x) => (x == null ? "" : String(x));
      setF({ name: m.name, village: String(m.cluster_id), phone: (m.phone || "").replace(/^\+91\s?/, ""), irrigation: m.irrigation,
        joined: String(m.joined_year), n: s(m.shc_n), p: s(m.shc_p), k: s(m.shc_k), ph: s(m.shc_ph), oc: s(m.shc_oc) });
    }
  }, [member, full.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (member && !f) return <Loadable q={full} skeleton={<SkeletonBlock lines={5} />}>{() => <SkeletonBlock lines={5} />}</Loadable>;
  if (!f) return null;
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => (e[k] ? { ...e, [k]: null } : e)); };

  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (f.name.trim().length < 2) er.name = t("mem.err.name");
    if (!f.village) er.village = t("mem.err.village");
    const digits = f.phone.replace(/\D/g, "");
    if (f.phone && !(digits.length === 10 || (digits.length === 12 && digits.startsWith("91")))) er.phone = t("mem.err.phone");
    const jy = num(f.joined);
    if (!(jy >= 1990 && jy <= meta.year)) er.joined = t("mem.err.joined", { year: meta.year });
    setErrors(er);
    if (Object.values(er).some(Boolean)) showFirstError();
    if (Object.keys(er).length) return;
    const body = {
      name: f.name.trim(), village: Number(f.village), phone: f.phone || null, irrigation: f.irrigation, joined_year: jy,
      shc_n: num(f.n), shc_p: num(f.p), shc_k: num(f.k), shc_ph: num(f.ph), shc_oc: num(f.oc),
    };
    setPending(true); setError(null);
    try {
      if (member) await api(`/members/${member.member_id}`, { method: "PUT", body });
      else await api("/members", { method: "POST", body });
      changedData();
      toast(member ? t("mem.updated", { name: body.name }) : t("mem.added", { name: body.name }));
      onDone();
    } catch (err) {
      if (err.fields) setErrors(err.fields);
      setError(errorText(t, err));
    } finally { setPending(false); }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="grid-auto">
      <Field label={t("mem.name")} error={errors.name}>
        <input className="input" value={f.name} onChange={(e) => set("name")(e.target.value)} autoComplete="off" data-autofocus />
      </Field>
      <Field label={t("mem.village")} error={errors.village}>
        <select className="input" value={f.village} onChange={(e) => set("village")(e.target.value)}>
          <option value="">{t("mem.chooseVillage")}</option>
          {meta.villages.map((v) => <option key={v.cluster_id} value={v.cluster_id}>{v.name}</option>)}
        </select>
      </Field>
      <Field label={t("mem.phone")} help={t("mem.phoneHelp")} error={errors.phone}>
        <input className="input tnum" type="tel" inputMode="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} autoComplete="off" />
      </Field>
      <Field label={t("mem.joined")} error={errors.joined}>
        <NumInput value={f.joined} onChange={set("joined")} inputMode="numeric" />
      </Field>
      </div>
      <FieldGroup label={t("sow.irrigation")}>
        <Seg label={t("sow.irrigation")} value={f.irrigation} onChange={set("irrigation")}
          options={["borewell", "drip", "rainfed"].map((k) => ({ value: k, label: t(`irr.${k}`) }))} />
      </FieldGroup>
      <Details title={t("sow.shc")}>
        <div className="stack">
          <p className="help">{t("sow.shcHelp")}</p>
          <div className="fields-3">
            <Field label="N (kg/ha)" error={errors.shc_n}><NumInput value={f.n} onChange={set("n")} /></Field>
            <Field label="P (kg/ha)" error={errors.shc_p}><NumInput value={f.p} onChange={set("p")} /></Field>
            <Field label="K (kg/ha)" error={errors.shc_k}><NumInput value={f.k} onChange={set("k")} /></Field>
            <Field label="pH" error={errors.shc_ph}><NumInput value={f.ph} onChange={set("ph")} /></Field>
            <Field label={t("sow.oc")} error={errors.shc_oc}><NumInput value={f.oc} onChange={set("oc")} affix="%" /></Field>
          </div>
        </div>
      </Details>
      {error && <div className="note risk" role="alert">{error}</div>}
      <div className="row wrap">
        <Button type="submit" variant="primary big" pending={pending}>{t("mem.saveMember")}</Button>
        <Button className="big" onClick={onDone} disabled={pending}>{t("common.cancel")}</Button>
      </div>
    </form>
  );
}
