// Buyer report: a standalone page with FPO-level totals only. No app shell, no staff data, no PIN.
import { useEffect, useState } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { api } from "../lib.js";
import { useT } from "../i18n.jsx";
import { fmtLong, t0, t1, useQuery } from "../lib.js";
import { Button, Loadable, Seg, SkeletonBlock } from "../ui.jsx";

export default function Report() {
  const { t, lang, setLang } = useT();
  const q = useQuery("/report");
  const [meta, setMeta] = useState(null);
  useEffect(() => { api("/meta").then(setMeta).catch(() => {}); }, []);
  const [copy, setCopy] = useState(null);
  const doCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(window.location.href.split("#")[0]);
      setCopy("ok");
    } catch { setCopy("fail"); }
  };
  return (
    <div className="rep2">
      <div className="rep2-bar no-print">
        <a className="btn" href="/track"><ArrowLeft size={18} aria-hidden="true" />{t("common.back")}</a>
        <span className="small muted grow" style={{ textAlign: "center" }}>{t("rep.onlyTotals")}</span>
        <Seg label={t("shell.language")} value={lang} onChange={setLang} options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
        <Button onClick={doCopy}>{t("share.copy")}</Button>
        <Button variant="primary" onClick={() => window.print()}><Printer size={18} aria-hidden="true" />{t("rep.print")}</Button>
      </div>
      <div className="no-print" role="status" aria-live="polite">
        {copy === "ok" && <div className="note good rep2-note">{t("share.copied")}</div>}
        {copy === "fail" && <div className="note risk rep2-note">{t("share.copyFailed")}</div>}
      </div>
      <Loadable q={q} skeleton={<article className="paper"><SkeletonBlock lines={8} h={24} /></article>}>
        {(d) => {
          const name = (k) => meta?.crops?.find((c) => c.key === k)?.[lang === "kn" ? "name_kn" : "name"] || t(`crop.${k}`);
          return (
            <article className="paper" aria-labelledby="rep-h">
              {d.demo && <div className="wm" aria-hidden="true">{t("rep.watermark")}</div>}
              <div className="row between wrap small muted"><span>{d.fpo}</span><span>{t("rep.prepared", { date: fmtLong(d.generated) })}</span></div>
              {d.n === 0 ? <><h1 id="rep-h">{t("rep.title")}</h1><p>{t("rep.none")}</p></> : (
                <>
                  <h1 id="rep-h">{t("rep.keptH", { kept: d.kept, n: d.n })}</h1>
                  <p className="rep2-lead">{t("rep.lead", { stage: t(`stage.${d.stage}`).toLowerCase() })}</p>
                  {d.demo && <p className="pill-wait" style={{ display: "inline-block" }}>{t("rep.demo")}</p>}
                  <h2>{t("rep.byseason")}</h2>
                  <div style={{ overflowX: "auto" }}>
                    <table className="rep2-table">
                      <caption>{t("rep.caption")}</caption>
                      <thead><tr><th scope="col">{t("rep.season")}</th><th scope="col">{t("common.crop")}</th><th scope="col">{t("rep.promised")}</th><th scope="col">{t("rep.delivered")}</th><th scope="col">{t("rep.result")}</th></tr></thead>
                      <tbody>
                        {d.rows.map((r) => (
                          <tr key={`${r.year}-${r.crop}`} className={r.met ? "" : "miss"}>
                            <td>{r.year}</td><td>{name(r.crop)}</td><td className="tnum">{t0(r.promised)}</td><td className="tnum">{t0(r.actual)}</td>
                            <td>{r.met ? t("rep.kept") : t("rep.missed")}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr><td colSpan={2}>{t("rep.nSeasons", { n: d.n })}</td><td className="tnum">{t0(d.total_promised)}</td><td className="tnum">{t0(d.total_delivered)}</td><td>{t("rep.nKept", { n: d.kept })}</td></tr></tfoot>
                    </table>
                  </div>
                  <h2>{t("rep.howTitle")}</h2>
                  <ul className="rep2-list">
                    <li>{t("rep.how1")}</li><li>{t("rep.how2")}</li><li>{t("rep.how3")}</li>
                    <li>{t("rep.how4", { e: t1(d.expected), n: d.n })}</li>
                  </ul>
                </>
              )}
              <h2>{t("rep.privacyTitle")}</h2>
              <p style={{ margin: 0 }}>{t("rep.privacy")}</p>
              <p className="small muted" style={{ marginTop: 40 }}>{t("rep.footer")}</p>
            </article>
          );
        }}
      </Loadable>
    </div>
  );
}
