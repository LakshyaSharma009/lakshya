// Buyer report: a standalone page with FPO-level totals only. No app shell, no staff data, no PIN.
import { useState } from "react";
import { Printer } from "lucide-react";
import { useT } from "../i18n.jsx";
import { fmtLong, t0, t1, useQuery } from "../lib.js";
import { Button, Loadable, Seg, SkeletonBlock } from "../ui.jsx";
import { verdictText } from "./Track.jsx";

export default function Report() {
  const { t, lang, setLang } = useT();
  const q = useQuery("/report");
  const [copy, setCopy] = useState(null);
  const doCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(window.location.href.split("#")[0]);
      setCopy("ok");
    } catch { setCopy("fail"); }
  };
  return (
    <div className="report-page">
      <div className="row between wrap no-print" style={{ marginBottom: 14 }}>
        <Seg label={t("shell.language")} value={lang} onChange={setLang} options={[{ value: "en", label: "EN" }, { value: "kn", label: "ಕನ್ನಡ" }]} />
        <div className="row wrap">
          <Button onClick={doCopy}>{t("share.copy")}</Button>
          <Button variant="primary" onClick={() => window.print()}><Printer size={18} aria-hidden="true" />{t("rep.print")}</Button>
        </div>
      </div>
      <div className="no-print" role="status" aria-live="polite" style={{ marginBottom: copy ? 12 : 0 }}>
        {copy === "ok" && <div className="note good">{t("share.copied")}</div>}
        {copy === "fail" && <div className="note risk">{t("share.copyFailed")}</div>}
      </div>
      <Loadable q={q} skeleton={<div className="report"><SkeletonBlock lines={8} h={24} /></div>}>
        {(d) => (
          <article className="report" aria-labelledby="rep-h">
            {d.demo && <div className="watermark" aria-hidden="true"><span>{t("rep.watermark")}</span></div>}
            <p className="small muted">{d.fpo}</p>
            <h1 id="rep-h">{t("rep.title")}</h1>
            <p className="muted">{t("rep.prepared", { date: fmtLong(d.generated) })}</p>
            {d.demo && <p className="note demo" style={{ marginTop: 12 }}>{t("rep.demo")}</p>}
            {d.n === 0 ? (
              <p style={{ marginTop: 18 }}>{t("rep.none")}</p>
            ) : (
              <>
                <div className="summary">
                  <div className="big tnum">{t("rep.keptBig", { kept: d.kept, n: d.n })}</div>
                  <p style={{ marginTop: 6 }}>{verdictText(t, d)}</p>
                  <p className="small muted" style={{ marginTop: 8 }}>{t("rep.safeMeans", { stage: t(`stage.${d.stage}`).toLowerCase() })}</p>
                </div>
                <div className="table-wrap" style={{ marginTop: 18 }}>
                  <table className="table">
                    <caption className="sr-only">{t("rep.tableCaption")}</caption>
                    <thead><tr>
                      <th scope="col">{t("rep.season")}</th><th scope="col">{t("common.crop")}</th>
                      <th scope="col" className="r">{t("rep.promised")}</th><th scope="col" className="r">{t("rep.delivered")}</th>
                      <th scope="col">{t("rep.result")}</th>
                    </tr></thead>
                    <tbody>
                      {d.rows.map((r) => (
                        <tr key={`${r.year}-${r.crop}`}>
                          <td>{r.year}</td><td>{t(`crop.${r.crop}`)}</td>
                          <td className="r tnum">{t0(r.promised)} t</td><td className="r tnum">{t0(r.actual)} t</td>
                          <td>{r.met ? <span className="chip kept">{t("rep.kept")}</span>
                            : <span className="chip missed">{t("rep.short", { t: t1(r.promised - r.actual) })}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr><th scope="row" colSpan={2}>{t("rep.total")}</th>
                        <td className="r tnum"><b>{t0(d.total_promised)} t</b></td><td className="r tnum"><b>{t0(d.total_delivered)} t</b></td><td /></tr>
                    </tfoot>
                  </table>
                </div>
                <h2 className="section-title" style={{ marginTop: 22 }}>{t("rep.howTitle")}</h2>
                <p style={{ marginTop: 6 }}>{t("rep.how")}</p>
              </>
            )}
            <h2 className="section-title" style={{ marginTop: 22 }}>{t("rep.privacyTitle")}</h2>
            <p style={{ marginTop: 6 }}>{t("rep.privacy")}</p>
          </article>
        )}
      </Loadable>
    </div>
  );
}
