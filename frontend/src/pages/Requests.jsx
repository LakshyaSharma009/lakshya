// Buyer requests: every contract with its status, and the way into the guided new-request flow.
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Link, cropName, useApp } from "../App.jsx";
import { CropTabs } from "../components.jsx";
import { useT } from "../i18n.jsx";
import { api, clearPostCache, fmtDate, invalidate, mutateCache, of10, pct, qs, t0, t1, useQuery } from "../lib.js";
import { Button, Dialog, Empty, IconButton, Loadable, SkeletonBlock, errorText, useToast } from "../ui.jsx";

export default function Requests() {
  const { meta, crop } = useApp();
  const { t, lang } = useT();
  const path = `/contracts${qs({ crop })}`;
  const q = useQuery(path);
  const led = useQuery(`/ledger${qs({ crop })}`);
  const toast = useToast();
  const [confirm, setConfirm] = useState(null); // { kind: "sign" | "delete", c }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const name = cropName(meta, crop, lang);

  const refresh = () => { clearPostCache(); invalidate("/contracts", "/ledger", "/home", "/alerts", "/crops"); };

  const act = async () => {
    const { kind, c } = confirm;
    setPending(true); setError(null);
    try {
      if (kind === "sign") {
        await api(`/contracts/${c.id}/sign`, { method: "POST" });
        mutateCache(path, (d) => ({ contracts: d.contracts.map((x) => (x.id === c.id ? { ...x, status: "signed" } : x)) }));
        toast(t("req.signedToast", { buyer: c.buyer }));
      } else {
        await api(`/contracts/${c.id}`, { method: "DELETE" });
        mutateCache(path, (d) => ({ contracts: d.contracts.filter((x) => x.id !== c.id) }));
        toast(t("req.deletedToast", { buyer: c.buyer }), { undo: () => restore(c) });
      }
      setConfirm(null);
      refresh();
    } catch (e) {
      setError(errorText(t, e));
    } finally { setPending(false); }
  };

  const restore = async (c) => {
    try {
      const body = Object.fromEntries(Object.entries(c).filter(([k]) => ["buyer", "crop", "grade_rule", "window_start", "window_end", "volume_t", "kind",
        "price_per_kg", "penalty_per_tonne", "distress_price_per_kg"].includes(k)));
      const r = await api("/contracts", { method: "POST", body });
      // Undo puts back exactly what the staff member deleted, including a signature the board had already given.
      if (c.status === "signed") await api(`/contracts/${r.id}/sign`, { method: "POST" });
      toast(t(c.status === "signed" ? "req.restoredSigned" : "req.restored", { buyer: c.buyer }));
      refresh();
    } catch (e) { toast(errorText(t, e), { kind: "error" }); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("req.title")}</h1>
          <p className="page-sub">{t("req.sub")}</p>
        </div>
        <Link to={`/requests/new${qs({ crop })}`} className="btn primary"><Plus size={18} aria-hidden="true" />{t("req.new")}</Link>
      </div>
      <CropTabs />
      {led.data && led.data.contracts.length > 0 && (
        <p style={{ fontSize: 17 }}>
          {t("req.allMet", { crop: name.toLowerCase(), p: pct(led.data.p_all_met), t: t0(led.data.total_committed_t) })}
        </p>
      )}
      <Loadable q={q} skeleton={<SkeletonBlock lines={5} h={28} />}
        empty={(d) => d.contracts.length === 0 && (
          <Empty title={t("req.empty", { crop: name.toLowerCase() })}
            action={<Link to={`/requests/new${qs({ crop })}`} className="btn primary">{t("req.new")}</Link>}>
            {t("req.emptyBody")}
          </Empty>
        )}>
        {(d) => (
          <div className="card flush">
            <div className="table-wrap">
              <table className="table stacked">
                <caption className="sr-only">{t("req.caption", { crop: name })}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("req.buyer")}</th>
                    <th scope="col">{t("req.status")}</th>
                    <th scope="col" className="r">{t("req.tonnes")}</th>
                    <th scope="col">{t("req.window")}</th>
                    <th scope="col">{t("req.met")}</th>
                    <th scope="col" className="r">{t("req.delivered")}</th>
                    <th scope="col"><span className="sr-only">{t("req.actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {d.contracts.map((c) => (
                    <tr key={c.id}>
                      <td className="stack-head">
                        <b>{c.buyer}</b>
                        <div className="tiny muted">{c.grade_rule === "A" ? t("grade.Aonly") : t("grade.AB")} · ₹{t1(c.price_per_kg)} {t("common.perKg")}</div>
                      </td>
                      <td data-label={t("req.status")}><span className={`chip ${c.kind === "optional" ? "optional" : c.status}`}>
                        {c.kind === "optional" ? t("status.optional") : t(`status.${c.status}`)}</span></td>
                      <td className="r tnum" data-label={t("req.tonnes")}>{t0(c.volume_t)} t</td>
                      <td className="nw" data-label={t("req.window")}>{c.window_start || c.window_end
                        ? t("common.range", { a: c.window_start ? fmtDate(c.window_start) : t("req.anyStart"), b: c.window_end ? fmtDate(c.window_end) : t("req.anyEnd") })
                        : t("req.wholeSeason")}</td>
                      <td data-label={t("req.met")}>{c.kind === "optional" ? <span className="muted">{t("req.noPenalty")}</span>
                        : c.p_met == null ? "-" : t("req.metX", { n: of10(c.p_met) })}</td>
                      <td className="r tnum" data-label={t("req.delivered")}>{c.kind === "optional" || c.delivered_t == null ? "-" : `${t1(c.delivered_t)} / ${t0(c.volume_t)} t`}</td>
                      <td className="stack-actions">
                        <div className="row" style={{ justifyContent: "flex-end" }}>
                          {c.status !== "signed" && (
                            <Button onClick={() => { setError(null); setConfirm({ kind: "sign", c }); }}>{t("req.markSigned")}</Button>
                          )}
                          <IconButton label={t("req.deleteLabel", { buyer: c.buyer })} onClick={() => { setError(null); setConfirm({ kind: "delete", c }); }}>
                            <Trash2 size={18} />
                          </IconButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Loadable>
      <p className="small muted">{t("req.boardNote")}</p>

      <Dialog open={!!confirm} onClose={() => !pending && setConfirm(null)}
        title={confirm?.kind === "sign" ? t("req.signTitle") : t("req.deleteTitle")}
        actions={<>
          <Button onClick={() => setConfirm(null)} disabled={pending} data-autofocus>{t("common.cancel")}</Button>
          <Button variant={confirm?.kind === "sign" ? "primary" : "danger"} pending={pending} onClick={act}>
            {confirm?.kind === "sign" ? t("req.signConfirm") : t("req.deleteConfirm")}
          </Button>
        </>}>
        {confirm && (
          <div className="stack">
            <p>{confirm.kind === "sign"
              ? t("req.signBody", { buyer: confirm.c.buyer, t: t0(confirm.c.volume_t), crop: name.toLowerCase() })
              : t("req.deleteBody", { buyer: confirm.c.buyer, t: t0(confirm.c.volume_t) })}</p>
            {error && <div className="note risk" role="alert">{error}</div>}
          </div>
        )}
      </Dialog>
    </div>
  );
}
