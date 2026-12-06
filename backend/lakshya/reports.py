"""Farmer reporting prototype: parse short WhatsApp / voice-transcribed messages.

Members can write in English or Kannada (or a mix), e.g.
    "SOW TOMATO 1.5"                  "ಬಿತ್ತನೆ ಟೊಮೆಟೊ ೧.೫ ಎಕರೆ"
    "CROP GOOD" / "PEST"              "ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ" / "ಕೀಟ ಬಾಧೆ"
    "HARVEST 12/01"                   "ಕಟಾವು 12/01"
    "PRICE"                           "ಬೆಲೆ"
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
    nums = re.findall(r"\d+(?:\.\d+)?", t)
    if nums and intent == "sow":
        a = float(nums[0])
        if 0.05 <= a <= 50:
            p.area = a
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


def reply(p: Parsed, name: str, fpo_price: float | None = None, expected_delivery: str | None = None) -> str:
    kn = p.language == "kn"
    if p.intent == "help" or p.intent == "unknown":
        if kn:
            return ("ನಮಸ್ಕಾರ! ಹೀಗೆ ಕಳುಹಿಸಿ:\n• ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1.5 ಎಕರೆ\n• ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ / ಕೀಟ\n"
                    "• ಕಟಾವು 12/01\n• ಬೆಲೆ")
        return ("Namaskara! You can send:\n• SOW TOMATO 1.5 (acres)\n• CROP GOOD / POOR / PEST\n"
                "• HARVEST 12/01\n• PRICE")
    if p.problems:
        missing = ", ".join(p.problems)
        return (f"ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ ({missing}). ಉದಾ: ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1.5 ಎಕರೆ" if kn
                else f"Sorry, I could not read the {missing}. Example: SOW TOMATO 1.5")
    if p.intent == "sow":
        if kn:
            return f"ಧನ್ಯವಾದಗಳು {name}! ನಿಮ್ಮ ಬಿತ್ತನೆ ದಾಖಲಾಗಿದೆ: {CROP_KN[p.crop]}, {p.area:g} ಎಕರೆ."
        return f"Thank you {name}! Sowing recorded: {p.crop}, {p.area:g} acres. The FPO forecast is updated."
    if p.intent == "condition":
        cond = p.condition or "noted"
        if kn:
            extra = " ಕೃಷಿ ಸಲಹೆಗಾರರು ಶೀಘ್ರದಲ್ಲೇ ಭೇಟಿ ನೀಡುತ್ತಾರೆ." if cond in ("poor", "pest") else ""
            return f"ಧನ್ಯವಾದಗಳು {name}! ಬೆಳೆ ಸ್ಥಿತಿ ದಾಖಲಾಗಿದೆ.{extra}"
        extra = " An agronomist will visit soon." if cond in ("poor", "pest") else ""
        return f"Thank you {name}! Crop condition recorded as '{cond}'.{extra}"
    if p.intent == "harvest":
        when = p.when.strftime("%d %b") if p.when else "-"
        return (f"ಧನ್ಯವಾದಗಳು {name}! ಕಟಾವು ದಿನಾಂಕ ದಾಖಲಾಗಿದೆ: {when}." if kn
                else f"Thank you {name}! Expected harvest date recorded: {when}.")
    if p.intent == "price":
        price = f"₹{fpo_price:.2f}/kg" if fpo_price else "-"
        if kn:
            return f"ಈ ಋತುವಿನ FPO ಖರೀದಿ ಬೆಲೆ {price}. ಪಾವತಿ ವಿತರಣೆಯ 7 ದಿನಗಳ ಒಳಗೆ."
        return f"This season's FPO purchase price is {price}. Payment within 7 days of delivery."
    return "OK"
