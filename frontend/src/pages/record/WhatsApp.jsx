// Simulated WhatsApp: what members would send, and the replies Lakshya would give. Not connected to WhatsApp.
import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { useApp } from "../../App.jsx";
import { MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fmtDate, useQuery } from "../../lib.js";
import { Button, Loadable, SkeletonBlock, errorText } from "../../ui.jsx";
import { RecordHead } from "../Record.jsx";
import { changedData } from "./Sowing.jsx";

const EXAMPLES = {
  en: ["SOW TOMATO 1 acre 20 gunta", "CROP GOOD", "PEST", "HARVEST 12/01", "PRICE"],
  kn: ["ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1 ಎಕರೆ 20 ಗುಂಟೆ", "ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ", "ಕೀಟ", "ಕಟಾವು 12/01", "ಬೆಲೆ"],
};

const now = () => new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

export default function WhatsApp() {
  const { meta } = useApp();
  const { t, lang } = useT();
  const [member, setMember] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const recent = useQuery("/reports");
  const body = useRef(null);
  const searchRef = useRef(null);
  const sample = useQuery(member ? null : "/members?limit=40");

  useEffect(() => {
    if (!member && sample.data) {
      const m = sample.data.members.find((x) => x.plots.length) || sample.data.members[0];
      if (m) setMember(m);
    }
  }, [sample.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMsgs([]); }, [member?.member_id]);
  useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight }); }, [msgs]);

  const push = (m) => setMsgs((xs) => [...xs, { ...m, time: now(), id: Math.random() }]);

  const send = async (txt) => {
    const value = (txt ?? text).trim();
    if (!value || !member || pending) return;
    push({ from: "me", text: value });
    setText("");
    setPending(true);
    try {
      const r = await api("/reports", { method: "POST", body: { member_id: member.member_id, text: value } });
      push({ from: "bot", text: r.reply });
      if (r.forecast_updated) { changedData(); push({ from: "sys", text: t("wa.updated") }); }
      recent.reload();
    } catch (err) {
      push({ from: "sys", text: t("wa.failed", { msg: errorText(t, err) }) });
    } finally { setPending(false); }
  };

  const shareLocation = () => {
    if (!member || pending) return;
    const village = meta.villages.find((v) => v.cluster_id === member.cluster_id);
    const go = async (lat, lon, fromGps) => {
      push({ from: "me", text: `${t("wa.location")}\n${lat.toFixed(5)}, ${lon.toFixed(5)}`, note: fromGps ? null : t("wa.locVillage") });
      setPending(true);
      try {
        const r = await api("/reports/location", { method: "POST", body: { member_id: member.member_id, lat, lon, language: lang } });
        push({ from: "bot", text: r.reply });
        changedData();
        recent.reload();
      } catch (err) {
        push({ from: "sys", text: t("wa.failed", { msg: errorText(t, err) }) });
      } finally { setPending(false); }
    };
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => go(p.coords.latitude, p.coords.longitude, true),
        () => village && go(village.lat, village.lon, false),
        { timeout: 8000, maximumAge: 60000 },
      );
    } else if (village) go(village.lat, village.lon, false);
  };

  return (
    <>
      <RecordHead title={t("record.whatsapp")} sub={t("wa.sub")} />
      <p className="sim-pill">{t("wa.label")}</p>
      <section className="form-box" aria-labelledby="try-h">
        <div className="row between wrap" style={{ alignItems: "flex-end", gap: 12 }}>
          <h2 id="try-h" className="h-serif h2">{t("wa.try")}</h2>
          <div style={{ width: "min(360px, 100%)" }}>
            <MemberSearch value={member} onChange={setMember} inputRef={searchRef} label={t("wa.sendAs")} />
          </div>
        </div>
        <div className="wa-chat" ref={body} aria-live="polite">
          {msgs.length === 0 && <p className="muted" style={{ margin: "auto", textAlign: "center" }}>{t("wa.empty")}</p>}
          {msgs.map((m) => (
            m.from === "sys"
              ? <div key={m.id} className="wa-sys">{m.text}</div>
              : <div key={m.id} className={`bub ${m.from} rise`}>{m.text}{m.note && <><br /><i className="small">{m.note}</i></>}</div>
          ))}
          {pending && <div className="bub bot" aria-label={t("common.saving")}>...</div>}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {[...EXAMPLES[lang], ...(lang === "kn" ? [] : EXAMPLES.kn.slice(0, 1))].map((x) => (
            <button key={x} type="button" className="chip-btn" onClick={() => send(x)} disabled={!member || pending}>{x}</button>
          ))}
          <button type="button" className="chip-btn" onClick={shareLocation} disabled={!member || pending}><MapPin size={14} aria-hidden="true" /> {t("wa.shareLocation")}</button>
        </div>
        <form className="row" style={{ gap: 10, flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("wa.placeholder")}
            aria-label={t("wa.message")} disabled={!member} />
          <Button type="submit" variant="primary" disabled={!member || pending || !text.trim()}>{t("wa.send")}</Button>
        </form>
      </section>
      <section className="form-box" aria-labelledby="rec-h">
        <h2 className="h-serif h2" id="rec-h">{t("wa.recent")}</h2>
        <Loadable q={recent} skeleton={<SkeletonBlock lines={4} />}
          empty={(xs) => xs.length === 0 && <p className="muted" style={{ margin: 0 }}>{t("wa.noRecent")}</p>}>
          {(xs) => (
            <div>
              {xs.slice(0, 8).map((r) => (
                <div key={r.id} className="lrow">
                  <b style={{ flex: "0 0 170px" }}>{r.name || `#${r.member_id}`}</b>
                  <span className="muted" style={{ flex: "1 1 240px" }}>"{r.text}"</span>
                  <span className={`small ${r.intent === "unknown" ? "tone-clay" : "tone-good"}`} style={{ fontWeight: 600 }}>
                    {t(`intent.${r.intent}`)}{r.created_at ? ` · ${fmtDate(r.created_at.slice(0, 10))}` : ""}</span>
                </div>
              ))}
            </div>
          )}
        </Loadable>
        <p className="small muted" style={{ margin: 0 }}>{t("wa.unreadNote")}</p>
      </section>
    </>
  );
}
