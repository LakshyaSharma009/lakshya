// Simulated WhatsApp: what members would send, and the replies Lakshya would give. Not connected to WhatsApp.
import { useEffect, useRef, useState } from "react";
import { MapPin, Send } from "lucide-react";
import { useApp } from "../../App.jsx";
import { MemberSearch } from "../../components.jsx";
import { useT } from "../../i18n.jsx";
import { api, fmtDate, useQuery } from "../../lib.js";
import { Button, IconButton, Loadable, Note, SkeletonBlock, errorText } from "../../ui.jsx";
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
      <Note kind="demo">{t("wa.label")}</Note>
      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="stack">
          <MemberSearch value={member} onChange={setMember} inputRef={searchRef} label={t("wa.member")} />
          <div className="card stack-sm">
            <span className="label" style={{ fontWeight: 600 }}>{t("wa.examples")}</span>
            <div className="row wrap">
              {[...EXAMPLES[lang], ...(lang === "kn" ? [] : EXAMPLES.kn.slice(0, 1))].map((x) => (
                <Button key={x} onClick={() => send(x)} disabled={!member || pending}>{x}</Button>
              ))}
            </div>
          </div>
        </div>
        <div className="phone" aria-label={t("wa.phoneLabel")} role="region">
          <div className="phone-screen">
            <div className="wa-head">
              <span className="wa-avatar" aria-hidden="true">FPO</span>
              <div><b>{meta.fpo}</b><div style={{ fontSize: 13 }}>{t("wa.simulated")}</div></div>
            </div>
            <div className="wa-body" ref={body} aria-live="polite">
              {msgs.length === 0 && <div className="bubble bot">{t("wa.start")}</div>}
              {msgs.map((m) => (
                m.from === "sys"
                  ? <div key={m.id} className="small" style={{ alignSelf: "center", background: "#fff8e6", padding: "4px 10px", borderRadius: 8, color: "#4a3b10" }}>{m.text}</div>
                  : <div key={m.id} className={`bubble ${m.from}`}>{m.text}{m.note && <><br /><i className="small">{m.note}</i></>}<span className="meta">{m.time}</span></div>
              ))}
              {pending && <div className="bubble bot" aria-label={t("common.saving")}>...</div>}
            </div>
            <form className="wa-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <IconButton label={t("wa.shareLocation")} onClick={shareLocation} disabled={!member || pending}><MapPin size={20} /></IconButton>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("wa.placeholder")}
                aria-label={t("wa.message")} disabled={!member} />
              <button type="submit" className="wa-send" aria-label={t("wa.send")} disabled={!member || pending || !text.trim()}><Send size={18} /></button>
            </form>
          </div>
        </div>
      </div>
      <section className="card" aria-labelledby="rec-h">
        <h2 className="card-title" id="rec-h" style={{ marginBottom: 8 }}>{t("wa.recent")}</h2>
        <Loadable q={recent} skeleton={<SkeletonBlock lines={4} />}
          empty={(xs) => xs.length === 0 && <p className="muted">{t("wa.noRecent")}</p>}>
          {(xs) => (
            <ul className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {xs.slice(0, 8).map((r) => (
                <li key={r.id} className="list-item">
                  <div className="grow"><span className="small muted">ID {r.member_id} · {r.created_at ? fmtDate(r.created_at.slice(0, 10)) : ""} · {t(`intent.${r.intent}`)}</span>
                    <div>{r.text}</div></div>
                </li>
              ))}
            </ul>
          )}
        </Loadable>
      </section>
    </>
  );
}
