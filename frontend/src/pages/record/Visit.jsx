// Field visits: the plots that add most to the FPO's uncertainty first, and a quick visit form.
import { Suspense, lazy, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { cropName, useApp, useRouter } from "../../App.jsx";
import { useT } from "../../i18n.jsx";
import { api, qs, resizeImage, t1, useQuery } from "../../lib.js";
import { Button, Details, Field, FieldGroup, IconButton, Loadable, NumInput, Skeleton, SkeletonBlock, errorText, num, useToast, showFirstError } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { changedData } from "./Sowing.jsx";

const NdviChart = lazy(() => import("../../charts.jsx").then((m) => ({ default: m.NdviChart })));

export default function Visit() {
  const { meta, crop: appCrop } = useApp();
  const { params } = useRouter();
  const { t, lang } = useT();
  const [crop, setCrop] = useState(() => (meta.crops.some((c) => c.key === params.get("crop")) ? params.get("crop") : appCrop));
  const q = useQuery(`/visits${qs({ crop })}`);
  const [plot, setPlot] = useState(null);
  const name = cropName(meta, crop, lang);
  const xs = q.data || [];
  const done = xs.filter((v) => v.visited).length;
  return (
    <>
      <RecordHead title={t("visit.title")} sub={t("visit.sub")} right={
        <Field label={t("common.crop")} className="w-220">
          <select className="input" value={crop} onChange={(e) => { setCrop(e.target.value); setPlot(null); }}>
            {meta.crops.filter((c) => c.plots > 0 || c.key === crop).map((c) => (
              <option key={c.key} value={c.key}>{cropName(meta, c.key, lang)}</option>
            ))}
          </select>
        </Field>
      } />
      {plot && (
        <section className="form-box rise" aria-labelledby="f-h" style={{ borderColor: "var(--forest-600)" }}>
          <div className="row between wrap" style={{ alignItems: "baseline" }}>
            <h2 id="f-h" className="h-serif h2b">{t("visit.formTitle", { name: plot.name })}</h2>
            <span className="muted">{t("visit.plotLine", { v: plot.village, a: t1(plot.area_acres), crop: name.toLowerCase() })}</span>
          </div>
          <VisitForm key={plot.planting_id} plot={plot} onDone={() => setPlot(null)} />
        </section>
      )}
      <section className="form-box" aria-labelledby="next-h">
        <div className="row between wrap" style={{ alignItems: "baseline" }}>
          <h2 className="h-serif h2" id="next-h">{t("visit.next")}</h2>
          {xs.length > 0 && <span className="muted">{t("visit.progress", { n: done, total: xs.length })}</span>}
        </div>
        {q.error?.code === "no_data" && !q.data ? (
          <p className="good-box">{t("visit.noSowing", { crop: name.toLowerCase() })}</p>
        ) : (
          <Loadable q={q} skeleton={<SkeletonBlock lines={6} h={26} />}
            empty={(d) => d.length === 0 && <p className="good-box">{t("visit.noSowing", { crop: name.toLowerCase() })}</p>}>
            {(d) => (
              <>
                {done === d.length && <p className="good-box">{t("visit.allDone")}</p>}
                <ol className="visit-list">
                  {d.map((v, i) => (
                    <li key={v.planting_id} className="visit-row">
                      <span className="visit-rank" aria-hidden="true">{i + 1}</span>
                      <div className="visit-who"><b style={{ fontSize: 17 }}>{v.name}</b><span className="muted">{v.village} · {t("visit.acres", { a: t1(v.area_acres) })}</span></div>
                      <div className="visit-act">
                        {v.visited ? <span className="visit-done">✓ {t("visit.visited")}</span>
                          : <Button onClick={() => { setPlot(v); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("visit.record")}</Button>}
                      </div>
                      <div className="visit-tags">
                        <span className="small muted">{t("visit.offBy", { t: t1(v.spread_t) })}</span>
                        {v.reasons.filter((r) => r !== "wide_range").map((r) => <span key={r} className="tag">{t(`tag.${r}`)}</span>)}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="small muted" style={{ margin: 0 }}>{t("visit.offByNote")}</p>
              </>
            )}
          </Loadable>
        )}
      </section>
    </>
  );
}

function VisitForm({ plot, onDone }) {
  const { meta } = useApp();
  const { t } = useT();
  const toast = useToast();
  const [score, setScore] = useState(null);
  const [share, setShare] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState(null);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const ndvi = useQuery(`/ndvi${qs({ planting_id: plot.planting_id })}`);
  const fileRef = useRef(null);

  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try { setPhoto(await resizeImage(file)); setErrors((x) => ({ ...x, photo: null })); }
    catch { setErrors((x) => ({ ...x, photo: t("visit.photoBad") })); }
  };

  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (score == null) er.score = t("visit.err.score");
    const s = num(share);
    if (share !== "" && (Number.isNaN(s) || s < 0 || s > 100)) er.share = t("visit.err.share");
    setErrors(er);
    if (Object.values(er).some(Boolean)) showFirstError();
    if (Object.keys(er).length) return;
    setPending(true); setError(null);
    try {
      const r = await api("/field-visits", {
        method: "POST",
        body: { planting_id: plot.planting_id, condition_score: score, grade_a_estimate: share === "" ? null : s / 100,
          notes: notes.trim() || null, photo, visit_date: meta.today },
      });
      changedData();
      toast(r.stage === "preharvest" ? t("visit.savedNow", { name: plot.name }) : t("visit.savedLater", { name: plot.name }), {
        undo: async () => {
          try { await api(`/field-visits/${r.id}`, { method: "DELETE" }); toast(t("visit.undone")); }
          catch (err) { toast(errorText(t, err), { kind: "error" }); }
          changedData();
        },
      });
      onDone();
    } catch (err) {
      setError(errorText(t, err));
    } finally { setPending(false); }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FieldGroup label={t("visit.condition")} error={errors.score}>
        <div className="scale" role="radiogroup" aria-label={t("visit.condition")}>
          {Array.from({ length: 11 }, (_, i) => (
            <button key={i} type="button" role="radio" aria-checked={score === i} tabIndex={score === i || (score == null && i === 5) ? 0 : -1}
              onClick={() => setScore(i)}
              onKeyDown={(e) => {
                const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
                if (d) { e.preventDefault(); const n = Math.min(10, Math.max(0, (score ?? 5) + d)); setScore(n); e.currentTarget.parentElement.children[n].focus(); }
              }}>{i}</button>
          ))}
        </div>
        <div className="scale-labels" aria-hidden="true"><span>{t("visit.lost")}</span><span>{t("visit.average")}</span><span>{t("visit.excellent")}</span></div>
        {score != null && <span style={{ fontWeight: 600, color: "var(--forest-700)" }}>{score}: {t(`visit.word.${score}`)}</span>}
      </FieldGroup>
      <Field label={t("visit.share")} help={t("visit.shareHelp")} error={errors.share} className="max-260">
        <div style={{ width: 140 }}><NumInput value={share} onChange={setShare} affix="%" placeholder="60" /></div>
      </Field>
      <Field label={t("visit.notes")}>
        <textarea className="input" rows={3} value={notes} placeholder={t("visit.notesPh")} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
      </Field>
      <FieldGroup label={t("visit.photo")} help={t("visit.photoHelp")} error={errors.photo}>
        {photo ? (
          <div className="row">
            <img src={photo} alt={t("visit.photoAlt", { name: plot.name })} style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8 }} />
            <IconButton label={t("visit.photoRemove")} onClick={() => { setPhoto(null); if (fileRef.current) fileRef.current.value = ""; }}><X size={18} /></IconButton>
          </div>
        ) : (
          <label className="btn" style={{ alignSelf: "flex-start" }}>
            <Camera size={18} aria-hidden="true" />{t("visit.photoAdd")}
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} />
          </label>
        )}
      </FieldGroup>
      <Details title={t("ndvi.title")}>
        <Loadable q={ndvi} skeleton={<Skeleton h={200} />}
          empty={(d) => d.points.length === 0 && <p className="muted small">{t("ndvi.none")}</p>}>
          {(d) => (
            <>
              <p className="source-label">{d.source === "real" ? t("ndvi.real") : t("ndvi.sim")} {d.level === "village" ? t("ndvi.village", { v: plot.village }) : ""}</p>
              <Suspense fallback={<Skeleton h={200} />}><NdviChart points={d.points} /></Suspense>
            </>
          )}
        </Loadable>
      </Details>
      {error && <div className="note risk" role="alert">{error}</div>}
      <div className="row wrap">
        <Button type="submit" variant="primary big" pending={pending}>{t("visit.save")}</Button>
        <Button className="big" onClick={onDone} disabled={pending}>{t("common.cancel")}</Button>
      </div>
    </form>
  );
}
