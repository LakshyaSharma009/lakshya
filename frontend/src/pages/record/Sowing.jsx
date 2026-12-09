// Sowing report: member, crop, area (acres and guntas), date, variety, irrigation, location, optional Soil Health Card.
import { useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { useApp } from "../../App.jsx";
import { CropField, MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, clearPostCache, invalidate, t1 } from "../../lib.js";
import { Button, Details, Field, FieldGroup, NumInput, Seg, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";

const MAX_KM = 15;

export function kmBetween(a, b) {
  const r = 6371, rad = Math.PI / 180;
  const dp = (b.lat - a.lat) * rad, dl = (b.lon - a.lon) * rad;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

const blank = (meta) => ({
  member: null, crop: { crop: null }, acres: "", guntas: "", date: "", variety: "hybrid", irrigation: null,
  loc: "village", gps: null, lat: "", lon: "", n: "", p: "", k: "", ph: "", oc: "",
});

export function changedData() {
  clearPostCache();
  invalidate("/home", "/crops", "/crop-list", "/forecast", "/alerts", "/members", "/visits", "/ledger", "/contracts", "/meta", "/ndvi");
}

export default function Sowing() {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const [f, setF] = useState(() => blank(meta));
  const [errors, setErrors] = useState({});
  const [gpsState, setGpsState] = useState(null);
  const searchRef = useRef(null);
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => { const group = k === "acres" || k === "guntas" ? "area" : ["loc", "lat", "lon", "gps"].includes(k) ? "loc" : null; return e[k] || (group && e[group]) ? { ...e, [k]: null, ...(group ? { [group]: null } : {}) } : e; }); };

  const village = f.member && meta.villages.find((v) => v.cluster_id === f.member.cluster_id);
  const area = (num(f.acres) || 0) + (num(f.guntas) || 0) / 40;
  const point = f.loc === "gps" ? f.gps : f.loc === "coords" && num(f.lat) != null && num(f.lon) != null
    && !Number.isNaN(num(f.lat)) && !Number.isNaN(num(f.lon)) ? { lat: num(f.lat), lon: num(f.lon) } : null;
  const km = point && village ? kmBetween(point, village) : null;

  const pickMember = (m) => {
    setF((x) => ({ ...x, member: m, irrigation: m?.irrigation || x.irrigation,
      crop: x.crop.crop || x.crop.request ? x.crop : { crop: m?.past_crops?.[0] || null } }));
    setErrors({});
  };

  const useGps = () => {
    if (!navigator.geolocation) { setGpsState({ error: t("sow.gpsNone") }); return; }
    setGpsState({ pending: true });
    navigator.geolocation.getCurrentPosition(
      (pos) => { set("gps")({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy }); setGpsState(null); },
      (err) => setGpsState({ error: err.code === 1 ? t("sow.gpsDenied") : t("sow.gpsFailed") }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const validate = () => {
    const e = {};
    if (!f.member) e.member = t("del.err.member");
    if (!f.crop.crop && !f.crop.request) e.crop = t("sow.err.crop");
    const g = num(f.guntas);
    if ((f.acres !== "" && Number.isNaN(num(f.acres))) || (f.guntas !== "" && (Number.isNaN(g) || g >= 40))) e.area = t("sow.err.areaNumber");
    else if (!(area >= 0.05 && area <= 50)) e.area = t("sow.err.area");
    if (f.date && f.date > meta.today) e.date = t("sow.err.future");
    if (f.loc === "gps" && !f.gps) e.loc = t("sow.err.gps");
    if (f.loc === "coords" && !point) e.loc = t("sow.err.coords");
    if (point && (Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180)) e.loc = t("sow.err.coords");
    const ranges = { n: [0, 2000], p: [0, 500], k: [0, 3000], ph: [3, 11], oc: [0, 10] };
    for (const [k, [lo, hi]] of Object.entries(ranges)) {
      const v = num(f[k]);
      if (f[k] !== "" && (Number.isNaN(v) || v < lo || v > hi)) e[k] = t("sow.err.range", { lo, hi });
    }
    setErrors(e);
    if (Object.values(e).some(Boolean)) showFirstError();
    return Object.keys(e).length === 0;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    const entry = f;
    const body = {
      member_id: f.member.member_id, crop: f.crop.crop, variety_note: f.crop.note || null, area_acres: Math.round(area * 10000) / 10000,
      sowing_date: f.date || null, variety: f.variety, irrigation: f.irrigation || null,
      lat: point?.lat ?? null, lon: point?.lon ?? null,
      location_source: f.loc === "village" ? "village_centroid" : "gps_form",
      shc_n: num(f.n), shc_p: num(f.p), shc_k: num(f.k), shc_ph: num(f.ph), shc_oc: num(f.oc),
    };
    setF(blank(meta));
    setErrors({});
    setGpsState(null);
    setTimeout(() => searchRef.current?.focus(), 0);
    if (entry.crop.request) {
      try {
        await api("/crop-requests", { method: "POST", body: { name: entry.crop.request, planting: { ...body, crop: null } } });
        invalidate("/crop-list");
        toast(t("sow.requested", { name: entry.member.name, crop: entry.crop.request }));
      } catch (err) {
        setF(entry);
        toast(t("del.failed", { msg: errorText(t, err) }), { kind: "error", ms: 9000 });
      }
      return;
    }
    const saved = api("/plantings", { method: "POST", body });
    const who = entry.member.name;
    const savedToast = toast(t("sow.saved", { name: who }), {
      undo: async () => {
        try {
          const r = await saved;
          if (r.created) await api(`/plantings/${r.planting_id}`, { method: "DELETE" });
          else await api(`/plantings/${r.planting_id}`, { method: "PUT", body: r.previous });
          toast(t("sow.undone", { name: who }));
        } catch (err) { toast(errorText(t, err), { kind: "error" }); }
        changedData();
      },
    });
    try {
      await saved;
      changedData();
    } catch (err) {
      toast.dismiss(savedToast);
      setF(entry);
      if (err.fields) {
        const map = { area_acres: "area", sowing_date: "date", lat: "loc", lon: "loc", shc_n: "n", shc_p: "p", shc_k: "k", shc_ph: "ph", shc_oc: "oc" };
        setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [map[k] || k, v])));
      }
      toast(t("del.failed", { msg: errorText(t, err) }), { kind: "error", ms: 9000 });
    }
  };

  return (
    <>
      <RecordHead title={t("record.sowing")} />
      <form className="stack" style={{ gap: 28 }} onSubmit={submit} noValidate aria-label={t("record.sowing")}>
        <section className="form-box" aria-labelledby="who-h">
          <h2 id="who-h" className="h-serif h2">{t("sow.who")}</h2>
          <MemberSearch value={f.member} onChange={pickMember} inputRef={searchRef} autoFocus error={errors.member} />
          <CropField value={f.crop} onChange={set("crop")} suggest={f.member?.past_crops || []} error={errors.crop} />
        </section>
        <section className="form-box" aria-labelledby="plot-h">
        <h2 id="plot-h" className="h-serif h2">{t("sow.plot")}</h2>
        <FieldGroup label={t("sow.area")} error={errors.area} help={t("sow.guntaHelp")}>
          <div className="row wrap" style={{ gap: 12 }}>
            <div style={{ width: 150 }}><NumInput value={f.acres} onChange={set("acres")} affix={t("sow.acresUnit")} aria-label={t("sow.acres")} /></div>
            <div style={{ width: 140 }}><NumInput value={f.guntas} onChange={set("guntas")} affix={t("sow.guntasUnit")} aria-label={t("sow.guntas")} /></div>
            {(num(f.acres) || 0) + (num(f.guntas) || 0) > 0 && (
              <span style={{ fontWeight: 600, color: "var(--forest-700)" }}>{t("sow.areaIs", { a: ((num(f.acres) || 0) + (num(f.guntas) || 0) / 40).toFixed(2) })}</span>
            )}
          </div>
        </FieldGroup>
        <Field label={t("sow.dateOptional")} error={errors.date} help={t("sow.dateHelp")} className="max-320">
          <input className="input" type="date" value={f.date} max={meta.today} onChange={(e) => set("date")(e.target.value)} />
        </Field>
        <div className="row wrap" style={{ gap: "20px 40px", alignItems: "flex-start" }}>
          <FieldGroup label={t("sow.variety")}>
            <Seg label={t("sow.variety")} value={f.variety} onChange={set("variety")}
              options={[{ value: "hybrid", label: t("sow.hybrid") }, { value: "local", label: t("sow.local") }]} />
          </FieldGroup>
          <FieldGroup label={t("sow.irrigation")}>
            <Seg label={t("sow.irrigation")} value={f.irrigation} onChange={set("irrigation")}
              options={["borewell", "drip", "rainfed"].map((k) => ({ value: k, label: t(`irr.${k}`) }))} />
          </FieldGroup>
        </div>

        <FieldGroup label={t("sow.location")} error={errors.loc}>
          <Seg label={t("sow.location")} value={f.loc} onChange={set("loc")}
            options={[{ value: "village", label: village ? t("sow.locVillageOf", { v: village.name }) : t("sow.locVillage") },
              { value: "gps", label: t("sow.locGps") }, { value: "coords", label: t("sow.locCoords") }]} />
          {f.loc === "gps" && (
            <div className="stack-sm">
              <div><Button onClick={useGps} pending={gpsState?.pending}><MapPin size={18} aria-hidden="true" />{t("sow.useGps")}</Button></div>
              {f.gps && <div className="help tnum">{t("sow.gpsGot", { lat: f.gps.lat.toFixed(5), lon: f.gps.lon.toFixed(5), acc: Math.round(f.gps.acc) })}</div>}
              {gpsState?.error && <div className="err" role="alert">{gpsState.error}</div>}
            </div>
          )}
          {f.loc === "coords" && (
            <div className="fields-2">
              <Field label={t("sow.lat")}><input className="input tnum" inputMode="decimal" value={f.lat} placeholder="13.1365" onChange={(e) => set("lat")(e.target.value.replace(/[^\d.-]/g, ""))} /></Field>
              <Field label={t("sow.lon")}><input className="input tnum" inputMode="decimal" value={f.lon} placeholder="78.1291" onChange={(e) => set("lon")(e.target.value.replace(/[^\d.-]/g, ""))} /></Field>
            </div>
          )}
          {f.loc === "village" && <div className="help">{village ? t("sow.villageNote", { v: village.name }) : t("sow.villageFirst")}</div>}
          {km != null && km > MAX_KM && <div className="warn-box" role="alert">{t("sow.far", { km: t1(km), v: village.name })}</div>}
        </FieldGroup>
        </section>

        <section className="form-box">
        <Details title={t("sow.shc")}>
          <div className="stack">
            <p className="help">{t("sow.shcHelp")}</p>
            <div className="fields-3">
              <Field label="N (kg/ha)" error={errors.n}><NumInput value={f.n} onChange={set("n")} /></Field>
              <Field label="P (kg/ha)" error={errors.p}><NumInput value={f.p} onChange={set("p")} /></Field>
              <Field label="K (kg/ha)" error={errors.k}><NumInput value={f.k} onChange={set("k")} /></Field>
              <Field label="pH" error={errors.ph}><NumInput value={f.ph} onChange={set("ph")} /></Field>
              <Field label={t("sow.oc")} error={errors.oc}><NumInput value={f.oc} onChange={set("oc")} affix="%" /></Field>
            </div>
          </div>
        </Details>
        </section>
        <div><Button type="submit" variant="primary big" style={{ padding: "0 32px" }}>{t("sow.save")}</Button></div>
      </form>
    </>
  );
}
