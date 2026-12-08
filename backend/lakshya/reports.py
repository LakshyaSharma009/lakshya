"""Farmer reporting prototype: parse short WhatsApp / voice-transcribed messages.

This simulates what members would send. It is not connected to WhatsApp.

Members can write in English or Kannada (or a mix), e.g.
    "SOW TOMATO 1.5"                  "ಬಿತ್ತನೆ ಟೊಮೆಟೊ ೧.೫ ಎಕರೆ"
    "SOW TOMATO 1 acre 20 gunta"      "ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1 ಎಕರೆ 20 ಗುಂಟೆ"    (40 guntas = 1 acre)
    "CROP GOOD" / "PEST"              "ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ" / "ಕೀಟ ಬಾಧೆ"
    "HARVEST 12/01"                   "ಕಟಾವು 12/01"
    "PRICE"                           "ಬೆಲೆ"
A shared location arrives as a structured {lat, lon} message, the way the WhatsApp Cloud API
delivers location messages; it is handled by the service, not by this text parser.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

KN_DIGITS = str.maketrans("೦೧೨೩೪೫೬೭೮೯", "0123456789")

CROP_WORDS = {
    "tomato": ["tomato", "tamato", "ಟೊಮೆಟೊ", "ಟೊಮ್ಯಾಟೊ", "ಟೊಮೇಟೊ"],
    "onion": ["onion", "ಈರುಳ್ಳಿ", "ಉಳ್ಳಾಗಡ್ಡಿ"],
    "chilli": ["chilli", "chili", "mirchi", "ಮೆಣಸಿನಕಾಯಿ", "ಮೆಣಸು"],
}
INTENT_WORDS = {
    "sow": ["sow", "sowing", "planted", "ಬಿತ್ತನೆ", "ಬಿತ್ತಿದೆ", "ನಾಟಿ"],
    "condition": ["crop", "condition", "ಬೆಳೆ", "pest", "disease", "ಕೀಟ", "ರೋಗ"],
    "harvest": ["harvest", "ಕಟಾವು", "ಕೊಯ್ಲು"],
    "price": ["price", "rate", "ಬೆಲೆ", "ದರ"],
    "help": ["help", "hi", "hello", "ಸಹಾಯ", "ನಮಸ್ಕಾರ"],
}
CONDITION_WORDS = {
    "good": ["good", "fine", "healthy", "ಚೆನ್ನಾಗಿದೆ", "ಉತ್ತಮ", "ಒಳ್ಳೆಯದು"],
    "average": ["average", "ok", "okay", "ಸಾಧಾರಣ", "ಪರವಾಗಿಲ್ಲ"],
    "poor": ["bad", "poor", "damaged", "ಕೆಟ್ಟದಾಗಿದೆ", "ಹಾಳಾಗಿದೆ", "ಕಡಿಮೆ"],
    "pest": ["pest", "insect", "disease", "ಕೀಟ", "ರೋಗ", "ಹುಳು"],
}
CROP_KN = {"tomato": "ಟೊಮೆಟೊ", "onion": "ಈರುಳ್ಳಿ", "chilli": "ಮೆಣಸಿನಕಾಯಿ"}
CROP_EN = {"tomato": "tomato", "onion": "onion", "chilli": "green chilli"}


def _crop_kn(key: str) -> str:
    from .config import CROPS
    return CROP_KN.get(key) or (CROPS[key].name_kn if key in CROPS else key)


def _crop_en(key: str) -> str:
    from .config import CROPS
    return CROP_EN.get(key) or (CROPS[key].name.lower() if key in CROPS else key)
ACRE_WORDS = r"(?:acres?|ac|ekare|ಎಕರೆ)"
GUNTA_WORDS = r"(?:guntas?|gunthas?|gunte|ಗುಂಟೆ|ಗುಂಟ)"
GUNTAS_PER_ACRE = 40


@dataclass
class Parsed:
    intent: str
    language: str
    crop: str | None = None
    area: float | None = None
    when: date | None = None
    condition: str | None = None
    problems: list[str] = field(default_factory=list)


def _has(text: str, words: list[str]) -> bool:
    """English words match whole tokens ('hi' must not match 'chilli'); Kannada matches stems."""
    tokens = set(re.findall(r"[a-z]+", text))
    return any((w in tokens) if w.isascii() else (w in text) for w in words)


def detect_language(text: str) -> str:
    return "kn" if re.search(r"[ಀ-೿]", text) else "en"


def parse_area(t: str) -> tuple[float | None, str]:
    """Acres from '1.5', '1.5 acres', '1 acre 20 gunta', '20 guntas'. Returns (acres, rest of the text)."""
    m = re.search(rf"(\d+(?:\.\d+)?)(?:\s*{ACRE_WORDS}\s*|\s+)(\d+(?:\.\d+)?)\s*{GUNTA_WORDS}", t)
    if m:
        return float(m.group(1)) + float(m.group(2)) / GUNTAS_PER_ACRE, t.replace(m.group(0), " ")
    m = re.search(rf"(\d+(?:\.\d+)?)\s*{GUNTA_WORDS}", t)
    if m:
        return float(m.group(1)) / GUNTAS_PER_ACRE, t.replace(m.group(0), " ")
    m = re.search(r"\d+(?:\.\d+)?", t)
    if m:
        return float(m.group(0)), t.replace(m.group(0), " ", 1)
    return None, t


def parse(text: str, today: date) -> Parsed:
    lang = detect_language(text)
    t = text.translate(KN_DIGITS).lower().strip()
    intent = "unknown"
    for name in ("sow", "harvest", "price", "condition", "help"):
        if _has(t, INTENT_WORDS[name]):
            intent = name
            break
    if intent == "unknown" and any(_has(t, w) for w in CONDITION_WORDS.values()):
        intent = "condition"
    p = Parsed(intent=intent, language=lang)
    for crop, words in CROP_WORDS.items():
        if _has(t, words):
            p.crop = crop
    if p.crop is None:  # any other crop in the FPO's list, by name, Kannada name or another name
        from .crops import match
        for word in t.split():
            hit = [m for m in match(word) if m["rank"] <= 1 and len(word) >= 3]
            if hit:
                p.crop = hit[0]["key"]
                break
    m = re.search(r"(\d{1,2})[/\-](\d{1,2})(?:[/\-](\d{2,4}))?", t)
    if m:
        d, mo = int(m.group(1)), int(m.group(2))
        y = int(m.group(3)) if m.group(3) else today.year
        y = y + 2000 if y < 100 else y
        try:
            p.when = date(y, mo, d)
            if intent == "harvest" and p.when < today and not m.group(3):
                p.when = date(y + 1, mo, d)
        except ValueError:
            p.problems.append("date")
        t = t.replace(m.group(0), " ")
    if intent == "sow":
        a, t = parse_area(t)
        if a is not None:
            if 0.05 <= a <= 50:
                p.area = round(a, 3)
            else:
                p.problems.append("area")
    if intent == "condition":
        for cond in ("pest", "poor", "average", "good"):
            if _has(t, CONDITION_WORDS[cond]):
                p.condition = cond
                break
    if intent == "sow" and p.crop is None:
        p.problems.append("crop")
    if intent == "sow" and p.area is None and "area" not in p.problems:
        p.problems.append("area")
    return p


def fmt_area(acres: float, kn: bool = False) -> str:
    """1.5 -> '1 acre 20 guntas'."""
    whole = int(acres)
    guntas = round((acres - whole) * GUNTAS_PER_ACRE)
    if guntas == GUNTAS_PER_ACRE:
        whole, guntas = whole + 1, 0
    a, g = ("ಎಕರೆ", "ಗುಂಟೆ") if kn else ("acre" if whole == 1 else "acres", "guntas")
    if guntas and whole:
        return f"{whole} {a} {guntas} {g}"
    if guntas:
        return f"{guntas} {g}"
    return f"{whole} {a}"


PROBLEM_KN = {"area": "ವಿಸ್ತೀರ್ಣ", "crop": "ಬೆಳೆ", "date": "ದಿನಾಂಕ"}


def reply(p: Parsed, name: str, fpo_price: float | None = None, expected_delivery: str | None = None) -> str:
    kn = p.language == "kn"
    if p.intent == "help" or p.intent == "unknown":
        if kn:
            return ("ನಮಸ್ಕಾರ! ಹೀಗೆ ಕಳುಹಿಸಿ:\n- ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1 ಎಕರೆ 20 ಗುಂಟೆ\n- ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ / ಕೀಟ\n"
                    "- ಕಟಾವು 12/01\n- ಬೆಲೆ\n- ನಿಮ್ಮ ಹೊಲದ ಸ್ಥಳ ಹಂಚಿ")
        return ("Namaskara! You can send:\n- SOW TOMATO 1 acre 20 gunta\n- CROP GOOD / POOR / PEST\n"
                "- HARVEST 12/01\n- PRICE\n- your plot's location")
    if p.problems:
        if kn:
            missing = ", ".join(PROBLEM_KN.get(x, x) for x in p.problems)
            return f"ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ ({missing}). ಉದಾ: ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1 ಎಕರೆ 20 ಗುಂಟೆ"
        return f"Sorry, I could not read the {', '.join(p.problems)}. Example: SOW TOMATO 1 acre 20 gunta"
    if p.intent == "sow":
        if kn:
            return f"ಧನ್ಯವಾದಗಳು {name}! ನಿಮ್ಮ ಬಿತ್ತನೆ ದಾಖಲಾಗಿದೆ: {_crop_kn(p.crop)}, {fmt_area(p.area, True)}."
        return f"Thank you {name}! Sowing recorded: {_crop_en(p.crop)}, {fmt_area(p.area)}."
    if p.intent == "condition":
        cond = p.condition or "noted"
        if kn:
            extra = " FPO ಕ್ಷೇತ್ರ ಸಿಬ್ಬಂದಿಗೆ ಈ ವರದಿ ತಲುಪಿದೆ." if cond in ("poor", "pest") else ""
            return f"ಧನ್ಯವಾದಗಳು {name}! ಬೆಳೆ ಸ್ಥಿತಿ ದಾಖಲಾಗಿದೆ.{extra}"
        extra = " The FPO field staff can see this report." if cond in ("poor", "pest") else ""
        return f"Thank you {name}! Crop condition recorded as '{cond}'.{extra}"
    if p.intent == "harvest":
        when = p.when.strftime("%d %b") if p.when else "not given"
        return (f"ಧನ್ಯವಾದಗಳು {name}! ಕಟಾವು ದಿನಾಂಕ ದಾಖಲಾಗಿದೆ: {when}." if kn
                else f"Thank you {name}! Expected harvest date recorded: {when}.")
    if p.intent == "price":
        price = f"Rs {fpo_price:.2f}/kg" if fpo_price else "not set yet"
        if kn:
            return f"ಈ ಋತುವಿನ FPO ಖರೀದಿ ಬೆಲೆ {price}."
        return f"This season's FPO purchase price is {price}."
    return "OK"


def location_reply(name: str, kn: bool, attached: bool, km_from_village: float | None) -> str:
    far = km_from_village is not None and km_from_village > 15
    if kn:
        if not attached:
            return f"ಧನ್ಯವಾದಗಳು {name}! ಸ್ಥಳ ಸಿಕ್ಕಿದೆ. ಮೊದಲು ಬಿತ್ತನೆ ವರದಿ ಕಳುಹಿಸಿ, ನಂತರ ಸ್ಥಳವನ್ನು ಹೊಲಕ್ಕೆ ಸೇರಿಸುತ್ತೇವೆ."
        return f"ಧನ್ಯವಾದಗಳು {name}! ನಿಮ್ಮ ಹೊಲದ ಸ್ಥಳ ದಾಖಲಾಗಿದೆ." + (" ಇದು ನಿಮ್ಮ ಊರಿನಿಂದ ದೂರವಿದೆ, ಸಿಬ್ಬಂದಿ ಪರಿಶೀಲಿಸುತ್ತಾರೆ." if far else "")
    if not attached:
        return f"Thank you {name}! Location received. Send a sowing report first and we will attach it to the plot."
    return f"Thank you {name}! Your plot's location is recorded." + (
        " It is far from your village, so FPO staff will check it." if far else "")
