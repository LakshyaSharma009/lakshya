// Import from Excel: template, preview with a status per row, confirm suggestions, then one commit.
import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Link } from "../../App.jsx";
import { downloadFile } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fileToBase64 } from "../../lib.js";
import { Button, Note, errorText, useToast } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { changedData } from "./Sowing.jsx";

const COLUMNS = {
  members: ["name", "village", "phone", "irrigation", "joined_year"],
  deliveries: ["date", "member_id", "member_name", "village", "crop", "kg_grade_a", "kg_grade_b", "kg_grade_c", "payment_date"],
};

export default function Import() {
  const { t } = useT();
  const toast = useToast();
  const [kind, setKind] = useState("members");
  const [preview, setPreview] = useState(null);
  const [confirm, setConfirm] = useState(new Set());
  const [state, setState] = useState({ pending: null, error: null, done: null });
  const fileRef = useRef(null);

  const reset = (k = kind) => {
    setKind(k); setPreview(null); setConfirm(new Set()); setState({ pending: null, error: null, done: null });
    if (fileRef.current) fileRef.current.value = "";
  };

  const template = async (fmt) => {
    try { await downloadFile(`/templates/${kind}.${fmt}`, `lakshya-${kind}-template.${fmt}`); }
    catch (e) { toast(errorText(t, e), { kind: "error" }); }
  };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(csv|xlsx)$/i.test(file.name)) { setState({ pending: null, error: t("imp.err.type"), done: null }); return; }
    if (file.size > 10e6) { setState({ pending: null, error: t("imp.err.size"), done: null }); return; }
    setState({ pending: "preview", error: null, done: null });
    try {
      const content_base64 = await fileToBase64(file);
      const p = await api(`/imports/${kind}/preview`, { method: "POST", body: { filename: file.name, content_base64 } });
      setPreview({ ...p, filename: file.name });
      setConfirm(new Set());
      setState({ pending: null, error: null, done: null });
    } catch (err) {
      setState({ pending: null, error: errorText(t, err), done: null });
    }
  };

  const take = preview ? preview.counts.ok + confirm.size : 0;
  const skip = preview ? preview.rows.length - take : 0;

  const commit = async () => {
    setState({ pending: "commit", error: null, done: null });
    try {
      const r = await api("/imports/commit", { method: "POST", body: { token: preview.token, confirm_rows: [...confirm] } });
      changedData();
      setPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      setState({ pending: null, error: null, done: r });
    } catch (err) {
      setState({ pending: null, error: errorText(t, err), done: null });
    }
  };

  const toggle = (row) => { const x = new Set(confirm); if (x.has(row)) x.delete(row); else x.add(row); setConfirm(x); };
  const rowText = (r) => COLUMNS[kind].map((c) => r.display?.[c]).filter((v) => v != null && v !== "").join(", ");
  const step = state.done ? "done" : preview ? "check" : "pick";
  return (
    <>
      <RecordHead title={t("record.import")} sub={t("imp.sub")} right={<Link to="/record/whatsapp" className="btn">{t("record.whatsapp")}</Link>} />
      {step === "pick" && (
        <>
          <section className="form-box" aria-labelledby="k-h">
            <h2 id="k-h" className="h-serif h2">{t("imp.s1")}</h2>
            <div role="radiogroup" aria-labelledby="k-h" className="row wrap" style={{ gap: 12 }}>
              {["members", "deliveries"].map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} className="kind" onClick={() => reset(k)}>
                  <b style={{ fontSize: 17 }}>{t(`imp.${k}`)}</b><span className="muted" style={{ fontSize: 15 }}>{t(`imp.colsShort.${k}`)}</span>
                </button>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>{t("imp.anyOrder")}</p>
          </section>
          <section className="form-box" aria-labelledby="u-h">
            <h2 id="u-h" className="h-serif h2">{t("imp.s2")}</h2>
            <div className="row wrap" style={{ gap: 12 }}>
              <label className="btn primary big" style={{ padding: "0 24px", position: "relative" }} aria-busy={state.pending === "preview" || undefined}>
                {state.pending === "preview" ? <span className="spinner" aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
                {t("imp.choose")}
                <input ref={fileRef} type="file" accept=".csv,.xlsx" className="sr-only" onChange={upload} disabled={!!state.pending} />
              </label>
              <Button className="big" onClick={() => template("xlsx")}><Download size={18} aria-hidden="true" />{t("imp.xlsx")}</Button>
              <Button variant="ghost" onClick={() => template("csv")}>{t("imp.csv")}</Button>
            </div>
            {state.error && <span role="alert" style={{ color: "var(--clay-text)", fontWeight: 500 }}>{state.error}</span>}
          </section>
        </>
      )}
      {step === "check" && (
        <section className="form-box rise" aria-labelledby="c-h">
          <div className="row between wrap" style={{ alignItems: "baseline" }}>
            <h2 id="c-h" className="h-serif h2">{t("imp.s3")}</h2>
            <span className="pill-wait">{preview.filename}</span>
          </div>
          <div className="row wrap" style={{ gap: "8px 20px", fontSize: 16 }}>
            <span>{t("imp.nReady", { n: preview.counts.ok + confirm.size })}</span>
            <span>{t("imp.nCheck", { n: preview.counts.check - confirm.size })}</span>
            <span>{t("imp.nBad", { n: preview.counts.error })}</span>
          </div>
          <div style={{ maxHeight: 560, overflowY: "auto" }}>
            {preview.rows.map((r) => {
              const st = r.status === "check" && confirm.has(r.row) ? "ok" : r.status;
              return (
                <div key={r.row} className="prow">
                  <span className={`ipill ${st}`}>{t(`imp.st.${st}`)}</span>
                  <div className="stack-sm" style={{ minWidth: 0 }}>
                    <span><span className="muted">{t("imp.rowN", { n: r.row })}</span> {rowText(r)}</span>
                    {r.status !== "ok" && <span className="muted" style={{ fontSize: 15 }}>{r.message}</span>}
                    {r.status === "check" && (
                      <Button style={{ alignSelf: "flex-start", minHeight: 40 }} onClick={() => toggle(r.row)}>
                        {confirm.has(r.row) ? t("imp.undoUse") : t("imp.useSuggestion")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="small muted" style={{ margin: 0 }}>{t("imp.skipNote")}</p>
          {state.error && <Note kind="risk" role="alert">{state.error}</Note>}
          <div className="row wrap">
            <Button variant="primary big" pending={state.pending === "commit"} disabled={take === 0} onClick={commit}>
              {skip ? t("imp.commit", { n: take, m: skip }) : t("imp.commitAll", { n: take })}
            </Button>
            <Button className="big" onClick={() => reset()} disabled={!!state.pending}>{t("imp.another")}</Button>
          </div>
        </section>
      )}
      {step === "done" && (
        <section className="form-box rise" style={{ alignItems: "flex-start" }}>
          <h2 className="h-serif" style={{ fontSize: 26, color: "var(--forest-700)" }}>{t("imp.doneTitle", { n: state.done.imported, what: t(`imp.${kind}`).toLowerCase() })}</h2>
          <p className="muted" style={{ margin: 0 }}>{state.done.skipped ? t("imp.doneSkipped", { n: state.done.skipped }) : t("imp.doneAll")}</p>
          <div className="row wrap">
            <Link to={kind === "members" ? "/record/members" : "/record/delivery"} className="btn primary">{t(`imp.open.${kind}`)}</Link>
            <Button onClick={() => reset()}>{t("imp.anotherFile")}</Button>
          </div>
        </section>
      )}
    </>
  );
}
