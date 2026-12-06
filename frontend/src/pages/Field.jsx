import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Mic, MapPin, RefreshCw, Send } from "lucide-react";
import { useT } from "../i18n.jsx";
import { CROP_EMOJI, api, qs, t0, t1, useApi } from "../lib.js";
import { Card, Loader, PageHead } from "../ui.jsx";

const QUICK = {
  kn: ["ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1.5 ಎಕರೆ", "ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ", "ಕೀಟ ಬಾಧೆ", "ಕಟಾವು 15/01", "ಬೆಲೆ", "ಸಹಾಯ"],
  en: ["SOW TOMATO 1.5", "CROP GOOD", "PEST", "HARVEST 15/01", "PRICE", "HELP"],
};

export default function Field({ meta, crop }) {
  const cm = meta.crops.find((c) => c.key === crop);
  const visits = useApi(`/visits${qs({ crop })}`);
  const recent = useApi("/reports");
  return (
    <div className="fade-in">
      <PageHead eyebrow="Operate" title="Field team & member reporting"
        lede="Agronomists visit the plots where the forecast is least certain. Members report sowing and crop condition by WhatsApp or voice, in Kannada or English, and the forecast updates." />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) 380px", alignItems: "start" }}>
        <div className="grid" style={{ gap: 18 }}>
          <Card title={`${CROP_EMOJI[crop]} Where to visit next: ${cm.name.toLowerCase()}`} sub="Plots ranked by how much they add to the FPO's uncertainty. One visit here narrows the range most." className="flush"
            right={null}>
            {!visits.data ? <Loader /> : (
              <table className="table">
                <thead><tr><th>#</th><th>Member</th><th>Village</th><th className="r">Area</th><th className="r">Harvest range</th><th>Why</th></tr></thead>
                <tbody>
                  {visits.data.map((v, i) => (
                    <tr key={v.member_id}>
                      <td className="muted">{i + 1}</td>
                      <td className="nw"><b>{v.name}</b></td>
                      <td className="nw"><MapPin size={12} style={{ verticalAlign: -1, color: "var(--ink-3)" }} /> {v.cluster}</td>
                      <td className="r num">{t1(v.area_acres)} ac</td>
                      <td className="r num">{t1(v.yield_q10)}–{t1(v.yield_q90)} t</td>
                      <td className="small">{v.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Latest member messages" right={<button className="btn ghost sm" onClick={recent.reload}><RefreshCw size={13} /></button>}>
            {!recent.data ? <Loader label="Loading…" /> : recent.data.length === 0 ? <div className="small muted">No messages yet. Try the phone on the right.</div> : (
              <div className="grid" style={{ gap: 8 }}>
                {recent.data.map((r) => (
                  <div key={r.id} className="row small" style={{ borderBottom: "1px dashed var(--line)", paddingBottom: 6 }}>
                    <span className={`pill ${r.intent === "sow" ? "green" : r.intent === "condition" ? "amber" : "gray"}`}>{r.intent}</span>
                    <span style={{ flex: 1 }}>{r.text}</span>
                    <span className="muted">member #{r.member_id} · {r.language === "kn" ? "ಕನ್ನಡ" : "EN"}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
        <Phone onSent={recent.reload} />
      </div>
    </div>
  );
}

function Phone({ onSent }) {
  const { lang } = useT();
  const members = useApi("/members");
  const [member, setMember] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [rec, setRec] = useState(false);
  const body = useRef(null);
  const recog = useRef(null);
  const [chatLang, setChatLang] = useState(lang);

  useEffect(() => { if (members.data && !member) setMember(members.data.find((m) => !m.crop) || members.data[0]); }, [members.data]);
  useEffect(() => {
    if (!member) return;
    setMsgs([{ who: "bot", text: chatLang === "kn"
      ? `ನಮಸ್ಕಾರ ${member.name.split(" ")[0]}! ಇದು ನಿಮ್ಮ FPO ಸಹಾಯಕ. ಬಿತ್ತನೆ, ಬೆಳೆ ಸ್ಥಿತಿ ಅಥವಾ ಕಟಾವು ದಿನಾಂಕ ಕಳುಹಿಸಿ.`
      : `Namaskara ${member.name.split(" ")[0]}! This is your FPO assistant. Send your sowing, crop condition or harvest date.` }]);
  }, [member?.member_id, chatLang]);
  useEffect(() => { body.current?.scrollTo({ top: 1e6, behavior: "smooth" }); }, [msgs]);

  const send = async (t) => {
    const msg = (t ?? text).trim();
    if (!msg || !member) return;
    setText("");
    const time = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    setMsgs((m) => [...m, { who: "me", text: msg, time }]);
    try {
      const r = await api("/reports", { method: "POST", body: { member_id: member.member_id, text: msg } });
      setMsgs((m) => [...m, { who: "bot", text: r.reply, time, updated: r.forecast_updated }]);
      onSent?.();
    } catch (e) {
      setMsgs((m) => [...m, { who: "bot", text: `⚠ ${e.message}`, time }]);
    }
  };

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voice = () => {
    if (!SR) { setMsgs((m) => [...m, { who: "bot", text: "Voice input needs Chrome or Edge. (Prototype.)" }]); return; }
    if (rec) { recog.current?.stop(); return; }
    const r = new SR();
    r.lang = chatLang === "kn" ? "kn-IN" : "en-IN";
    r.interimResults = false;
    r.onresult = (e) => send(e.results[0][0].transcript);
    r.onend = () => setRec(false);
    r.onerror = () => setRec(false);
    recog.current = r;
    setRec(true);
    r.start();
  };

  return (
    <div style={{ position: "sticky", top: 80 }}>
      <div className="field" style={{ marginBottom: 10 }}>
        <label>Chatting as member</label>
        <select className="input" value={member?.member_id || ""} onChange={(e) => setMember(members.data.find((m) => m.member_id === +e.target.value))}>
          {(members.data || []).map((m) => (
            <option key={m.member_id} value={m.member_id}>{m.name} · {m.cluster} · {m.crop ? `${m.crop} ${m.area_acres} ac` : "no plot yet"}</option>
          ))}
        </select>
      </div>
      <div className="phone">
        <div className="phone-screen">
          <div className="wa-head">
            <ArrowLeft size={18} />
            <div className="wa-avatar">FPO</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Hosahalli Raitha FPO</div>
              <div style={{ fontSize: 11.5, opacity: 0.8 }}>{rec ? "listening…" : "online"}</div>
            </div>
            <button className="btn sm" style={{ background: "rgba(255,255,255,.15)", color: "#fff", border: 0 }}
              onClick={() => setChatLang(chatLang === "kn" ? "en" : "kn")}>{chatLang === "kn" ? "EN" : "ಕ"}</button>
          </div>
          <div className="wa-body" ref={body}>
            {msgs.map((m, i) => (
              <div key={i} className={`bubble ${m.who}`}>
                {m.text}
                {m.updated && <div style={{ marginTop: 6, fontSize: 11.5, color: "#0b8a6c", fontWeight: 700 }}>✓ FPO forecast re-simulated</div>}
                <span className="meta">{m.time || ""}{m.who === "me" && " ✓✓"}</span>
              </div>
            ))}
          </div>
          <form className="wa-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={chatLang === "kn" ? "ಸಂದೇಶ" : "Message"} />
            {text ? <button type="submit" className="wa-send"><Send size={17} /></button>
              : <button type="button" className={`wa-send ${rec ? "rec" : ""}`} onClick={voice} title="Voice (Kannada / English)"><Mic size={17} /></button>}
          </form>
        </div>
      </div>
      <div className="quick">
        {QUICK[chatLang].map((q) => <button key={q} className="chip" onClick={() => send(q)}>{q}</button>)}
      </div>
    </div>
  );
}
