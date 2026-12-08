"""The crop list: built-in crops, crops the FPO adds, and matching what people type to one crop.

Every crop has one key, one English name, one Kannada name and the other names people type ("tamatar",
"tomatoes"). Matching is shared by the sowing form, the WhatsApp parser and the duplicate check when an
admin adds a crop, so "Tamatoes", "tomato" and "red tomato" all land on Tomato instead of becoming three crops.

STANDARD_CROPS is a list of names only (English, Kannada, other names) to pick from when adding a crop. It
carries no yields or prices: those are entered by the FPO, because a made-up number would make the forecast
look surer than it is. The Kannada names must be reviewed by a native speaker before field use.
"""
from __future__ import annotations

import re
from dataclasses import replace

from .config import CROPS, CropSpec

BUILTIN = dict(CROPS)

# (key, English name, Kannada name, other names). Keys of built-in crops are reused.
STANDARD_CROPS: list[tuple[str, str, str, tuple[str, ...]]] = [
    ("tomato", "Tomato", "ಟೊಮೆಟೊ", ("tamatar", "tomatoes", "thakkali")),
    ("onion", "Onion", "ಈರುಳ್ಳಿ", ("eerulli", "kanda", "pyaz", "onions", "ullagaddi")),
    ("chilli", "Green chilli", "ಹಸಿರು ಮೆಣಸಿನಕಾಯಿ", ("chilli", "chili", "chilly", "mirchi", "menasinakayi")),
    ("potato", "Potato", "ಆಲೂಗಡ್ಡೆ", ("aloo", "alugadde", "potatoes")),
    ("beans", "Beans", "ಹುರುಳಿಕಾಯಿ", ("french beans", "huralikayi")),
    ("cabbage", "Cabbage", "ಎಲೆಕೋಸು", ("kosu", "patta gobi")),
    ("cauliflower", "Cauliflower", "ಹೂಕೋಸು", ("gobi", "hookosu", "phool gobi")),
    ("carrot", "Carrot", "ಗಜ್ಜರಿ", ("gajjari", "gajar", "carrots")),
    ("brinjal", "Brinjal", "ಬದನೆಕಾಯಿ", ("eggplant", "baingan", "badanekayi", "aubergine")),
    ("okra", "Okra", "ಬೆಂಡೆಕಾಯಿ", ("bhindi", "ladies finger", "bendekayi")),
    ("capsicum", "Capsicum", "ದೊಡ್ಡ ಮೆಣಸಿನಕಾಯಿ", ("bell pepper", "shimla mirch")),
    ("cucumber", "Cucumber", "ಸೌತೆಕಾಯಿ", ("southekayi", "kheera")),
    ("pumpkin", "Pumpkin", "ಕುಂಬಳಕಾಯಿ", ("kumbalakayi", "kaddu")),
    ("bottle_gourd", "Bottle gourd", "ಸೋರೆಕಾಯಿ", ("lauki", "sorekayi")),
    ("ridge_gourd", "Ridge gourd", "ಹೀರೆಕಾಯಿ", ("heerekayi", "turai")),
    ("bitter_gourd", "Bitter gourd", "ಹಾಗಲಕಾಯಿ", ("karela", "hagalakayi")),
    ("drumstick", "Drumstick", "ನುಗ್ಗೆಕಾಯಿ", ("moringa", "nuggekayi")),
    ("coriander", "Coriander", "ಕೊತ್ತಂಬರಿ", ("dhania", "kothambari", "cilantro")),
    ("garlic", "Garlic", "ಬೆಳ್ಳುಳ್ಳಿ", ("lahsun", "bellulli")),
    ("ginger", "Ginger", "ಶುಂಠಿ", ("adrak", "shunti")),
    ("ragi", "Ragi", "ರಾಗಿ", ("finger millet", "nachni")),
    ("maize", "Maize", "ಮೆಕ್ಕೆಜೋಳ", ("corn", "makka", "mekkejola")),
    ("jowar", "Jowar", "ಜೋಳ", ("sorghum", "jola")),
    ("paddy", "Paddy", "ಭತ್ತ", ("rice", "bhatta")),
    ("wheat", "Wheat", "ಗೋಧಿ", ("godhi", "gehun")),
    ("red_gram", "Red gram", "ತೊಗರಿ", ("tur", "toor", "pigeon pea", "arhar", "togari")),
    ("bengal_gram", "Bengal gram", "ಕಡಲೆ", ("chickpea", "chana", "kadale")),
    ("green_gram", "Green gram", "ಹೆಸರು", ("moong", "hesaru")),
    ("black_gram", "Black gram", "ಉದ್ದು", ("urad", "uddu")),
    ("field_bean", "Field bean", "ಅವರೆ", ("avare", "avarekalu", "hyacinth bean", "lablab")),
    ("horse_gram", "Horse gram", "ಹುರುಳಿ", ("kulthi", "hurali")),
    ("groundnut", "Groundnut", "ಕಡಲೆಕಾಯಿ", ("peanut", "kadalekai", "moongphali")),
    ("sunflower", "Sunflower", "ಸೂರ್ಯಕಾಂತಿ", ("suryakanti",)),
    ("sesame", "Sesame", "ಎಳ್ಳು", ("til", "gingelly", "ellu")),
    ("soybean", "Soybean", "ಸೋಯಾಬೀನ್", ("soya", "soyabean")),
    ("cotton", "Cotton", "ಹತ್ತಿ", ("hatti", "kapas")),
    ("sugarcane", "Sugarcane", "ಕಬ್ಬು", ("kabbu", "ganna")),
    ("turmeric", "Turmeric", "ಅರಿಶಿನ", ("haldi", "arishina")),
    ("banana", "Banana", "ಬಾಳೆಹಣ್ಣು", ("bale", "kela", "bananas")),
    ("mango", "Mango", "ಮಾವು", ("mavu", "aam", "mangoes")),
    ("papaya", "Papaya", "ಪರಂಗಿ", ("parangi",)),
    ("pomegranate", "Pomegranate", "ದಾಳಿಂಬೆ", ("anar", "dalimbe")),
    ("grapes", "Grapes", "ದ್ರಾಕ್ಷಿ", ("draksha", "angoor", "grape")),
    ("watermelon", "Watermelon", "ಕಲ್ಲಂಗಡಿ", ("kallangadi", "tarbooz")),
    ("coconut", "Coconut", "ತೆಂಗು", ("tengu", "nariyal")),
    ("arecanut", "Arecanut", "ಅಡಿಕೆ", ("adike", "supari", "betel nut")),
    ("marigold", "Marigold", "ಚೆಂಡು ಹೂ", ("chendu hoovu", "genda")),
    ("rose", "Rose", "ಗುಲಾಬಿ", ("gulabi",)),
    ("mulberry", "Mulberry", "ಹಿಪ್ಪುನೇರಳೆ", ("hippunerale",)),
]
STANDARD_BY_KEY = {k: (k, n, kn, al) for k, n, kn, al in STANDARD_CROPS}

# Words that describe the produce, not the crop: kept as the variety note when they come with a crop name.
_FILLER = {"crop", "the", "and", "of", "seed", "seeds"}


def norm(text: str) -> str:
    """Lower case, Latin letters, digits and Kannada only, single spaces."""
    t = (text or "").lower()
    t = re.sub(r"[^a-z0-9ಀ-೿ ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def edits(a: str, b: str, cap: int = 3) -> int:
    """Levenshtein distance, stopping early once it passes `cap`."""
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        if min(cur) > cap:
            return cap + 1
        prev = cur
    return prev[-1]


def _close(a: str, b: str) -> bool:
    """Same word allowing typing slips: 1 letter off for short words, 2 for longer ones."""
    if a == b:
        return True
    if min(len(a), len(b)) < 4:
        return False
    return edits(a, b, 2) <= (1 if min(len(a), len(b)) < 6 else 2)


def terms(spec: CropSpec) -> list[str]:
    out = [norm(spec.name), norm(spec.name_kn), norm(spec.key.replace("_", " "))]
    out += [norm(a) for a in spec.aliases]
    return [t for t in dict.fromkeys(out) if t]


def _score(q: str, term: str) -> tuple[int, str, str] | None:
    """(rank, how, leftover words) when `term` matches `q`; lower rank is better."""
    if q == term:
        return 0, "exact", ""
    qw, tw = q.split(), term.split()
    # the whole term inside a longer text ("red tomato", "tomato crop")
    for i in range(len(qw) - len(tw) + 1):
        if all(_close(a, b) for a, b in zip(qw[i:i + len(tw)], tw)):
            rest = [w for w in qw[:i] + qw[i + len(tw):] if w not in _FILLER]
            exact = qw[i:i + len(tw)] == tw
            return (1 if exact else 3), ("contains" if exact else "close"), " ".join(rest)
    if term.startswith(q) and len(q) >= 2:
        return 2, "prefix", ""
    if _close(q, term):
        return 3, "close", ""
    return None


def match(text: str, crops: dict[str, CropSpec] | None = None, limit: int = 8) -> list[dict]:
    """Crops that `text` could mean, best first: {key, how, matched, leftover}."""
    q = norm(text)
    if not q:
        return []
    found = []
    for key, spec in (crops if crops is not None else CROPS).items():
        best = None
        for t in terms(spec):
            s = _score(q, t)
            if s and (best is None or s[0] < best[0]):
                best = (*s, t)
        if best:
            found.append({"key": key, "rank": best[0], "how": best[1], "leftover": best[2], "matched": best[3]})
    found.sort(key=lambda x: (x["rank"], x["key"]))
    return found[:limit]


def standard_match(text: str, limit: int = 8) -> list[dict]:
    """Entries of the standard list that `text` could mean (for adding a crop)."""
    specs = {k: CropSpec(key=k, name=n, name_kn=kn, aliases=al, base_yield_t_per_acre=0, sow_start=(1, 1),
                         sow_days=1, duration_days=1, harvest_spread=(1.0,), base_price=0, price_vol=0, fpo_price=0,
                         grade_a_logit=0)
             for k, n, kn, al in STANDARD_CROPS}
    out = []
    for m in match(text, specs, limit):
        k, n, kn, al = STANDARD_BY_KEY[m["key"]]
        out.append({**m, "name": n, "name_kn": kn, "aliases": list(al), "in_use": k in CROPS})
    return out


def make_key(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", (name or "").lower()).strip("_")[:20] or "crop"
    key, i = base, 2
    while key in CROPS:
        suffix = f"_{i}"
        key, i = base[: 20 - len(suffix)] + suffix, i + 1
    return key


def custom_spec(c: dict) -> CropSpec:
    """A CropSpec from an FPO-added crop. With no history it uses the wide new-crop prior in the engine."""
    m, d = (int(x) for x in c["sow_start"].split("-"))
    weeks = int(c["harvest_weeks"])
    return CropSpec(
        key=c["key"], name=c["name"], name_kn=c.get("name_kn") or c["name"], aliases=tuple(c.get("aliases") or ()),
        base_yield_t_per_acre=float(c["yield_t_per_acre"]), sow_start=(m, d), sow_days=int(c["sow_days"]),
        duration_days=int(c["duration_days"]), harvest_spread=tuple([1.0 / weeks] * weeks),
        base_price=float(c["mandi_price"]), price_vol=0.30, fpo_price=float(c["fpo_price"]), grade_a_logit=0.0,
        has_history=False, prior_cv=0.45, custom=True,
    )


def apply(settings: dict) -> None:
    """Bring the shared CROPS registry in line with this FPO's settings. Crops are added, never removed,
    so a request in flight never meets a crop that just vanished."""
    extra = settings.get("crop_aliases") or {}
    for key, spec in BUILTIN.items():
        CROPS[key] = replace(spec, aliases=tuple(dict.fromkeys([*spec.aliases, *extra.get(key, [])])))
    for c in settings.get("custom_crops") or []:
        CROPS[c["key"]] = custom_spec({**c, "aliases": [*(c.get("aliases") or []), *extra.get(c["key"], [])]})
