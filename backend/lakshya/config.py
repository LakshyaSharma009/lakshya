"""Central configuration for Lakshya."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
ARTIFACT_DIR = Path(os.environ.get("LAKSHYA_ARTIFACTS", BACKEND_DIR / "artifacts"))
DATABASE_URL = os.environ.get("DATABASE_URL", f"sqlite:///{(ARTIFACT_DIR / 'lakshya.db').as_posix()}")
FRONTEND_DIST = BACKEND_DIR.parent / "frontend" / "dist"
REAL_DATA_DIR = Path(os.environ.get("LAKSHYA_REAL_DATA", BACKEND_DIR / "data" / "real"))

# Staff PIN for every /api route except the buyer report. In demo mode the PIN screen shows it.
DEFAULT_STAFF_PIN = "2468"
STAFF_PIN = os.environ.get("LAKSHYA_STAFF_PIN", DEFAULT_STAFF_PIN)

# Forecast stages, in the order information arrives during a season.
STAGES = ("sowing", "mid", "preharvest")
STAGE_LABELS = {"sowing": "At sowing", "mid": "Mid-season", "preharvest": "Before harvest"}

# Quantile levels the yield model predicts (as yield-per-acre ratios).
QUANTILES = (0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 0.8, 0.9, 0.95)

# Promise levels shown to the board: name -> probability the volume is met.
#   Safe: met in 9 of 10 seasons.  Balanced: 7 of 10.  Risky: 1 of 2.
PROMISE_LEVELS = {"safe": 0.90, "balanced": 0.70, "risky": 0.50}

N_SIMS = int(os.environ.get("LAKSHYA_SIMS", 10_000))
N_SIMS_BACKTEST = 4_000

FIRST_YEAR = 2012
CURRENT_YEAR = 2026  # the season the demo data is generated for; Season settings can close it
BACKTEST_FROM = 2018
# With fewer completed seasons than this, shared-shock estimates are unreliable, so the
# engine falls back to deliberately conservative values (wider ranges) and says so.
FEW_SEASONS = 6
DEFAULT_DEMO_DATE = date(2026, 12, 6)

# Buyer's replacement cost: if the FPO falls short, the buyer buys the gap at the mandi plus this
# handling markup (transport, sorting, a trader's margin). A stated assumption, shown in the UI.
BUYER_HANDLING_MARKUP = 0.10


@dataclass(frozen=True)
class CropSpec:
    key: str
    name: str
    name_kn: str
    base_yield_t_per_acre: float  # typical yield for a good plot
    sow_start: tuple[int, int]  # (month, day) start of the sowing window
    sow_days: int  # length of the sowing window
    duration_days: int  # sowing to first harvest
    harvest_spread: tuple[float, ...]  # share of the plot's harvest in each consecutive week
    base_price: float  # long-run mandi price, Rs/kg
    price_vol: float  # season-to-season log price volatility
    fpo_price: float  # FPO purchase price for members, Rs/kg (2026 terms)
    grade_a_logit: float
    has_history: bool = True
    prior_cv: float = 0.35  # used only when no history exists
    aliases: tuple[str, ...] = ()  # other names people type for this crop (see crops.py)
    custom: bool = False  # added by the FPO in Settings, not built in


CROPS: dict[str, CropSpec] = {
    "tomato": CropSpec(
        key="tomato", name="Tomato", name_kn="ಟೊಮೆಟೊ", base_yield_t_per_acre=11.0,
        sow_start=(9, 15), sow_days=35, duration_days=105,
        harvest_spread=(0.3, 0.45, 0.25), base_price=14.0, price_vol=0.24,
        fpo_price=13.6, grade_a_logit=0.1, aliases=("tamatar", "tomatoes", "thakkali"),
    ),
    "onion": CropSpec(
        key="onion", name="Onion", name_kn="ಈರುಳ್ಳಿ", base_yield_t_per_acre=7.5,
        sow_start=(10, 20), sow_days=40, duration_days=130,
        harvest_spread=(0.5, 0.5), base_price=18.0, price_vol=0.27,
        fpo_price=17.5, grade_a_logit=0.4, aliases=("eerulli", "kanda", "pyaz", "onions"),
    ),
    "chilli": CropSpec(
        key="chilli", name="Green chilli", name_kn="ಹಸಿರು ಮೆಣಸಿನಕಾಯಿ", base_yield_t_per_acre=4.5,
        sow_start=(9, 25), sow_days=30, duration_days=95,
        harvest_spread=(0.25, 0.25, 0.25, 0.25), base_price=30.0, price_vol=0.30,
        fpo_price=29.0, grade_a_logit=0.0, has_history=False, prior_cv=0.45,
        aliases=("chilli", "chili", "chilly", "mirchi", "menasinakayi"),
    ),
}

GRADES = ("A", "B", "C")
GRADE_RULES = {"A": ("A",), "AB": ("A", "B")}

DEMO_FPO_NAME = "Demo Farmer Producer Company"


@dataclass
class ContractTerms:
    price_per_kg: float = 13.0
    penalty_per_tonne: float = 6_000.0  # Rs per tonne short
    distress_price_per_kg: float = 6.0  # what unplanned surplus fetches
    extra: dict = field(default_factory=dict)
