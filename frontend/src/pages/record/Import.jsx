// Import from Excel: template, preview with a status per row, confirm suggestions, then one commit.
import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Link } from "../../App.jsx";
import { downloadFile } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fileToBase64 } from "../../lib.js";
import { Button, FieldGroup, Note, Seg, errorText, useToast } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { changedData } from "./Sowing.jsx";

const COLUMNS = {
  members: ["name", "village", "phone", "irrigation", "joined_year"],
  deliveries: ["date", "member_id", "member_name", "village", "crop", "kg_grade_a", "kg_grade_b", "kg_grade_c", "payment_date"],
};
// Translated table headings for the columns the server echoes back; anything else shows its file column name.
const HEAD = { name: "mem.name", village: "mem.village", phone: "mem.phone", member_name: "mem.name", member_id: "imp.memberId", crop: "common.crop", date: "del.date", irrigation: "sow.irrigation", joined_year: "mem.joined", kg_grade_a: "del.kgA", kg_grade_b: "del.kgB", kg_grade_c: "del.kgC", payment_date: "del.pay" };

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

  // Show only the columns the server sends back for display (phone numbers are not echoed).
  const cols = COLUMNS[kind].filter((c) => preview?.rows.some((r) => r.display?.[c] != null && r.display[c] !== ""));
  return (
    <>
      <RecordHead title={t("record.import")} right={<Link to="/record/whatsapp" className="btn">{t("record.whatsapp")}</Link>} />
      <div className="card form" style={{ maxWidth: 960 }}>
        <FieldGroup label={t("imp.what")}>
          <Seg label={t("imp.what")} value={kind} onChange={(k) => reset(k)}
            options={[{ value: "members", label: t("imp.members") }, { value: "deliveries", label: t("imp.deliveries") }]} />
        </FieldGroup>
        <div className="stack-sm">
          <span className="label" style={{ fontWeight: 600 }}>{t("imp.step1")}</span>
          <p className="help">{t(`imp.cols.${kind}`)}</p>
          <div className="row wrap">
            <Button onClick={() => template("xlsx")}><Download size={18} aria-hidden="true" />{t("imp.xlsx")}</Button>
            <Button onClick={() => template("csv")}><Download size={18} aria-hidden="true" />{t("imp.csv")}</Button>
          </div>
        </div>
        <div className="stack-sm">
          <span className="label" style={{ fontWeight: 600 }}>{t("imp.step2")}</span>
          <label className="btn" style={{ alignSelf: "flex-start" }} aria-busy={state.pending === "preview" || undefined}>
            {state.pending === "preview" ? <span className="spinner" aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
            {t("imp.choose")}
            <input ref={fileRef} type="file" accept=".csv,.xlsx" className="sr-only" onChange={upload} disabled={!!state.pending} />
          </label>
        </div>
        {state.error && <Note kind="risk" role="alert">{state.error}</Note>}
        {state.done && (
          <Note kind="good" role="status">
            {t("imp.done", { n: state.done.imported, m: state.done.skipped })}{" "}
            <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => reset()}>{t("imp.another")}</button>
          </Note>
        )}
      </div>

      {preview && (
        <section className="card stack" aria-labelledby="prev-h">
          <h2 className="card-title" id="prev-h">{t("imp.previewTitle", { file: preview.filename })}</h2>
          <p>{t("imp.counts", { ok: preview.counts.ok, check: preview.counts.check, error: preview.counts.error })}</p>
          {preview.counts.check > 0 && <p className="small muted">{t("imp.checkHelp")}</p>}
          <div className="table-wrap" style={{ maxHeight: 480, overflowY: "auto" }}>
            <table className="table">
              <caption className="sr-only">{t("imp.previewTitle", { file: preview.filename })}</caption>
              <thead><tr>
                <th scope="col">{t("imp.row")}</th>
                {cols.map((c) => <th key={c} scope="col">{HEAD[c] ? t(HEAD[c]) : c}</th>)}
                <th scope="col">{t("imp.status")}</th>
              </tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row}>
                    <td className="tnum">{r.row}</td>
                    {cols.map((c) => <td key={c} className="nw">{r.display?.[c] ?? ""}</td>)}
                    <td style={{ minWidth: 240 }}>
                      <div className="stack-sm">
                        <span className={`chip st-${r.status}`} style={{ alignSelf: "flex-start" }}>{t(`imp.st.${r.status}`)}</span>
                        {r.status !== "ok" && <span className="small">{r.message}</span>}
                        {r.status === "check" && (
                          <label className="check small">
                            <input type="checkbox" checked={confirm.has(r.row)} onChange={(e) => {
                              const s = new Set(confirm);
                              if (e.target.checked) s.add(r.row); else s.delete(r.row);
                              setConfirm(s);
                            }} />
                            {t("imp.useSuggestion")}
                          </label>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sticky-actions">
            <Button onClick={() => reset()} disabled={!!state.pending}>{t("common.cancel")}</Button>
            <Button variant="primary" pending={state.pending === "commit"} disabled={take === 0} onClick={commit}>
              {t("imp.commit", { n: take, m: skip })}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
