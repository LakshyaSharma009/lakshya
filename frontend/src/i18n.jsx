// English / Kannada interface strings. Kannada labels should be reviewed by a native speaker before field use.
import { createContext, useContext, useState } from "react";

const S = {
  en: {
    overview: "Season outlook", advisor: "Board decision room", contracts: "Contracts", replay: "Season replay",
    honesty: "Honesty check", trust: "Buyer trust report", field: "Field & WhatsApp",
    decide: "Decide", learn: "Prove", share: "Share", operate: "Operate",
    safe90: "90% safe", safe70: "70% safe", likely: "Most likely", tonnes: "t",
    finalDecision: "Final decision: FPO board", heroQ: "How much can we safely promise, and what if we're wrong?",
    alerts: "Alerts & early warnings", weekly: "Week-by-week deliveries", price: "Mandi vs FPO price",
    narrowing: "Range narrows as the season unfolds", members: "members", plots: "plots", acres: "acres",
    gradeA: "Grade A", gradeAB: "Grade A or B", fullSeason: "Whole season",
  },
  kn: {
    overview: "ಋತು ಮುನ್ನೋಟ", advisor: "ಮಂಡಳಿ ನಿರ್ಧಾರ", contracts: "ಒಪ್ಪಂದಗಳು", replay: "ಹಿಂದಿನ ಋತುಗಳು",
    honesty: "ಪ್ರಾಮಾಣಿಕತೆ ಪರೀಕ್ಷೆ", trust: "ಖರೀದಿದಾರರ ವಿಶ್ವಾಸ ವರದಿ", field: "ಕ್ಷೇತ್ರ ಮತ್ತು ವಾಟ್ಸಾಪ್",
    decide: "ನಿರ್ಧಾರ", learn: "ಪುರಾವೆ", share: "ಹಂಚಿಕೆ", operate: "ಕಾರ್ಯಾಚರಣೆ",
    safe90: "90% ಖಚಿತ", safe70: "70% ಖಚಿತ", likely: "ಹೆಚ್ಚು ಸಾಧ್ಯತೆ", tonnes: "ಟನ್",
    finalDecision: "ಅಂತಿಮ ನಿರ್ಧಾರ: FPO ಮಂಡಳಿ", heroQ: "ನಾವು ಎಷ್ಟು ಸುರಕ್ಷಿತವಾಗಿ ಭರವಸೆ ನೀಡಬಹುದು? ತಪ್ಪಾದರೆ ಏನಾಗುತ್ತದೆ?",
    alerts: "ಎಚ್ಚರಿಕೆಗಳು", weekly: "ವಾರವಾರು ಪೂರೈಕೆ", price: "ಮಂಡಿ ಮತ್ತು FPO ಬೆಲೆ",
    narrowing: "ಋತು ಮುಂದುವರಿದಂತೆ ಅಂದಾಜು ನಿಖರವಾಗುತ್ತದೆ", members: "ಸದಸ್ಯರು", plots: "ಹೊಲಗಳು", acres: "ಎಕರೆ",
    gradeA: "ಗ್ರೇಡ್ A", gradeAB: "ಗ್ರೇಡ್ A ಅಥವಾ B", fullSeason: "ಇಡೀ ಋತು",
  },
};

const Ctx = createContext({ lang: "en", t: (k) => S.en[k] ?? k, setLang: () => {} });

export function LangProvider({ children }) {
  const [lang, setLang] = useState(() => localStorage.getItem("lakshya.lang") || "en");
  const t = (k) => S[lang][k] ?? S.en[k] ?? k;
  const set = (l) => { localStorage.setItem("lakshya.lang", l); setLang(l); };
  return <Ctx.Provider value={{ lang, t, setLang: set }}>{children}</Ctx.Provider>;
}

export const useT = () => useContext(Ctx);
