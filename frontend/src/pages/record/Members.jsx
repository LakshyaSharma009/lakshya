// Members: search by name, village or the last digits of a phone number; add and edit.
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { cropName, useApp } from "../../App.jsx";
import { CropPicker } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, qs, t1, useDebounced, useQuery } from "../../lib.js";
import { Button, Details, Empty, Field, FieldGroup, Loadable, NumInput, Seg, Sheet, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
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
  return (
    <>
      <RecordHead title={t("record.members")}
        right={<Button variant="primary" onClick={() => setEdit("new")}><Plus size={18} aria-hidden="true" />{t("mem.add")}</Button>} />
      <div className="filters" role="search">
        <Field label={t("mem.search")}>
          <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
            placeholder={t("mem.searchHelp")} />
        </Field>
        <Field label={t("mem.village")}>
          <select className="input" value={village} onChange={(e) => setVillage(e.target.value)}>
            <option value="">{t("filter.all")}</option>
            {meta.villages.map((v) => <option key={v.cluster_id} value={v.cluster_id}>{v.name}</option>)}
          </select>
        </Field>
        <div className="field">
          <label htmlFor="mem-crop">{t("common.crop")}</label>
          <CropPicker compact id="mem-crop" value={crop} onChange={setCrop}
            extra={[{ value: "", label: t("cp.allCrops") }, { value: "none", label: t("mem.noPlots") }]} />
        </div>
        <Field label={t("filter.sort")}>
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
            {["name", "village", "area", "joined"].map((k) => <option key={k} value={k}>{t(`mem.sort.${k}`)}</option>)}
          </select>
        </Field>
        {filtered && (
          <Button variant="ghost" onClick={() => { setText(""); setVillage(""); setCrop(""); }}>{t("filter.clear")}</Button>
        )}
      </div>
      <Loadable q={res} skeleton={<SkeletonBlock lines={8} h={26} />}
        empty={(d) => d.total === 0 && <Empty title={filtered ? t("mem.noMatch") : t("mem.empty")} />}>
        {(d) => (
          <section className="card flush" aria-label={t("record.members")}>
            <p className="small muted" style={{ padding: "12px 16px 0" }} aria-live="polite">{t("mem.count", { shown: d.members.length, total: d.total })}</p>
            <div className="table-wrap">
              <table className="table stacked">
                <caption className="sr-only">{t("record.members")}</caption>
                <thead><tr>
                  <th scope="col">{t("mem.name")}</th><th scope="col">{t("mem.village")}</th><th scope="col">{t("mem.phone")}</th>
                  <th scope="col">{t("mem.plots")}</th><th scope="col">{t("mem.soil")}</th><th scope="col"><span className="sr-only">{t("req.actions")}</span></th>
                </tr></thead>
                <tbody>
                  {d.members.map((m) => (
                    <tr key={m.member_id}>
                      <td className="stack-head"><b>{m.name}</b><div className="tiny muted">ID {m.member_id}</div></td>
                      <td data-label={t("mem.village")}>{m.village}</td>
                      <td className="tnum" data-label={t("mem.phone")}>{m.phone_last4 ? `...${m.phone_last4}` : "-"}</td>
                      <td data-label={t("mem.plots")}>{m.plots.length ? m.plots.map((p) => `${cropName(meta, p.crop, lang)} ${t1(p.area_acres)} ${t("sow.acresUnit")}`).join(", ") : <span className="muted">{t("mem.noPlots")}</span>}</td>
                      <td data-label={t("mem.soil")}>{m.has_soil_card ? t("common.yes") : t("common.no")}</td>
                      <td className="stack-actions"><Button onClick={() => setEdit(m)} aria-label={t("mem.editLabel", { name: m.name })}>{t("mem.edit")}</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.members.length < d.total && (
              <div style={{ padding: 12 }}><Button onClick={() => setLimit((l) => l + 30)} pending={res.updating}>{t("mem.more")}</Button></div>
            )}
          </section>
        )}
      </Loadable>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === "new" ? t("mem.add") : edit ? t("mem.editTitle", { name: edit.name }) : ""}>
        {edit && <MemberForm member={edit === "new" ? null : edit} onDone={() => setEdit(null)} />}
      </Sheet>
    </>
  );
}

function MemberForm({ member, onDone }) {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const full = useQuery(member ? `/members/${member.member_id}` : null);
  const [f, setF] = useState(null);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!member) setF({ name: "", village: "", phone: "", irrigation: null, joined: String(meta.year), n: "", p: "", k: "", ph: "", oc: "" });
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
      <FieldGroup label={t("sow.irrigation")}>
        <Seg label={t("sow.irrigation")} value={f.irrigation} onChange={set("irrigation")}
          options={["drip", "borewell", "rainfed"].map((k) => ({ value: k, label: t(`irr.${k}`) }))} />
      </FieldGroup>
      <Field label={t("mem.joined")} error={errors.joined}>
        <NumInput value={f.joined} onChange={set("joined")} inputMode="numeric" />
      </Field>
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
      <div className="sticky-actions" style={{ background: "linear-gradient(to top, var(--paper) 80%, rgba(246,242,232,0))" }}>
        <Button onClick={onDone} disabled={pending}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" pending={pending}>{member ? t("mem.save") : t("mem.add")}</Button>
      </div>
    </form>
  );
}
