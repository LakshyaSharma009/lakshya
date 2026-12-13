"""Application service: loads data and models once, caches simulations, answers API questions.

Everything time-dependent (today's date, the season, each crop's stage) comes from Season settings,
stored in the `settings` table, not from constants.
"""
from __future__ import annotations

import base64
import csv
import difflib
import io
import json
import math
import re
import threading
import uuid
from datetime import date, datetime, timedelta

import joblib
import numpy as np
import pandas as pd
from scipy.stats import binom
from sqlalchemy import delete, func, select

from . import crops as cropreg
from . import reports
from .config import (ARTIFACT_DIR, BUYER_HANDLING_MARKUP, CROPS, CURRENT_YEAR, DEFAULT_DEMO_DATE, DEMO_FPO_NAME,
                     FEW_SEASONS, N_SIMS, STAGE_LABELS, STAGES, ContractTerms)
from .db import (Base, BacktestRow, Cluster, Contract, CropRequest, Delivery, FieldReport, FieldVisit, ForecastSnapshot,
                 Harvest, Member, Planting, Season, Setting, add_missing_columns, get_engine, make_session_factory,
                 read_tables)
from .decisions import (ContractSpec, board_options, contract_volume, distribution_summary, ledger,
                        promise_levels, topup_table, weekly_bands)
from .engine import SimResult
from .features import build_frame, calendar_start, season_start, stage_date, stage_for_date
from .realdata import load_real_ndvi, load_real_prices

STAGE_INFO = {
    "sowing": ["Member sowing records (crop, area, date, variety)", "Members' past harvests and deliveries",
               "Mandi price at sowing"],
    "mid": ["Rainfall for each village", "Satellite crop greenness for each village",
            "Latest mandi price"],
    "preharvest": ["Field staff checks on sample plots", "Grade estimates from sample photos",
                   "Mandi price two weeks before harvest"],
}
DEFAULT_SETTINGS = {
    "fpo_name": DEMO_FPO_NAME, "demo_mode": True, "current_year": CURRENT_YEAR,
    "demo_date": DEFAULT_DEMO_DATE.isoformat(), "stage_override": {}, "history_from": None,
    "data_sources": {"rainfall": {"status": "simulated"}, "satellite": {"status": "simulated"},
                     "mandi_prices": {"status": "simulated"}},
}
IRRIGATION_TYPES = ("drip", "borewell", "rainfed")
MAX_KM_FROM_VILLAGE = 15.0
PHOTO_DIR = ARTIFACT_DIR / "photos"


class NoData(ValueError):
    """A request is valid but there is nothing to show yet (for example no sowing records)."""


class NotFound(ValueError):
    pass


def _iso(d) -> str | None:
    if d is None or (isinstance(d, float) and math.isnan(d)) or d is pd.NaT:
        return None
    return d.isoformat() if hasattr(d, "isoformat") else str(d)


def _s(x) -> str | None:
    """A text value from pandas, with missing values (NaN or None) as None."""
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else str(x)


def _f(x) -> float | None:
    return None if x is None or (isinstance(x, float) and math.isnan(x)) or pd.isna(x) else float(x)


def km_between(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def season_year_of(d: date) -> int:
    """Rabi season year a date belongs to (June to May)."""
    return d.year if d.month >= 6 else d.year - 1


class Service:
    def __init__(self, engine=None):
        self.engine = engine or get_engine()
        Base.metadata.create_all(self.engine)  # creates tables that an older database does not have yet
        add_missing_columns(self.engine)
        self.Session = make_session_factory(self.engine)
        self._lock = threading.RLock()
        self.job = {"state": "idle", "progress": 0.0, "label": "", "started": None, "finished": None,
                    "error": None, "reason": None}
        self._imports: dict[str, dict] = {}
        self._load_bundle()
        self.reload()

    # ------------------------------------------------------------------ models and data
    def _load_bundle(self) -> None:
        bundle = joblib.load(ARTIFACT_DIR / "models.joblib")
        meta = json.loads((ARTIFACT_DIR / "backtest.json").read_text())
        with self.engine.connect() as c:
            bt = pd.read_sql_table("backtest", c)
        with self._lock:
            self.models = bundle["models"]
            self.widen = bundle["widen"]
            self.trained_at = bundle.get("trained_at")
            self.trained_seasons = bundle.get("seasons") or sorted(self.models["sowing"].train_years)
            self.backtest_meta = meta
            self.backtest = bt

    def reload(self) -> None:
        with self._lock:
            self.settings = self._read_settings()
            cropreg.apply(self.settings)
            keys = [*cropreg.BUILTIN, *(c["key"] for c in self.settings.get("custom_crops") or [])]
            self.crops = {k: CROPS[k] for k in keys}
            self.tables = read_tables(self.engine)
            self.real_prices = load_real_prices()
            self.real_ndvi = load_real_ndvi()
            self.frames: dict[str, pd.DataFrame] = {}
            self.sims: dict[tuple, SimResult] = {}
            self._dirty_snapshots = set(self.crops)

    def _refresh_deliveries(self) -> None:
        """Deliveries do not change model inputs, so only that table is re-read (no re-simulation)."""
        with self.engine.connect() as c:
            d = pd.read_sql_table("deliveries", c)
        for col in ("date", "payment_date"):
            d[col] = pd.to_datetime(d[col])
        with self._lock:
            self.tables["deliveries"] = d

    def _read_settings(self) -> dict:
        out = json.loads(json.dumps(DEFAULT_SETTINGS))
        with self.Session() as s:
            for row in s.scalars(select(Setting)).all():
                out[row.key] = json.loads(row.value)
        return out

    def _write_settings(self, values: dict) -> None:
        with self.Session() as s:
            for k, v in values.items():
                s.merge(Setting(key=k, value=json.dumps(v)))
            s.commit()

    @property
    def year(self) -> int:
        return int(self.settings["current_year"])

    @property
    def today(self) -> date:
        return date.fromisoformat(self.settings["demo_date"])

    @property
    def demo(self) -> bool:
        return bool(self.settings.get("demo_mode", True))

    def frame(self, stage: str) -> pd.DataFrame:
        with self._lock:
            if stage not in self.frames:
                self.frames[stage] = build_frame(self.tables, stage)
            return self.frames[stage]

    def current_stage(self, crop: str) -> str:
        override = (self.settings.get("stage_override") or {}).get(crop)
        return override if override in STAGES else stage_for_date(self.year, crop, self.today)

    def available_stages(self, crop: str) -> list[str]:
        return list(STAGES[: STAGES.index(self.current_stage(crop)) + 1])

    def _check(self, crop: str, stage: str | None) -> str:
        if crop not in self.crops:
            raise ValueError(f"Unknown crop '{crop}'")
        stage = stage or self.current_stage(crop)
        if stage not in STAGES:
            raise ValueError(f"Unknown stage '{stage}'")
        if stage not in self.available_stages(crop):
            raise ValueError(f"{STAGE_LABELS[stage]} information is not available yet for {CROPS[crop].name.lower()}")
        return stage

    def _known_crop(self, crop: str) -> bool:
        return crop in set(self.models["sowing"].oof["crop"])

    def sim(self, crop: str, stage: str | None = None) -> SimResult:
        stage = self._check(crop, stage)
        key = (crop, stage)
        with self._lock:
            if key not in self.sims:
                f = self.frame(stage)
                target = f[(f["year"] == self.year) & (f["crop"] == crop)]
                if target.empty:
                    raise NoData(f"No sowing records for {CROPS[crop].name.lower()} in {self.year} yet. "
                                 f"Record sowing reports to get a forecast.")
                s = self.models[stage].simulate(self.tables, target, crop, self.year, N_SIMS,
                                                seed=STAGES.index(stage) + 101, price_asof=self.today)
                s.widen = float(self.widen.get(stage, 1.0))
                self.sims[key] = s
            return self.sims[key]

    def fpo_price(self, crop: str, year: int | None = None) -> float:
        s = self.tables["seasons"]
        r = s[(s["year"] == (year or self.year)) & (s["crop"] == crop)]
        if r.empty:
            return CROPS[crop].fpo_price
        return float(r["fpo_price"].iloc[0])

    def seasons_of_history(self) -> int:
        h = self.tables["harvests"].merge(self.tables["plantings"][["planting_id", "year"]], on="planting_id")
        return int(h["year"].nunique())

    # ------------------------------------------------------------------ meta
    def meta(self) -> dict:
        p = self.tables["plantings"]
        cur = p[p["year"] == self.year]
        crops = []
        for k, spec in self.crops.items():
            c = cur[cur["crop"] == k]
            crops.append({
                "key": k, "name": spec.name, "name_kn": spec.name_kn, "current_stage": self.current_stage(k),
                "stage_overridden": k in (self.settings.get("stage_override") or {}),
                "stages": self.available_stages(k), "plots": int(len(c)), "members": int(c["member_id"].nunique()),
                "area_acres": float(c["area_acres"].sum()), "fpo_price": self.fpo_price(k),
                "has_history": self._known_crop(k), "base_yield_t_per_acre": spec.base_yield_t_per_acre,
                "aliases": list(spec.aliases), "custom": spec.custom,
                "season_start": season_start(self.year, k).isoformat(),
                "calendar_start": calendar_start(self.year, k).isoformat(),
                "stage_dates": {s: stage_date(self.year, k, s).isoformat() for s in STAGES},
            })
        m = self.tables["members"]
        n_hist = self.seasons_of_history()
        return {
            "fpo": self.settings["fpo_name"], "demo": self.demo, "today": self.today.isoformat(), "year": self.year,
            "members": int((m["joined_year"] <= self.year).sum()),
            "new_members": int((m["joined_year"] == self.year).sum()),
            "villages": self.tables["clusters"].to_dict("records"),
            "crops": crops, "stages": [{"key": s, "label": STAGE_LABELS[s], "sources": STAGE_INFO[s]} for s in STAGES],
            "seasons_of_history": n_hist, "few_seasons": n_hist < FEW_SEASONS,
            "sims": N_SIMS, "data_sources": self.data_sources(),
            "models": {"trained_at": self.trained_at, "seasons": len(self.trained_seasons)},
        }

    def data_sources(self) -> dict:
        ds = json.loads(json.dumps(self.settings.get("data_sources") or DEFAULT_SETTINGS["data_sources"]))
        if len(self.real_prices):
            markets = sorted(set(self.real_prices["market"]))
            ds["mandi_prices"] = {"status": "real", "source": f"Agmarknet, {', '.join(markets)}",
                                  "updated": self.real_prices["date"].max().date().isoformat(),
                                  "crops": sorted(set(self.real_prices["crop"])), "used_for": "price chart"}
        if self.real_ndvi is not None and len(self.real_ndvi):
            ds["satellite"] = {"status": "real", "source": "Sentinel-2 via Earth Engine",
                               "updated": self.real_ndvi["date"].max().date().isoformat()}
        return ds

    def crop_tabs(self) -> list[dict]:
        """Every crop with this season's Safe number, what is still free to promise and its most urgent alert,
        for the crop picker. Crops with no sowing record this season come back with safe = None."""
        worst: dict[str, dict] = {}
        try:
            for a in self.alerts():  # sorted most severe first
                worst.setdefault(a["crop"], {"kind": a["kind"], "severity": a["severity"]})
        except NoData:
            pass
        out = []
        for k in self.crops:
            row = {"key": k, "safe": None, "plots": 0, "low_confidence": False, "still_safe_t": None,
                   "signed_t": 0.0, "attention": worst.get(k)}
            try:
                sim = self.sim(k)
                lv = promise_levels(contract_volume(sim, ContractSpec("A")))
                signed = [c for c in self.contracts(k) if c["kind"] == "firm" and c["status"] == "signed"]
                led = ledger(sim, signed)
                row.update(safe=lv["safe"], plots=int(len(sim.plots)), low_confidence=sim.low_confidence,
                           still_safe_t=float(led["headroom"]["A"]["safe"]),
                           signed_t=float(sum(c["volume_t"] for c in signed)))
            except NoData:
                pass
            out.append(row)
        return out

    # ------------------------------------------------------------------ crop list
    def crop_list(self) -> dict:
        p = self.tables["plantings"]
        rows = []
        for k, spec in self.crops.items():
            mine = p[p["crop"] == k]
            rows.append({"key": k, "name": spec.name, "name_kn": spec.name_kn, "aliases": list(spec.aliases),
                         "custom": spec.custom, "plots_this_season": int((mine["year"] == self.year).sum()),
                         "plots_all": int(len(mine)), "has_history": self._known_crop(k),
                         "yield_t_per_acre": spec.base_yield_t_per_acre, "duration_days": spec.duration_days,
                         "fpo_price": self.fpo_price(k)})
        standard = [{"key": k, "name": n, "name_kn": kn, "aliases": list(al)}
                    for k, n, kn, al in cropreg.STANDARD_CROPS if k not in self.crops]
        return {"crops": rows, "requests": self.crop_requests(), "standard": standard}

    def crop_search(self, q: str) -> dict:
        """What a typed crop name could mean: crops in this FPO's list, then entries of the standard list."""
        mine = []
        for m in cropreg.match(q, self.crops):
            spec = self.crops[m["key"]]
            mine.append({**m, "name": spec.name, "name_kn": spec.name_kn})
        standard = [x for x in cropreg.standard_match(q) if x["key"] not in self.crops]
        return {"crops": mine, "standard": standard}

    def _name_clash(self, name: str, aliases: list[str], skip: str | None = None) -> dict | None:
        """The crop already called `name` (or one of its other names), so the same crop is never added twice."""
        for text in [name, *aliases]:
            for m in cropreg.match(text, {k: v for k, v in self.crops.items() if k != skip}):
                if m["how"] == "exact" or (m["how"] == "close" and not m["leftover"]):
                    return {"key": m["key"], "name": self.crops[m["key"]].name, "typed": text, "how": m["how"]}
        return None

    @staticmethod
    def _clean_aliases(aliases) -> list[str]:
        out = []
        for a in aliases or []:
            a = " ".join(str(a).split())[:40]
            if a and cropreg.norm(a) not in {cropreg.norm(x) for x in out}:
                out.append(a)
        return out[:20]

    def add_crop(self, data: dict) -> dict:
        name = " ".join((data.get("name") or "").split())[:40]
        if name.islower():
            name = name[0].upper() + name[1:]  # "dragon fruit" -> "Dragon fruit"; leaves "Byadgi Chilli" as typed
        if len(name) < 2:
            raise ValueError("Give the crop a name.")
        aliases = self._clean_aliases(data.get("aliases"))
        clash = self._name_clash(name, aliases)
        if clash and (clash["how"] == "exact" or not data.get("confirm_new")):
            raise ValueError(f"'{clash['typed']}' is already in the list as {clash['name']}."
                             if clash["how"] == "exact" else
                             f"'{clash['typed']}' looks like {clash['name']}. Merge into {clash['name']}, "
                             f"or confirm that it is a different crop.")
        m, d = data["sow_start"].month, data["sow_start"].day
        c = {"key": cropreg.make_key(data.get("key") if data.get("key") and data["key"] not in self.crops else name),
             "name": name, "name_kn": " ".join((data.get("name_kn") or "").split())[:60] or name, "aliases": aliases,
             "yield_t_per_acre": float(data["yield_t_per_acre"]), "sow_start": f"{m:02d}-{d:02d}",
             "sow_days": int(data["sow_days"]), "duration_days": int(data["duration_days"]),
             "harvest_weeks": int(data["harvest_weeks"]), "mandi_price": float(data["mandi_price"]),
             "fpo_price": float(data["fpo_price"])}
        custom = [*(self.settings.get("custom_crops") or []), c]
        self._write_settings({"custom_crops": custom})
        with self.Session() as s:
            if s.get(Season, (self.year, c["key"])) is None:
                s.add(Season(year=self.year, crop=c["key"], fpo_price=c["fpo_price"], is_current=True, stage="sowing"))
            s.commit()
        self.reload()
        return {"key": c["key"], "name": name}

    def update_crop(self, key: str, data: dict) -> dict:
        if key not in self.crops:
            raise NotFound("That crop is not in the list.")
        spec = self.crops[key]
        if data.get("aliases") is not None:
            aliases = self._clean_aliases(data["aliases"])
            clash = self._name_clash("", aliases, skip=key) if aliases else None
            if clash and clash["how"] == "exact":
                raise ValueError(f"'{clash['typed']}' is already a name of {clash['name']}.")
            if spec.custom:
                custom = [{**c, "aliases": aliases} if c["key"] == key else c for c in self.settings["custom_crops"]]
                extra = {**(self.settings.get("crop_aliases") or {})}
                extra.pop(key, None)
                self._write_settings({"custom_crops": custom, "crop_aliases": extra})
            else:
                base = set(cropreg.norm(a) for a in cropreg.BUILTIN[key].aliases)
                extra = {**(self.settings.get("crop_aliases") or {}),
                         key: [a for a in aliases if cropreg.norm(a) not in base]}
                self._write_settings({"crop_aliases": extra})
        if data.get("name_kn") and spec.custom:
            custom = [{**c, "name_kn": " ".join(data["name_kn"].split())[:60]} if c["key"] == key else c
                      for c in self.settings["custom_crops"]]
            self._write_settings({"custom_crops": custom})
        self.reload()
        return {"key": key}

    # requests: sowing reports for a crop that is not in the list yet
    def crop_requests(self) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(select(CropRequest).where(CropRequest.status == "pending")
                             .order_by(CropRequest.created_at)).all()
        groups: dict[str, dict] = {}
        mm = self.tables["members"].set_index("member_id")
        for r in rows:
            g = groups.setdefault(cropreg.norm(r.name), {"name": r.name, "ids": [], "members": []})
            g["ids"].append(r.id)
            if r.member_id in mm.index:
                g["members"].append(str(mm.loc[r.member_id, "name"]))
        out = []
        for g in groups.values():
            mine = cropreg.match(g["name"], self.crops, 1)
            best = None
            if mine and mine[0]["rank"] <= 3:
                spec = self.crops[mine[0]["key"]]
                best = {"key": spec.key, "name": spec.name, "name_kn": spec.name_kn, "note": mine[0]["leftover"]}
            standard = [x for x in cropreg.standard_match(g["name"], 1) if x["key"] not in self.crops]
            out.append({**g, "count": len(g["ids"]), "suggest": best, "standard": standard[0] if standard else None})
        return out

    def add_crop_request(self, data: dict) -> dict:
        name = " ".join((data.get("name") or "").split())[:60]
        if len(name) < 2:
            raise ValueError("Type the crop name.")
        planting = {k: v for k, v in data["planting"].items() if k != "crop"}
        member = planting.get("member_id")
        if member not in set(self.tables["members"]["member_id"]):
            raise NotFound("Member not found.")
        with self.Session() as s:
            r = CropRequest(name=name, member_id=member, status="pending",
                            payload=json.dumps(planting, default=lambda v: v.isoformat()))
            s.add(r)
            s.commit()
            rid = r.id
        return {"id": rid, "name": name}

    def resolve_crop_request(self, ids: list[int], crop: str, note: str | None = None) -> dict:
        """Save the waiting sowing reports under `crop`. Reports that fail a check stay waiting, with the reason."""
        if crop not in self.crops:
            raise ValueError("Unknown crop")
        saved, failed = [], []
        with self.Session() as s:
            rows = s.scalars(select(CropRequest).where(CropRequest.id.in_(ids), CropRequest.status == "pending")).all()
            todo = [(r.id, r.name, json.loads(r.payload)) for r in rows]
        for rid, typed, body in todo:
            if body.get("sowing_date"):
                body["sowing_date"] = date.fromisoformat(body["sowing_date"])
            left = note if note is not None else next((m["leftover"] for m in cropreg.match(typed, {crop: self.crops[crop]})), "")
            try:
                self.add_planting({**body, "crop": crop, "variety_note": left or body.get("variety_note")})
            except (ValueError, NotFound) as e:
                failed.append({"id": rid, "message": str(e)})
                continue
            with self.Session() as s:
                r = s.get(CropRequest, rid)
                r.status, r.crop = "saved", crop
                s.commit()
            saved.append(rid)
        return {"saved": len(saved), "failed": failed}

    def reject_crop_request(self, ids: list[int]) -> dict:
        with self.Session() as s:
            rows = s.scalars(select(CropRequest).where(CropRequest.id.in_(ids), CropRequest.status == "pending")).all()
            for r in rows:
                r.status = "rejected"
            s.commit()
        return {"rejected": len(rows)}

    # ------------------------------------------------------------------ forecast
    def forecast(self, crop: str, stage: str | None, spec: ContractSpec) -> dict:
        sim = self.sim(crop, stage)
        x = contract_volume(sim, spec)
        produced = sim.produced.sum(axis=1)
        fan = []
        for s in self.available_stages(crop):
            xs = contract_volume(self.sim(crop, s), spec)
            fan.append({"stage": s, "label": STAGE_LABELS[s], **{f"q{int(q*100)}": float(np.quantile(xs, q))
                                                                for q in (0.05, 0.1, 0.3, 0.5, 0.7, 0.9, 0.95)}})
        exp_price = sim.fpo_price * float(np.exp(sim.price_mu + sim.price_sd ** 2 / 2))
        dp = sim.delivery_prob()
        return {
            "crop": crop, "stage": sim.stage, "stage_label": STAGE_LABELS[sim.stage],
            "grade_rule": spec.grade_rule, "window": [_iso(spec.window_start), _iso(spec.window_end)],
            "levels": promise_levels(x), "distribution": distribution_summary(x),
            "fan": fan, "weekly": weekly_bands(sim, spec.grade_rule),
            "produced": {"q10": float(np.quantile(produced, 0.1)), "q50": float(np.median(produced)),
                         "q90": float(np.quantile(produced, 0.9))},
            "grade_a_share": float(sim.plots["grade_a"].mean()),
            "grade_share": float((sim.produced * (sim.share_a if spec.grade_rule == "A" else sim.share_ab)).sum()
                                 / max(sim.produced.sum(), 1e-9)),
            "delivery": {"avg_prob": float(dp.mean()), "historical": self._hist_delivery(crop)},
            "price": {"fpo": sim.fpo_price, "observed": sim.observed_price, "expected_harvest": exp_price,
                      "range": [sim.fpo_price * float(np.exp(sim.price_mu - 1.2816 * sim.price_sd)),
                                sim.fpo_price * float(np.exp(sim.price_mu + 1.2816 * sim.price_sd))]},
            "low_confidence": sim.low_confidence, "few_seasons": self.models[sim.stage].few_seasons,
            "widen": sim.widen, "notes": sim.notes,
            "plots": int(len(sim.plots)), "area_acres": float(sim.plots["area_acres"].sum()),
            "dependence": self.models[sim.stage].dep.__dict__,
            "sims": int(sim.produced.shape[0]),
        }

    def _hist_delivery(self, crop: str) -> float | None:
        h = self.tables["harvests"].merge(self.tables["plantings"], on="planting_id")
        h = h[h["crop"] == crop]
        return float(h["delivered"].mean()) if len(h) else None

    def _mandi_draws(self, sim: SimResult) -> np.ndarray:
        """Simulated mandi price at delivery (Rs/kg), one per simulated season."""
        return sim.fpo_price * np.exp(sim.price_mu + sim.price_sd * sim.z_price)

    def advisor(self, crop: str, stage: str | None, spec: ContractSpec, terms: ContractTerms,
                requested: float | None) -> dict:
        sim = self.sim(crop, stage)
        x = contract_volume(sim, spec)
        mandi = self._mandi_draws(sim)
        return {
            "crop": crop, "stage": sim.stage, "levels": promise_levels(x),
            "options": board_options(x, terms.price_per_kg, terms.penalty_per_tonne, terms.distress_price_per_kg,
                                     requested, mandi_price=mandi, handling_markup=BUYER_HANDLING_MARKUP),
            "distribution": distribution_summary(x, points=401),
            "terms": terms.__dict__, "low_confidence": sim.low_confidence, "notes": sim.notes,
            "buyer_cost_assumption": {"handling_markup": BUYER_HANDLING_MARKUP,
                                      "expected_mandi_price": float(np.mean(mandi)),
                                      "mandi_price_range": [float(np.quantile(mandi, 0.1)),
                                                            float(np.quantile(mandi, 0.9))]},
        }

    def whatif(self, crop: str, stage: str | None, spec: ContractSpec, mandi_price: float | None) -> dict:
        sim = self.sim(crop, stage)
        return {"crop": crop, "stage": sim.stage, "fpo_price": sim.fpo_price, "mandi_price": mandi_price,
                "observed_price": sim.observed_price, "rows": topup_table(sim, spec, mandi_price)}

    def visit_list(self, crop: str, stage: str | None = None, n: int = 12) -> list[dict]:
        sim = self.sim(crop, stage)
        sd = sim.produced.std(axis=0)
        plots = sim.plots.assign(spread_t=sd).sort_values("spread_t", ascending=False).head(n)
        cl = self.tables["clusters"].set_index("cluster_id")["name"]
        visited = self.tables["field_visits"]
        visited = set(visited[(visited["year"] == self.year) & (visited["crop"] == crop)]["member_id"])
        out = []
        for _, r in plots.iterrows():
            reason = []
            if not r["has_history"]:
                reason.append("new_member")
            if not r["complete"]:
                reason.append("incomplete_sowing")
            if r.get("shc_missing", 0) >= 1:
                reason.append("no_soil_card")
            if r["area_acres"] >= 2:
                reason.append("large_plot")
            if not reason:
                reason.append("wide_range")
            out.append({"planting_id": int(r["planting_id"]), "member_id": int(r["member_id"]), "name": _s(r["name"]),
                        "village": cl[r["cluster_id"]], "cluster_id": int(r["cluster_id"]),
                        "area_acres": float(r["area_acres"]), "yield_q10": float(r["yield_q10"]),
                        "yield_q50": float(r["yield_q50"]), "yield_q90": float(r["yield_q90"]),
                        "spread_t": float(r["spread_t"]), "reasons": reason,
                        "visited": int(r["member_id"]) in visited})
        return out

    def prices(self, crop: str) -> dict:
        if crop not in self.crops:
            raise ValueError(f"Unknown crop '{crop}'")
        s = self.tables["seasons"].set_index(["year", "crop"])["fpo_price"]
        real = self.real_prices[self.real_prices["crop"] == crop] if len(self.real_prices) else self.real_prices
        if len(real):
            p = real[real["date"] >= real["date"].max() - pd.Timedelta(days=730)]
            source = {"status": "real", "label": f"Agmarknet, {', '.join(sorted(set(p['market'])))}"}
        else:
            p = self.tables["mandi_prices"]
            p = p[(p["crop"] == crop) & (p["date"] >= pd.Timestamp(self.year - 2, 6, 1))]
            source = {"status": "simulated", "label": "Simulated mandi price"}
        out = []
        for _, r in p.sort_values("date").iterrows():
            yr = season_year_of(r["date"].date())
            out.append({"date": r["date"].date().isoformat(), "price": float(r["price"]),
                        "fpo": _f(s.get((yr, crop), np.nan))})
        return {"crop": crop, "source": source, "points": out}

    # ------------------------------------------------------------------ home ("This season")
    def home(self, crop: str, grade_rule: str = "A") -> dict:
        sim = self.sim(crop)
        spec = ContractSpec(grade_rule)
        x = contract_volume(sim, spec)
        lv = promise_levels(x)
        firm = [c for c in self.contracts(crop) if c["kind"] == "firm"]
        signed = [c for c in firm if c["status"] == "signed"]
        led = ledger(sim, signed)
        if crop in self._dirty_snapshots:
            self._store_snapshot(crop, self.today, sim)
        cur_stage = self.current_stage(crop)
        timeline = []
        for s in STAGES:
            state = "done" if STAGES.index(s) < STAGES.index(cur_stage) else ("now" if s == cur_stage else "next")
            timeline.append({"stage": s, "label": STAGE_LABELS[s], "date": stage_date(self.year, crop, s).isoformat(),
                             "state": state})
        return {
            "crop": crop, "grade_rule": grade_rule, "stage": sim.stage, "levels": lv,
            "unsold": {"signed_t": float(sum(c["volume_t"] for c in signed)),
                       "proposed_t": float(sum(c["volume_t"] for c in firm if c["status"] != "signed")),
                       "n_signed": len(signed), "still_safe_t": float(led["headroom"][grade_rule]["safe"]),
                       "p_signed_met": float(led["p_all_met"])},
            "change": self.since_last_week(crop, grade_rule, lv["safe"], sim),
            "timeline": timeline, "low_confidence": sim.low_confidence,
            # For the "a buyer is asking for" slider: the spread of outcomes (101 quantiles) and the tonnes signed
            # contracts already take in safe terms, so chance(ask) = P(volume >= ask + committed_t).
            "quantiles": np.round(np.quantile(x, np.linspace(0, 1, 101)), 2).tolist(),
            "committed_t": float(max(0.0, lv["safe"] - led["headroom"][grade_rule]["safe"])),
            "few_seasons": self.models[sim.stage].few_seasons, "seasons_of_history": self.seasons_of_history(),
            "plots": int(len(sim.plots)), "area_acres": float(sim.plots["area_acres"].sum()),
            # For the price tile: the latest mandi price if one is observed, else the expected harvest price.
            "price": {"fpo": float(sim.fpo_price),
                      "mandi": float(sim.observed_price if sim.observed_price is not None
                                     else sim.fpo_price * np.exp(sim.price_mu)),
                      "observed": sim.observed_price is not None,
                      "delivery": float(sim.delivery_prob().mean())},
        }

    # ------------------------------------------------------------------ snapshots ("since last week")
    def _snapshot_inputs(self, crop: str, sim: SimResult, asof: date) -> dict:
        fv = self.tables["field_visits"]
        return {
            "stage": sim.stage, "observed_price": sim.observed_price, "fpo_price": sim.fpo_price,
            "plots": int(len(sim.plots)), "area": float(sim.plots["area_acres"].sum()),
            "visits": int(((fv["year"] == self.year) & (fv["crop"] == crop)).sum()),
            "safe_ab": float(promise_levels(contract_volume(sim, ContractSpec("AB")))["safe"]),
            "avg_delivery": float(sim.delivery_prob().mean()),
        }

    def _store_snapshot(self, crop: str, asof: date, sim: SimResult) -> None:
        lv = promise_levels(contract_volume(sim, ContractSpec("A")))
        inputs = self._snapshot_inputs(crop, sim, asof)
        with self.Session() as s:
            row = s.scalars(select(ForecastSnapshot).where(ForecastSnapshot.crop == crop,
                                                           ForecastSnapshot.asof == asof)).first()
            if row is None:
                row = ForecastSnapshot(crop=crop, asof=asof)
                s.add(row)
            row.safe, row.balanced, row.risky = lv["safe"], lv["balanced"], lv["risky"]
            row.inputs = json.dumps(inputs)
            s.commit()
        self._dirty_snapshots.discard(crop)

    def record_snapshots(self, asof: date) -> None:
        """Store each crop's forecast as it stood on `asof` (used by the seed for 'since last week')."""
        for crop in self.crops:
            stage = (self.settings.get("stage_override") or {}).get(crop) or stage_for_date(self.year, crop, asof)
            f = self.frame(stage)
            target = f[(f["year"] == self.year) & (f["crop"] == crop)]
            if target.empty:
                continue
            sim = self.models[stage].simulate(self.tables, target, crop, self.year, N_SIMS,
                                              seed=STAGES.index(stage) + 101, price_asof=asof)
            sim.widen = float(self.widen.get(stage, 1.0))
            self._store_snapshot(crop, asof, sim)

    def _price_mu(self, sim: SimResult, observed: float) -> float:
        if sim.low_confidence:
            return float(np.log(observed / sim.fpo_price))
        return self.models[sim.stage].price_model.predict(observed, sim.fpo_price)[0]

    def since_last_week(self, crop: str, grade_rule: str, safe_now: float, sim: SimResult) -> dict | None:
        with self.Session() as s:
            q = select(ForecastSnapshot).where(ForecastSnapshot.crop == crop,
                                               ForecastSnapshot.asof <= self.today - timedelta(days=5))
            prev = s.scalars(q.order_by(ForecastSnapshot.asof.desc())).first()
            if prev is None:
                q = select(ForecastSnapshot).where(ForecastSnapshot.crop == crop, ForecastSnapshot.asof < self.today)
                prev = s.scalars(q.order_by(ForecastSnapshot.asof.desc())).first()
        if prev is None:
            return None
        pi = json.loads(prev.inputs)
        prev_safe = prev.safe if grade_rule == "A" else pi.get("safe_ab", prev.safe)
        delta = safe_now - prev_safe
        out = {"delta": float(delta), "since": prev.asof.isoformat(), "previous": float(prev_safe), "reason": None}
        if abs(delta) < 0.5:
            return out
        ci = self._snapshot_inputs(crop, sim, self.today)
        effects = []
        po, co = pi.get("observed_price"), ci.get("observed_price")
        price_effect = 0.0
        if po and co and abs(po - co) > 1e-6:
            w = sim.weekly(price_mu=self._price_mu(sim, po), price_sd=sim.price_sd)
            safe_old_price = promise_levels(contract_volume(sim, ContractSpec(grade_rule), weekly=w))["safe"]
            price_effect = safe_now - safe_old_price
            effects.append(("price", price_effect, {"pct": co / po - 1}))
        other = delta - price_effect
        if ci["stage"] != pi.get("stage"):
            effects.append(("stage", other, {"stage": ci["stage"]}))
        elif ci["plots"] != pi.get("plots"):
            effects.append(("sowing", other, {"n": ci["plots"] - pi.get("plots", 0)}))
        elif ci["visits"] != pi.get("visits"):
            effects.append(("visits", other, {"n": ci["visits"] - pi.get("visits", 0)}))
        elif abs(ci["area"] - pi.get("area", ci["area"])) > 1e-6:
            effects.append(("area", other, {"acres": ci["area"] - pi.get("area", 0)}))
        else:
            effects.append(("records", other, {}))
        kind, eff, params = max(effects, key=lambda e: abs(e[1]))
        out["reason"] = {"kind": kind, "effect_t": float(eff), **params}
        return out

    # ------------------------------------------------------------------ alerts
    def alerts(self) -> list[dict]:
        out = []
        for crop, spec in self.crops.items():
            try:
                sim = self.sim(crop)
            except NoData:
                continue
            name = spec.name
            if sim.observed_price:
                gap = sim.observed_price / sim.fpo_price - 1
                p_now = float(sim.delivery_prob(price=sim.observed_price).mean())
                p_par = float(sim.delivery_prob(price=sim.fpo_price).mean())
                if gap > 0.12:
                    out.append({"crop": crop, "severity": "high" if gap > 0.25 else "medium", "kind": "side_selling",
                                "params": {"gap": gap, "mandi": sim.observed_price, "fpo": sim.fpo_price,
                                           "p_now": p_now, "p_par": p_par},
                                "title": f"{name}: mandi price {gap:+.0%} above the FPO price",
                                "body": f"If this holds, about {p_now:.0%} of members would deliver "
                                        f"(about {p_par:.0%} if prices were equal).",
                                "action": "price"})
            if sim.low_confidence:
                out.append({"crop": crop, "severity": "medium", "kind": "low_confidence", "params": {},
                            "title": f"{name}: first season for this crop",
                            "body": "Ranges are wide; keep the firm promise small.", "action": "visits"})
            inc = int((~sim.plots["complete"]).sum())
            if inc:
                out.append({"crop": crop, "severity": "low", "kind": "data_quality", "params": {"n": inc},
                            "title": f"{name}: {inc} sowing record(s) missing a sowing date",
                            "body": "Missing dates make ranges wider.", "action": "visits"})
            new = int((~sim.plots["has_history"]).sum())
            if new and not sim.low_confidence:
                out.append({"crop": crop, "severity": "low", "kind": "new_members", "params": {"n": new},
                            "title": f"{name}: {new} plot(s) from members with no past record",
                            "body": "They carry wider ranges until visited.", "action": "visits"})
            led = self.ledger(crop)
            if led["contracts"] and led["p_all_met"] < 0.85:
                out.append({"crop": crop, "severity": "high", "kind": "overcommitted",
                            "params": {"p_all_met": led["p_all_met"], "committed_t": led["total_committed_t"]},
                            "title": f"{name}: contracts at risk",
                            "body": f"About {led['p_all_met']:.0%} chance of meeting every {name.lower()} contract "
                                    f"({led['total_committed_t']:.0f} t committed).", "action": "contracts"})
            f = self.frame(sim.stage)
            if "rain_anom_mid" in f:
                rain = f[(f["year"] == self.year) & (f["crop"] == crop)]["rain_anom_mid"].mean()
                if pd.notna(rain) and rain > 0.8:
                    out.append({"crop": crop, "severity": "medium", "kind": "delay", "params": {"rain": float(rain)},
                                "title": f"{name}: heavy rain, harvest may come late",
                                "body": "Deliveries are expected later than usual; check contract dates.",
                                "action": "contracts"})
        order = {"high": 0, "medium": 1, "low": 2}
        return sorted(out, key=lambda a: order[a["severity"]])

    # ------------------------------------------------------------------ track record
    def honesty(self) -> dict:
        bt = self.backtest
        return {
            "summary": self.backtest_meta["summary"], "final_widen": self.backtest_meta["final_widen"],
            "member_calibration": self.backtest_meta["member_calibration"],
            "delivery_calibration": self.backtest_meta["delivery_calibration"],
            "rows": bt.drop(columns=["id"]).to_dict("records"),
            "seasons_of_history": self.seasons_of_history(), "few_seasons": self.seasons_of_history() < FEW_SEASONS,
        }

    def track_record(self, stage: str = "mid") -> dict:
        """Plain-language summary of how often the Safe promise was kept, with an honest-luck check."""
        if stage not in STAGES:
            raise ValueError("Unknown stage")
        bt = self.backtest[self.backtest["stage"] == stage].sort_values(["year", "crop"])
        rows = [{"year": int(r.year), "crop": r.crop, "promised": float(r.q10), "likely": float(r.q50),
                 "actual": float(r.actual), "met": bool(r.actual >= r.q10)} for r in bt.itertuples()]
        n, kept = len(rows), sum(r["met"] for r in rows)
        verdict = None
        if n:
            p_low = float(binom.cdf(kept, n, 0.9))  # this few kept, or fewer, by luck
            p_high = float(binom.sf(kept - 1, n, 0.9))  # this many kept, or more
            verdict = "below" if p_low < 0.05 else ("above" if (p_high < 0.05 and kept == n) else "within")
        return {"stage": stage, "stage_label": STAGE_LABELS[stage], "n": n, "kept": kept,
                "expected": round(0.9 * n, 1) if n else None, "verdict": verdict, "rows": rows,
                "total_promised": float(sum(r["promised"] for r in rows)),
                "total_delivered": float(sum(r["actual"] for r in rows)),
                "seasons_of_history": self.seasons_of_history()}

    def _season_tags(self, crop: str, year: int) -> list[dict]:
        tags = []
        f = self.frame("mid")
        season = f[(f["year"] == year) & (f["crop"] == crop)]
        if season.empty:
            return tags
        from .features import harvest_price
        hp = harvest_price(self.tables["mandi_prices"], pd.to_datetime(season["harvest_date"]).dropna(), year, crop)
        fpo = self.fpo_price(crop, year)
        if hp is not None:
            gap = hp / fpo - 1
            if gap > 0.15:
                tags.append({"kind": "price_high", "pct": gap})
            elif gap < -0.15:
                tags.append({"kind": "price_low", "pct": gap})
        share = float(season["delivered_f"].mean())
        if share < 0.5:
            tags.append({"kind": "low_delivery", "share": share})
        all_c = f[(f["crop"] == crop) & f["harvested_t"].notna()]
        this = season[season["harvested_t"].notna()]
        if len(this) and len(all_c):
            rel = float(this["ypa_ratio"].median() / all_c["ypa_ratio"].median())
            if rel > 1.12:
                tags.append({"kind": "good_harvest", "pct": rel - 1})
            elif rel < 0.88:
                tags.append({"kind": "poor_harvest", "pct": rel - 1})
        return tags

    def replay_years(self, crop: str) -> list[dict]:
        if crop not in self.crops:
            raise ValueError(f"Unknown crop '{crop}'")
        years = sorted(self.backtest[self.backtest["crop"] == crop]["year"].unique().tolist())
        return [{"year": int(y), "tags": self._season_tags(crop, int(y))} for y in years]

    def replay(self, crop: str, year: int) -> dict:
        bt = self.backtest[(self.backtest["crop"] == crop) & (self.backtest["year"] == year)]
        if bt.empty:
            raise NoData("No past-season check for that crop and year")
        stages = []
        for s in STAGES:
            r = bt[bt["stage"] == s].iloc[0]
            stages.append({"stage": s, "label": STAGE_LABELS[s], "sources": STAGE_INFO[s],
                           "date": stage_date(year, crop, s).isoformat(),
                           **{k: float(r[k]) for k in ("q10", "q30", "q50", "q70", "q90", "q10_raw", "q10_indep",
                                                       "widen")}})
        actual = float(bt["actual"].iloc[0])
        f = self.frame("mid")
        season = f[(f["year"] == year) & (f["crop"] == crop)]
        return {"crop": crop, "year": year, "actual": actual, "stages": stages,
                "weighed_t": float(bt["produced_actual"].iloc[0]),
                "delivered_share": float(season["delivered_f"].mean()),
                "fpo_price": self.fpo_price(crop, year),
                "members": int(season["member_id"].nunique()), "tags": self._season_tags(crop, year)}

    def buyer_report(self, stage: str = "mid") -> dict:
        """Buyer report: FPO-level aggregates only. No member names, phones, villages or plots."""
        tr = self.track_record(stage)
        return {"fpo": self.settings["fpo_name"], "demo": self.demo, "generated": self.today.isoformat(),
                "stage": tr["stage"], "stage_label": tr["stage_label"], "n": tr["n"], "kept": tr["kept"],
                "expected": tr["expected"], "verdict": tr["verdict"],
                "rows": [{k: r[k] for k in ("year", "crop", "promised", "actual", "met")} for r in tr["rows"]],
                "total_promised": tr["total_promised"], "total_delivered": tr["total_delivered"],
                "crops": sorted({r["crop"] for r in tr["rows"]})}

    # ------------------------------------------------------------------ contracts
    def contracts(self, crop: str | None = None) -> list[dict]:
        with self.Session() as s:
            q = select(Contract)
            if crop:
                q = q.where(Contract.crop == crop)
            rows = s.scalars(q.order_by(Contract.id)).all()
            out = [{"id": c.id, "buyer": c.buyer, "crop": c.crop, "grade_rule": c.grade_rule,
                    "window_start": c.window_start, "window_end": c.window_end, "volume_t": c.volume_t,
                    "kind": c.kind, "price_per_kg": c.price_per_kg, "penalty_per_tonne": c.penalty_per_tonne,
                    "distress_price_per_kg": c.distress_price_per_kg, "status": c.status,
                    "request_id": c.request_id, "signed_at": _iso(c.signed_at)} for c in rows]
        return out

    def contract_progress(self, contracts: list[dict]) -> dict[int, float]:
        """Tonnes delivered so far against each firm contract this season (strict-grade contracts first)."""
        d = self.tables["deliveries"]
        d = d[d["year"] == self.year]
        out = {}
        if d.empty:
            return {c["id"]: 0.0 for c in contracts}
        avail = {}
        for _, r in d.iterrows():
            key = (r["crop"], r["date"].date())
            a = avail.setdefault(key, {"A": 0.0, "B": 0.0})
            a["A"] += r["kg_a"] / 1000
            a["B"] += r["kg_b"] / 1000
        for c in sorted(contracts, key=lambda c: (c["grade_rule"] != "A", c["id"])):
            need, got = c["volume_t"], 0.0
            for (crop, day), a in sorted(avail.items(), key=lambda kv: kv[0][1]):
                if crop != c["crop"]:
                    continue
                if c["window_start"] and day < c["window_start"]:
                    continue
                if c["window_end"] and day > c["window_end"]:
                    continue
                for g in ("A",) if c["grade_rule"] == "A" else ("A", "B"):
                    take = min(a[g], need - got)
                    a[g] -= take
                    got += take
            out[c["id"]] = got
        return out

    def contract_list(self, crop: str | None = None) -> dict:
        rows = self.contracts(crop)
        prog = self.contract_progress([c for c in rows if c["kind"] == "firm"])
        p_met, crops = {}, {}
        for cr in sorted({c["crop"] for c in rows}):
            try:
                led = self.ledger(cr)
                p_met.update({c["id"]: c["p_met"] for c in led["contracts"]})
                signed = [c for c in rows if c["crop"] == cr and c["kind"] == "firm" and c["status"] == "signed"]
                crops[cr] = {"p_signed_met": ledger(self.sim(cr), signed)["p_all_met"] if signed else 1.0,
                             "p_all_met": led["p_all_met"]}
            except NoData:
                pass
        for c in rows:
            c["window_start"], c["window_end"] = _iso(c["window_start"]), _iso(c["window_end"])
            c["delivered_t"] = prog.get(c["id"])
            c["p_met"] = p_met.get(c["id"])
        return {"contracts": rows, "crops": crops}

    def _validate_contract(self, data: dict) -> None:
        if data["crop"] not in self.crops:
            raise ValueError("Unknown crop")
        ws, we = data.get("window_start"), data.get("window_end")
        if ws and we and we < ws:
            raise ValueError("The delivery end date is before the start date.")

    def add_contract(self, data: dict) -> dict:
        self._validate_contract(data)
        data = {**data, "status": "proposed"}  # only the board signs, through sign_contract
        with self.Session() as s:
            if data.get("request_id"):
                dup = s.scalars(select(Contract).where(Contract.request_id == data["request_id"],
                                                       Contract.kind == data.get("kind", "firm"))).first()
                if dup:
                    return {"id": dup.id, "duplicate": True}
            c = Contract(**data)
            s.add(c)
            s.commit()
            return {"id": c.id, "duplicate": False}

    def record_request(self, data: dict) -> dict:
        """Record a buyer request as proposed: a firm part and, for a split contract, an optional part."""
        optional_t = data.pop("optional_t", None) or 0
        rid = data.get("request_id") or uuid.uuid4().hex
        data["request_id"] = rid
        self._validate_contract(data)
        with self.Session() as s:
            existing = s.scalars(select(Contract).where(Contract.request_id == rid)).all()
            if existing:
                return {"ids": [c.id for c in existing], "duplicate": True}
            firm = Contract(**{**data, "kind": "firm", "status": "proposed"})
            s.add(firm)
            ids = []
            s.flush()
            ids.append(firm.id)
            if optional_t > 0:
                opt = Contract(**{**data, "volume_t": float(optional_t), "kind": "optional", "status": "proposed",
                                  "penalty_per_tonne": 0.0})
                s.add(opt)
                s.flush()
                ids.append(opt.id)
            s.commit()
        return {"ids": ids, "duplicate": False}

    def sign_contract(self, cid: int) -> dict:
        with self.Session() as s:
            c = s.get(Contract, cid)
            if c is None:
                raise NotFound("That contract no longer exists.")
            if c.status != "signed":
                c.status, c.signed_at = "signed", datetime.now()
                s.commit()
            return {"id": c.id, "status": c.status}

    def delete_contract(self, cid: int) -> None:
        with self.Session() as s:
            c = s.get(Contract, cid)
            if c is None:
                raise NotFound("That contract no longer exists.")
            s.delete(c)
            s.commit()

    def ledger(self, crop: str) -> dict:
        firm = [c for c in self.contracts(crop) if c["kind"] == "firm"]
        sim = self.sim(crop)
        res = ledger(sim, firm)
        res["crop"] = crop
        res["stage"] = sim.stage
        return res

    def ledger_preview(self, data: dict) -> dict:
        """The ledger with one more contract added, without saving it."""
        self._validate_contract(data)
        crop = data["crop"]
        firm = [c for c in self.contracts(crop) if c["kind"] == "firm"]
        sim = self.sim(crop)
        before = ledger(sim, firm)
        new = {"id": None, "buyer": data.get("buyer") or "New request", "crop": crop,
               "grade_rule": data["grade_rule"], "window_start": data.get("window_start"),
               "window_end": data.get("window_end"), "volume_t": float(data["volume_t"]),
               "penalty_per_tonne": float(data.get("penalty_per_tonne", 0)), "status": "new"}
        after = ledger(sim, firm + [new])
        return {"crop": crop, "p_all_met_before": before["p_all_met"], "p_all_met_after": after["p_all_met"],
                "n_before": len(firm), "new_p_met": after["contracts"][-1]["p_met"],
                "contracts_after": after["contracts"], "headroom_after": after["headroom"]}

    # ------------------------------------------------------------------ members
    def villages(self) -> list[dict]:
        return self.tables["clusters"].to_dict("records")

    def _village_id(self, name_or_id) -> int:
        cl = self.tables["clusters"]
        if isinstance(name_or_id, int) or (isinstance(name_or_id, str) and name_or_id.isdigit()):
            vid = int(name_or_id)
            if vid in set(cl["cluster_id"]):
                return vid
        m = cl[cl["name"].str.lower() == str(name_or_id).strip().lower()]
        if m.empty:
            raise ValueError(f"Village '{name_or_id}' not found.")
        return int(m["cluster_id"].iloc[0])

    def members(self, q: str | None = None, limit: int = 40, offset: int = 0, village: int | None = None,
                crop: str | None = None, sort: str = "name") -> dict:
        m = self.tables["members"].merge(self.tables["clusters"][["cluster_id", "name"]].rename(
            columns={"name": "village"}), on="cluster_id")
        m = m[m["joined_year"] <= self.year]
        p = self.tables["plantings"]
        cur = p[p["year"] == self.year]
        if village is not None:
            m = m[m["cluster_id"] == village]
        if crop == "none":
            m = m[~m["member_id"].isin(cur["member_id"])]
        elif crop:
            m = m[m["member_id"].isin(cur.loc[cur["crop"] == crop, "member_id"])]
        if q:
            ql = q.strip().lower()
            digits = re.sub(r"\D", "", ql)
            mask = m["name"].str.lower().str.contains(ql, regex=False) | m["village"].str.lower().str.contains(ql, regex=False)
            if ql.isdigit():
                mask |= m["member_id"].astype(str) == ql
            if len(digits) >= 3:
                mask |= m["phone"].fillna("").str.replace(r"\D", "", regex=True).str.contains(digits, regex=False)
            m = m[mask]
        total = len(m)
        if sort == "area":
            area = cur.groupby("member_id")["area_acres"].sum()
            m = m.assign(_area=m["member_id"].map(area).fillna(0.0)).sort_values(["_area", "name"], ascending=[False, True])
        elif sort == "village":
            m = m.sort_values(["village", "name"])
        elif sort == "joined":
            m = m.sort_values(["joined_year", "name"], ascending=[False, True])
        else:
            m = m.sort_values("name")
        out = []
        page = m.iloc[offset: offset + limit]
        mine = p[p["member_id"].isin(page["member_id"])].sort_values("year", ascending=False)
        past = mine.groupby("member_id", sort=False)["crop"].apply(lambda x: list(dict.fromkeys(x)))
        for _, r in page.iterrows():
            plots = cur[cur["member_id"] == r["member_id"]]
            phone = re.sub(r"\D", "", str(r["phone"] or ""))
            out.append({"member_id": int(r["member_id"]), "name": r["name"], "village": r["village"],
                        "cluster_id": int(r["cluster_id"]), "phone_last4": phone[-4:] if phone else None,
                        "joined_year": int(r["joined_year"]), "irrigation": _s(r["irrigation"]),
                        "has_soil_card": bool(pd.notna(r.get("shc_n"))),
                        "past_crops": [c for c in past.get(r["member_id"], []) if c in self.crops][:4],
                        "plots": [{"planting_id": int(x["planting_id"]), "crop": x["crop"],
                                   "area_acres": _f(x["area_acres"]), "location_source": _s(x.get("location_source"))}
                                  for _, x in plots.iterrows()]})
        return {"total": total, "members": out}

    def member(self, member_id: int) -> dict:
        m = self.tables["members"]
        r = m[m["member_id"] == member_id]
        if r.empty:
            raise NotFound("Member not found.")
        r = r.iloc[0]
        return {"member_id": int(r["member_id"]), "name": r["name"], "cluster_id": int(r["cluster_id"]),
                "phone": _s(r["phone"]), "joined_year": int(r["joined_year"]), "irrigation": _s(r["irrigation"]),
                **{k: _f(r.get(k)) for k in ("shc_n", "shc_p", "shc_k", "shc_ph", "shc_oc")}}

    def _clean_phone(self, phone: str | None) -> str | None:
        if not phone:
            return None
        digits = re.sub(r"\D", "", phone)
        if digits.startswith("91") and len(digits) == 12:
            digits = digits[2:]
        if len(digits) != 10:
            raise ValueError("Phone number should have 10 digits.")
        return f"+91 {digits}"

    def add_member(self, data: dict) -> dict:
        data = dict(data)
        data["cluster_id"] = self._village_id(data.pop("village", data.get("cluster_id")))
        data["phone"] = self._clean_phone(data.get("phone"))
        if data.get("joined_year") is None:
            data["joined_year"] = self.year
        with self.Session() as s:
            dup = s.scalars(select(Member).where(func.lower(Member.name) == data["name"].strip().lower(),
                                                 Member.cluster_id == data["cluster_id"])).first()
            if dup:
                raise ValueError(f"{dup.name} in this village is already a member (ID {dup.member_id}).")
            nid = (s.scalar(select(func.max(Member.member_id))) or 0) + 1
            s.add(Member(member_id=nid, **{k: v for k, v in data.items() if k in Member.__table__.columns.keys()}))
            s.commit()
        self.reload()
        return {"member_id": nid}

    def update_member(self, member_id: int, data: dict) -> dict:
        with self.Session() as s:
            m = s.get(Member, member_id)
            if m is None:
                raise NotFound("Member not found.")
            if "village" in data:
                data["cluster_id"] = self._village_id(data.pop("village"))
            if "phone" in data:
                data["phone"] = self._clean_phone(data["phone"])
            for k, v in data.items():
                if k in Member.__table__.columns.keys() and k != "member_id":
                    setattr(m, k, v)
            s.commit()
        self.reload()
        return {"member_id": member_id}

    # ------------------------------------------------------------------ sowing reports
    def _location(self, member_id: int, lat, lon, source) -> tuple[float, float, str, float | None]:
        mm = self.tables["members"].set_index("member_id")
        cl = self.tables["clusters"].set_index("cluster_id")
        if member_id not in mm.index:
            raise NotFound("Member not found.")
        v = cl.loc[mm.loc[member_id, "cluster_id"]]
        if lat is None or lon is None:
            return float(v["lat"]), float(v["lon"]), "village_centroid", 0.0
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("Those coordinates are not valid.")
        return float(lat), float(lon), source or "gps_form", km_between(lat, lon, v["lat"], v["lon"])

    def add_planting(self, data: dict) -> dict:
        member_id, crop = data["member_id"], data["crop"]
        if crop not in self.crops:
            raise ValueError("Unknown crop")
        area = float(data["area_acres"])
        if not 0.05 <= area <= 50:
            raise ValueError("Area should be between 2 guntas (0.05 acre) and 50 acres.")
        sd = data.get("sowing_date")
        if sd and not (season_start(self.year, crop) - timedelta(days=60) <= sd <= self.today):
            raise ValueError(f"Sowing date should be in the {self.year} season and not after today.")
        if data.get("irrigation") and data["irrigation"] not in IRRIGATION_TYPES:
            raise ValueError("Irrigation should be drip, borewell or rainfed.")
        lat, lon, source, km = self._location(member_id, data.get("lat"), data.get("lon"), data.get("location_source"))
        warnings = []
        if km is not None and km > MAX_KM_FROM_VILLAGE:
            warnings.append({"kind": "far_from_village", "km": round(km, 1)})
        note = " ".join((data.get("variety_note") or "").split())[:40] or None
        fields = {"area_acres": area, "sowing_date": sd, "variety": data.get("variety") or "hybrid", "variety_note": note,
                  "irrigation": data.get("irrigation"), "lat": lat, "lon": lon, "location_source": source}
        with self.Session() as s:
            pl = s.scalars(select(Planting).where(Planting.member_id == member_id, Planting.year == self.year,
                                                  Planting.crop == crop)).first()
            created = pl is None
            previous = None
            if created:
                nid = (s.scalar(select(func.max(Planting.planting_id))) or 0) + 1
                pl = Planting(planting_id=nid, member_id=member_id, year=self.year, crop=crop, **fields)
                s.add(pl)
            else:
                previous = {k: (_iso(getattr(pl, k)) if k == "sowing_date" else getattr(pl, k)) for k in fields}
                for k, v in fields.items():
                    setattr(pl, k, v)
            shc = {k: data.get(k) for k in ("shc_n", "shc_p", "shc_k", "shc_ph", "shc_oc") if data.get(k) is not None}
            if shc:
                m = s.get(Member, member_id)
                for k, v in shc.items():
                    setattr(m, k, v)
            s.commit()
            pid = pl.planting_id
        self.reload()
        return {"planting_id": pid, "created": created, "previous": previous, "warnings": warnings,
                "location_source": source}

    def update_planting(self, pid: int, data: dict) -> dict:
        with self.Session() as s:
            pl = s.get(Planting, pid)
            if pl is None:
                raise NotFound("That sowing record no longer exists.")
            for k, v in data.items():
                if k == "sowing_date" and isinstance(v, str):
                    v = date.fromisoformat(v)
                if k in ("area_acres", "sowing_date", "variety", "variety_note", "irrigation", "lat", "lon",
                         "location_source"):
                    setattr(pl, k, v)
            s.commit()
        self.reload()
        return {"planting_id": pid}

    def delete_planting(self, pid: int) -> None:
        with self.Session() as s:
            pl = s.get(Planting, pid)
            if pl is None:
                raise NotFound("That sowing record no longer exists.")
            if pl.year != self.year:
                raise ValueError("Only this season's sowing records can be removed.")
            if s.scalars(select(Delivery).where(Delivery.planting_id == pid)).first():
                raise ValueError("This plot already has deliveries recorded.")
            s.delete(pl)
            s.commit()
        self.reload()

    # ------------------------------------------------------------------ field visits
    def add_visit(self, data: dict) -> dict:
        with self.Session() as s:
            pl = s.get(Planting, data["planting_id"])
            if pl is None or pl.year != self.year:
                raise NotFound("That plot is not in this season's sowing records.")
            photo_name = None
            if data.get("photo"):
                photo_name = self._save_photo(data["photo"])
            v = FieldVisit(member_id=pl.member_id, year=self.year, crop=pl.crop, planting_id=pl.planting_id,
                           condition_score=data["condition_score"], grade_a_estimate=data.get("grade_a_estimate"),
                           notes=data.get("notes"), visit_date=data.get("visit_date") or self.today, photo=photo_name)
            s.add(v)
            s.commit()
            vid = v.id
        self.reload()
        return {"id": vid, "forecast_updates_at": "preharvest", "stage": self.current_stage(pl.crop)}

    def _save_photo(self, data_url: str) -> str:
        m = re.match(r"data:image/(jpeg|jpg|png|webp);base64,(.+)", data_url, re.S)
        if not m:
            raise ValueError("The photo should be a JPEG, PNG or WebP image.")
        raw = base64.b64decode(m.group(2))
        if len(raw) > 3_000_000:
            raise ValueError("The photo is too large (over 3 MB). Take it at a lower size.")
        PHOTO_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4().hex}.{'jpg' if m.group(1) in ('jpeg', 'jpg') else m.group(1)}"
        (PHOTO_DIR / name).write_bytes(raw)
        return name

    def delete_visit(self, vid: int) -> None:
        with self.Session() as s:
            v = s.get(FieldVisit, vid)
            if v is None:
                raise NotFound("That visit no longer exists.")
            s.delete(v)
            s.commit()
        self.reload()

    def ndvi(self, planting_id: int | None = None, cluster_id: int | None = None, crop: str | None = None) -> dict:
        p = self.tables["plantings"]
        if planting_id is not None:
            r = p[p["planting_id"] == planting_id]
            if r.empty:
                raise NotFound("Plot not found.")
            r = r.iloc[0]
            crop = r["crop"]
            cluster_id = int(self.tables["members"].set_index("member_id").loc[r["member_id"], "cluster_id"])
        if crop not in self.crops or cluster_id is None:
            raise ValueError("Give a plot, or a village and crop.")
        real = self.real_ndvi
        if real is not None and len(real):
            if planting_id is not None and "planting_id" in real:
                rp = real[real["planting_id"] == planting_id]
                if len(rp):
                    return {"source": "real", "level": "plot",
                            "points": [{"date": d.date().isoformat(), "ndvi": float(v)} for d, v in zip(rp["date"], rp["ndvi"])]}
            rv = real[(real.get("level") == "village") & (real["cluster_id"] == cluster_id)] if "level" in real else real.iloc[0:0]
            if len(rv):
                return {"source": "real", "level": "village",
                        "points": [{"date": d.date().isoformat(), "ndvi": float(v)} for d, v in zip(rv["date"], rv["ndvi"])]}
        s = self.tables["ndvi_series"]
        s = s[(s["cluster_id"] == cluster_id) & (s["crop"] == crop) & (s["year"] == self.year)
              & (s["date"] <= pd.Timestamp(self.today))].sort_values("date")
        return {"source": "simulated", "level": "village",
                "points": [{"date": d.date().isoformat(), "ndvi": float(v)} for d, v in zip(s["date"], s["ndvi"])]}

    # ------------------------------------------------------------------ deliveries
    def add_delivery(self, data: dict) -> dict:
        member_id = data["member_id"]
        kg = [float(data.get(k) or 0) for k in ("kg_a", "kg_b", "kg_c")]
        if min(kg) < 0:
            raise ValueError("Weights cannot be negative.")
        if sum(kg) <= 0:
            raise ValueError("Enter the kg for at least one grade.")
        d = data.get("date") or self.today
        if d > self.today:
            raise ValueError("The delivery date cannot be after today.")
        year = season_year_of(d)
        p = self.tables["plantings"]
        plots = p[(p["member_id"] == member_id) & (p["year"] == year)]
        crop = data.get("crop") or (plots["crop"].iloc[0] if len(plots) else None)
        if crop not in self.crops:
            raise ValueError("Choose the crop: this member has no sowing record this season.")
        plot = plots[plots["crop"] == crop]
        mm = self.tables["members"]
        if member_id not in set(mm["member_id"]):
            raise NotFound("Member not found.")
        pay = self._clean_payment(data, d)
        with self.Session() as s:
            if data.get("request_id"):
                dup = s.scalars(select(Delivery).where(Delivery.request_id == data["request_id"])).first()
                if dup:
                    return {"id": dup.id, "duplicate": True, "warnings": []}
            row = Delivery(member_id=member_id, planting_id=int(plot["planting_id"].iloc[0]) if len(plot) else None,
                           year=year, crop=crop, date=d, kg_a=kg[0], kg_b=kg[1], kg_c=kg[2],
                           **pay, collection_point=data.get("collection_point"),
                           source=data.get("source", "form"), request_id=data.get("request_id"))
            s.add(row)
            s.commit()
            did = row.id
        self._refresh_deliveries()
        warnings = []
        if len(plot):
            area = float(plot["area_acres"].iloc[0])
            limit_kg = area * 2 * CROPS[crop].base_yield_t_per_acre * 1000
            dd = self.tables["deliveries"]
            season_kg = float(dd[(dd["member_id"] == member_id) & (dd["year"] == year) & (dd["crop"] == crop)][
                ["kg_a", "kg_b", "kg_c"]].sum().sum())
            if season_kg > limit_kg:
                warnings.append({"kind": "implausible", "season_kg": season_kg, "limit_kg": limit_kg,
                                 "area_acres": area})
        else:
            warnings.append({"kind": "no_sowing_record"})
        return {"id": did, "duplicate": False, "warnings": warnings, "crop": crop}

    PAY_METHODS = ("cash", "upi", "bank")

    def _clean_payment(self, data: dict, delivered: date, check_future: bool = True) -> dict:
        """Payment fields of a delivery. A payment needs its date; amount, method and reference are optional."""
        paid_on = data.get("payment_date")
        amount = data.get("payment_amount")
        method = data.get("payment_method") or None
        ref = " ".join(str(data.get("payment_ref") or "").split())[:60] or None
        if paid_on is None:
            if amount is not None or method or ref:
                raise ValueError("Give the payment date.")
            return {"payment_date": None, "payment_amount": None, "payment_method": None, "payment_ref": None}
        if paid_on < delivered:
            raise ValueError("The payment date cannot be before the delivery date.")
        if check_future and paid_on > self.today:
            raise ValueError("The payment date cannot be after today.")
        if amount is not None and not (0 <= float(amount) <= 10_000_000):
            raise ValueError("Enter the amount paid in rupees.")
        if method is not None and method not in self.PAY_METHODS:
            raise ValueError("Payment method should be cash, UPI or bank.")
        return {"payment_date": paid_on, "payment_amount": None if amount is None else float(amount),
                "payment_method": method, "payment_ref": ref}

    def set_delivery_payment(self, did: int, data: dict) -> dict:
        """Record (or clear, with no date) the payment for a delivery made earlier."""
        with self.Session() as s:
            r = s.get(Delivery, did)
            if r is None:
                raise NotFound("That delivery no longer exists.")
            pay = self._clean_payment(data, r.date)
            for k, v in pay.items():
                setattr(r, k, v)
            s.commit()
        self._refresh_deliveries()
        return {"id": did, **{k: (v.isoformat() if isinstance(v, date) else v) for k, v in pay.items()}}

    def delete_delivery(self, did: int) -> None:
        with self.Session() as s:
            r = s.get(Delivery, did)
            if r is None:
                raise NotFound("That delivery no longer exists.")
            s.delete(r)
            s.commit()
        self._refresh_deliveries()

    def deliveries_today(self, day: date | None = None, collection_point: str | None = None) -> dict:
        day = day or self.today
        d = self.tables["deliveries"]
        d = d[d["date"] == pd.Timestamp(day)]
        if collection_point:
            d = d[d["collection_point"] == collection_point]
        names = self.tables["members"].set_index("member_id")["name"]
        recent = d.sort_values("id", ascending=False).head(8)
        return {"date": day.isoformat(), "collection_point": collection_point,
                "t": float(d[["kg_a", "kg_b", "kg_c"]].sum().sum() / 1000), "members": int(d["member_id"].nunique()),
                "count": int(len(d)),
                "recent": [{"id": int(r["id"]), "member_id": int(r["member_id"]), "name": names.get(r["member_id"]),
                            "crop": r["crop"], "kg_a": float(r["kg_a"]), "kg_b": float(r["kg_b"]),
                            "kg_c": float(r["kg_c"]), **self._pay_out(r)} for _, r in recent.iterrows()],
                "unpaid": int(d["payment_date"].isna().sum())}

    @staticmethod
    def _pay_out(r) -> dict:
        def val(k):
            v = r.get(k)
            return None if v is None or pd.isna(v) else v
        day, amount = val("payment_date"), val("payment_amount")
        return {"payment_date": pd.Timestamp(day).date().isoformat() if day is not None else None,
                "payment_amount": float(amount) if amount is not None else None,
                "payment_method": val("payment_method"), "payment_ref": val("payment_ref")}

    # ------------------------------------------------------------------ imports
    TEMPLATE_COLUMNS = {
        "members": ["name", "village", "phone", "irrigation", "joined_year"],
        "deliveries": ["date", "member_id", "member_name", "village", "crop", "kg_grade_a", "kg_grade_b",
                       "kg_grade_c", "payment_date", "amount_paid", "payment_method"],
    }
    TEMPLATE_EXAMPLES = {
        "members": [["Example Name", "Hosahalli", "9800000000", "borewell", "2024"]],
        "deliveries": [["15/01/2026", "", "Example Name", "Hosahalli", "tomato", "420", "180", "60", "22/01/2026", "5712", "upi"]],
    }

    def template(self, kind: str, fmt: str) -> tuple[bytes, str]:
        if kind not in self.TEMPLATE_COLUMNS:
            raise ValueError("Template should be members or deliveries.")
        cols, ex = self.TEMPLATE_COLUMNS[kind], self.TEMPLATE_EXAMPLES[kind]
        if fmt == "csv":
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(cols)
            w.writerows(ex)
            return buf.getvalue().encode("utf-8-sig"), "text/csv"
        if fmt == "xlsx":
            from openpyxl import Workbook
            wb = Workbook()
            ws = wb.active
            ws.title = kind
            ws.append(cols)
            for r in ex:
                ws.append(r)
            out = io.BytesIO()
            wb.save(out)
            return out.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        raise ValueError("Format should be csv or xlsx.")

    @staticmethod
    def _read_table(filename: str, content: bytes) -> list[dict]:
        name = filename.lower()
        if name.endswith(".xlsx"):
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            ws = wb.active
            rows = list(ws.iter_rows(values_only=True))
            if not rows:
                return []
            head = [str(h).strip().lower() if h is not None else "" for h in rows[0]]
            return [dict(zip(head, r)) for r in rows[1:] if any(v not in (None, "") for v in r)]
        if name.endswith(".csv"):
            text = content.decode("utf-8-sig", errors="replace")
            rd = csv.DictReader(io.StringIO(text))
            return [{(k or "").strip().lower(): v for k, v in r.items()} for r in rd
                    if any((v or "").strip() for v in r.values())]
        raise ValueError("Upload a .csv or .xlsx file.")

    @staticmethod
    def _parse_date(v) -> date | None:
        if v in (None, ""):
            return None
        if isinstance(v, datetime):
            return v.date()
        if isinstance(v, date):
            return v
        sv = str(v).strip()
        for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%y", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y"):
            try:
                return datetime.strptime(sv, fmt).date()
            except ValueError:
                pass
        raise ValueError(f"Date '{sv}' not understood. Use day/month/year, for example 15/01/2026.")

    def _match_village(self, name: str) -> tuple[int | None, str | None]:
        cl = self.tables["clusters"]
        names = list(cl["name"])
        exact = [n for n in names if n.lower() == str(name).strip().lower()]
        if exact:
            return int(cl[cl["name"] == exact[0]]["cluster_id"].iloc[0]), None
        close = difflib.get_close_matches(str(name).strip().title(), names, n=1, cutoff=0.75)
        return None, (close[0] if close else None)

    def preview_import(self, kind: str, filename: str, content: bytes) -> dict:
        if kind not in self.TEMPLATE_COLUMNS:
            raise ValueError("Import should be members or deliveries.")
        raw = self._read_table(filename, content)
        if not raw:
            raise ValueError("The file has no rows under the header.")
        rows = [self._check_member_row(r) if kind == "members" else self._check_delivery_row(r) for r in raw]
        for i, r in enumerate(rows, start=2):  # row 1 is the header
            r["row"] = i
        token = uuid.uuid4().hex
        self._imports[token] = {"kind": kind, "rows": rows, "created": datetime.now()}
        counts = {k: sum(r["status"] == k for r in rows) for k in ("ok", "check", "error")}
        return {"token": token, "kind": kind, "rows": [{k: v for k, v in r.items() if k != "data"} for r in rows],
                "counts": counts}

    def _check_member_row(self, r: dict) -> dict:
        name = str(r.get("name") or "").strip()
        if not name:
            return {"status": "error", "message": "Name is empty.", "display": r}
        vname = str(r.get("village") or "").strip()
        vid, suggestion = self._match_village(vname) if vname else (None, None)
        data = {"name": name, "phone": r.get("phone"), "irrigation": (str(r.get("irrigation") or "").strip().lower() or None)}
        try:
            data["phone"] = self._clean_phone(str(data["phone"]) if data["phone"] not in (None, "") else None)
        except ValueError as e:
            return {"status": "error", "message": str(e), "display": {"name": name, "village": vname}}
        if data["irrigation"] and data["irrigation"] not in IRRIGATION_TYPES:
            return {"status": "error", "message": f"Irrigation '{data['irrigation']}' should be drip, borewell or rainfed.",
                    "display": {"name": name, "village": vname}}
        jy = r.get("joined_year")
        try:
            data["joined_year"] = int(float(jy)) if jy not in (None, "") else self.year
        except ValueError:
            return {"status": "error", "message": f"Joined year '{jy}' is not a year.", "display": {"name": name}}
        if not 1990 <= data["joined_year"] <= self.year:
            return {"status": "error", "message": f"Joined year should be between 1990 and {self.year}.",
                    "display": {"name": name}}
        disp = {"name": name, "village": vname}
        if vid is None:
            if suggestion:
                data["cluster_id"] = self._village_id(suggestion)
                return {"status": "check", "message": f"Village '{vname}' not found. Did you mean {suggestion}?",
                        "suggestion": suggestion, "display": disp, "data": data}
            return {"status": "error", "message": f"Village '{vname or '(empty)'}' not found.", "display": disp}
        data["cluster_id"] = vid
        m = self.tables["members"]
        dup = m[(m["name"].str.lower() == name.lower()) & (m["cluster_id"] == vid)]
        if len(dup):
            return {"status": "error", "message": f"Already a member (ID {int(dup['member_id'].iloc[0])}).",
                    "display": disp}
        return {"status": "ok", "message": "OK", "display": disp, "data": data}

    def _check_delivery_row(self, r: dict) -> dict:
        disp = {k: (str(v) if v is not None else "") for k, v in r.items()}
        try:
            d = self._parse_date(r.get("date"))
            if d is None:
                raise ValueError("Date is empty.")
            pay = self._parse_date(r.get("payment_date"))
            kg = []
            for k in ("kg_grade_a", "kg_grade_b", "kg_grade_c"):
                v = r.get(k)
                kg.append(float(v) if v not in (None, "") else 0.0)
            if min(kg) < 0 or sum(kg) <= 0:
                raise ValueError("Weights should be zero or more, with at least one grade filled.")
            hits = [h for h in cropreg.match(str(r.get("crop") or ""), self.crops) if h["rank"] <= 1]
            if not hits:
                raise ValueError(f"Crop '{r.get('crop')}' is not in the crop list. Add it in Settings first.")
            crop = hits[0]["key"]
            amt = r.get("amount_paid")
            amt = float(str(amt).replace(",", "").replace("₹", "")) if amt not in (None, "") else None
            method = str(r.get("payment_method") or "").strip().lower() or None
            method = {"bank transfer": "bank", "neft": "bank", "imps": "bank", "gpay": "upi", "phonepe": "upi"}.get(method, method)
            paid = self._clean_payment({"payment_date": pay, "payment_amount": amt, "payment_method": method}, d, check_future=False)
        except ValueError as e:
            return {"status": "error", "message": str(e), "display": disp}
        data = {"date": d, **paid, "kg_a": kg[0], "kg_b": kg[1], "kg_c": kg[2], "crop": crop,
                "source": "import"}
        m = self.tables["members"]
        mid = r.get("member_id")
        if mid not in (None, ""):
            try:
                mid = int(float(mid))
            except ValueError:
                return {"status": "error", "message": f"Member ID '{mid}' is not a number.", "display": disp}
            if mid not in set(m["member_id"]):
                return {"status": "error", "message": f"Member ID {mid} not found.", "display": disp}
            data["member_id"] = mid
            return {"status": "ok", "message": "OK", "display": disp, "data": data}
        name = str(r.get("member_name") or "").strip()
        vname = str(r.get("village") or "").strip()
        if not name:
            return {"status": "error", "message": "Give the member ID, or the member's name and village.",
                    "display": disp}
        vid, vsug = self._match_village(vname) if vname else (None, None)
        msgs = []
        if vid is None and vsug:
            vid = self._village_id(vsug)
            msgs.append(f"Village '{vname}' not found. Did you mean {vsug}?")
        elif vid is None:
            return {"status": "error", "message": f"Village '{vname or '(empty)'}' not found.", "display": disp}
        pool = m[m["cluster_id"] == vid]
        exact = pool[pool["name"].str.lower().str.rstrip(".") == name.lower().rstrip(".")]
        if len(exact) == 1:
            data["member_id"] = int(exact["member_id"].iloc[0])
        elif len(exact) > 1:
            return {"status": "error", "message": f"{len(exact)} members called '{name}' in this village. Use the member ID.",
                    "display": disp}
        else:
            close = difflib.get_close_matches(name, list(pool["name"]), n=1, cutoff=0.8)
            if not close:
                return {"status": "error", "message": f"No member '{name}' in {self.tables['clusters'].set_index('cluster_id').loc[vid, 'name']}.",
                        "display": disp}
            data["member_id"] = int(pool[pool["name"] == close[0]]["member_id"].iloc[0])
            msgs.append(f"Member '{name}' not found. Did you mean {close[0]} (ID {data['member_id']})?")
        if msgs:
            return {"status": "check", "message": " ".join(msgs), "display": disp, "data": data}
        return {"status": "ok", "message": "OK", "display": disp, "data": data}

    def commit_import(self, token: str, confirm_rows: list[int]) -> dict:
        job = self._imports.get(token)
        if job is None:
            raise NotFound("This preview has expired. Upload the file again.")
        confirm = set(confirm_rows or [])
        take = [r for r in job["rows"] if r["status"] == "ok" or (r["status"] == "check" and r["row"] in confirm)]
        skipped = len(job["rows"]) - len(take)
        with self.Session() as s:  # one transaction: all of it or none of it
            try:
                if job["kind"] == "members":
                    nid = s.scalar(select(func.max(Member.member_id))) or 0
                    for r in take:
                        nid += 1
                        s.add(Member(member_id=nid, **r["data"]))
                else:
                    p = self.tables["plantings"]
                    for r in take:
                        d = r["data"]
                        yr = season_year_of(d["date"])
                        pl = p[(p["member_id"] == d["member_id"]) & (p["year"] == yr) & (p["crop"] == d["crop"])]
                        s.add(Delivery(member_id=d["member_id"], year=yr, crop=d["crop"], date=d["date"],
                                       kg_a=d["kg_a"], kg_b=d["kg_b"], kg_c=d["kg_c"], payment_date=d["payment_date"],
                                       payment_amount=d["payment_amount"], payment_method=d["payment_method"],
                                       planting_id=int(pl["planting_id"].iloc[0]) if len(pl) else None,
                                       source="import"))
                s.commit()
            except Exception:
                s.rollback()
                raise
        del self._imports[token]
        if job["kind"] == "members":
            self.reload()
        else:
            self._refresh_deliveries()
        return {"imported": len(take), "skipped": skipped, "kind": job["kind"]}

    # ------------------------------------------------------------------ season settings
    def get_settings(self) -> dict:
        return {
            "fpo_name": self.settings["fpo_name"], "demo_mode": self.demo, "demo_date": self.today.isoformat(),
            "current_year": self.year, "stage_override": self.settings.get("stage_override") or {},
            "stages": {c: {"derived": stage_for_date(self.year, c, self.today), "current": self.current_stage(c)}
                       for c in self.crops},
            "fpo_prices": {c: self.fpo_price(c) for c in self.crops},
            "data_sources": self.data_sources(), "history_from": self.settings.get("history_from"),
            "models": {"trained_at": self.trained_at, "seasons": self.trained_seasons}, "job": self.job_status(),
            "season_window": [date(self.year, 6, 1).isoformat(), date(self.year + 1, 5, 31).isoformat()],
        }

    def update_settings(self, patch: dict) -> dict:
        values = {}
        if patch.get("demo_date") is not None:
            d = patch["demo_date"]
            if not date(self.year, 6, 1) <= d <= date(self.year + 1, 5, 31):
                raise ValueError(f"The date should be within the {self.year} season (June {self.year} to May {self.year + 1}).")
            values["demo_date"] = d.isoformat()
        if patch.get("stage_override") is not None:
            so = {}
            for crop, st in patch["stage_override"].items():
                if crop not in self.crops:
                    raise ValueError(f"Unknown crop '{crop}'")
                if st in (None, "", "auto"):
                    continue
                if st not in STAGES:
                    raise ValueError(f"Unknown stage '{st}'")
                so[crop] = st
            values["stage_override"] = so
        if patch.get("fpo_name"):
            values["fpo_name"] = patch["fpo_name"].strip()[:120]
        if patch.get("fpo_prices"):
            with self.Session() as s:
                for crop, price in patch["fpo_prices"].items():
                    if crop not in self.crops:
                        raise ValueError(f"Unknown crop '{crop}'")
                    if not 0 < float(price) < 1000:
                        raise ValueError("FPO price should be between Rs 0 and Rs 1000 per kg.")
                    row = s.get(Season, (self.year, crop))
                    if row is None:
                        s.add(Season(year=self.year, crop=crop, fpo_price=float(price), is_current=True,
                                     stage=self.current_stage(crop)))
                    else:
                        row.fpo_price = float(price)
                s.commit()
        if values:
            self._write_settings(values)
        self.reload()
        return self.get_settings()

    def _harvests_from_deliveries(self, s, year: int, fill_from_simulation: bool) -> dict:
        """Turn a season's delivery register into harvest records (one per sowing record)."""
        plantings = s.scalars(select(Planting).where(Planting.year == year)).all()
        have = {h.planting_id for h in s.scalars(select(Harvest)).all()}
        dels = pd.read_sql(select(Delivery).where(Delivery.year == year), s.connection())
        truth = None
        tp = ARTIFACT_DIR / f"hidden_truth_{year}.csv"
        if fill_from_simulation and tp.exists():
            truth = pd.read_csv(tp, parse_dates=["harvest_date"]).set_index("planting_id")
        counts = {"from_deliveries": 0, "from_simulation": 0, "not_delivered": 0}
        for pl in plantings:
            if pl.planting_id in have:
                continue
            d = dels[(dels["planting_id"] == pl.planting_id) |
                     (dels["planting_id"].isna() & (dels["member_id"] == pl.member_id) & (dels["crop"] == pl.crop))]
            if len(d):
                a, b, c = (d["kg_a"].sum() / 1000, d["kg_b"].sum() / 1000, d["kg_c"].sum() / 1000)
                pay = (pd.to_datetime(d["payment_date"]) - pd.to_datetime(d["date"])).dt.days.dropna()
                s.add(Harvest(planting_id=pl.planting_id, harvested_t=a + b + c, delivered=True,
                              harvest_date=pd.to_datetime(d["date"]).min().date(), grade_a_t=a, grade_b_t=b, grade_c_t=c,
                              payment_delay_days=float(pay.mean()) if len(pay) else None))
                counts["from_deliveries"] += 1
            elif truth is not None and pl.planting_id in truth.index:
                t = truth.loc[pl.planting_id]
                deliv = bool(t["delivered"])
                ht = float(t["harvested_t"])
                s.add(Harvest(planting_id=pl.planting_id, harvested_t=ht if deliv else None, delivered=deliv,
                              harvest_date=t["harvest_date"].date() if deliv else None,
                              grade_a_t=ht * t["share_a"] if deliv else None,
                              grade_b_t=ht * t["share_b"] if deliv else None,
                              grade_c_t=ht * (1 - t["share_a"] - t["share_b"]) if deliv else None,
                              payment_delay_days=12.0 if deliv else None))
                counts["from_simulation"] += 1
            else:
                s.add(Harvest(planting_id=pl.planting_id, delivered=False))
                counts["not_delivered"] += 1
        return counts

    def close_season(self) -> dict:
        if self.job["state"] == "running":
            raise ValueError("Models are being retrained. Wait until that finishes.")
        year = self.year
        with self.Session() as s:
            counts = self._harvests_from_deliveries(s, year, fill_from_simulation=self.demo)
            for row in s.scalars(select(Season).where(Season.year == year)).all():
                row.is_current, row.stage = False, "complete"
                if s.get(Season, (year + 1, row.crop)) is None:
                    s.add(Season(year=year + 1, crop=row.crop, fpo_price=row.fpo_price, is_current=True, stage="sowing"))
            s.commit()
        self._write_settings({"current_year": year + 1, "demo_date": date(year + 1, 9, 1).isoformat(),
                              "stage_override": {}})
        self.reload()
        self.start_retrain(reason="close_season")
        return {"closed": year, "new_year": year + 1, **counts}

    def job_status(self) -> dict:
        return dict(self.job)

    def start_retrain(self, reason: str = "manual") -> dict:
        with self._lock:
            if self.job["state"] == "running":
                return self.job_status()
            self.job = {"state": "running", "progress": 0.0, "label": "Starting", "started": datetime.now().isoformat(
                timespec="seconds"), "finished": None, "error": None, "reason": reason}
        threading.Thread(target=self._retrain, daemon=True).start()
        return self.job_status()

    def _retrain(self) -> None:
        from .seed import save_training, train_all
        try:
            tables = read_tables(self.engine)

            def prog(f, label):
                self.job.update(progress=round(float(f), 3), label=label)
            bundle, res = train_all(tables, self.year, log=lambda *_: None, progress=prog)
            prog(0.98, "Switching to the new models")
            save_training(self.engine, bundle, res)
            self._load_bundle()  # the old models kept serving until this moment
            self.reload()
            self.job.update(state="done", progress=1.0, label="Done", finished=datetime.now().isoformat(timespec="seconds"))
        except Exception as e:  # report, never crash the server
            self.job.update(state="failed", error=str(e), finished=datetime.now().isoformat(timespec="seconds"))

    # ------------------------------------------------------------------ WhatsApp (simulated)
    def report(self, member_id: int, text: str) -> dict:
        m = self.tables["members"].set_index("member_id")
        if member_id not in m.index:
            raise NotFound("Unknown member")
        name = m.loc[member_id, "name"].split()[0]
        parsed = reports.parse(text, self.today)
        changed = False
        if parsed.intent == "sow" and not parsed.problems:
            with self.Session() as s:
                pl = s.scalars(select(Planting).where(Planting.member_id == member_id,
                                                      Planting.year == self.year)).first()
                when = parsed.when or self.today
                if pl is None:
                    nid = (s.scalar(select(func.max(Planting.planting_id))) or 0) + 1
                    cl = self.tables["clusters"].set_index("cluster_id").loc[m.loc[member_id, "cluster_id"]]
                    s.add(Planting(planting_id=nid, member_id=member_id, year=self.year, crop=parsed.crop,
                                   area_acres=parsed.area, sowing_date=when, variety="hybrid",
                                   lat=float(cl["lat"]), lon=float(cl["lon"]), location_source="village_centroid"))
                else:
                    pl.crop, pl.area_acres = parsed.crop, parsed.area
                    if parsed.when or pl.sowing_date is None:
                        pl.sowing_date = when
                s.commit()
            changed = True
        fpo = self.fpo_price(parsed.crop) if parsed.crop else None
        if parsed.intent == "price" and fpo is None:
            cur = self.tables["plantings"]
            cur = cur[(cur["year"] == self.year) & (cur["member_id"] == member_id)]
            fpo = self.fpo_price(cur["crop"].iloc[0]) if len(cur) else None
        text_reply = reports.reply(parsed, name, fpo)
        with self.Session() as s:
            s.add(FieldReport(member_id=member_id, text=text, language=parsed.language, intent=parsed.intent,
                              parsed=json.dumps({k: (str(v) if isinstance(v, date) else v)
                                                 for k, v in parsed.__dict__.items()}, ensure_ascii=False)))
            s.commit()
        if changed:
            self.reload()
        return {"reply": text_reply, "intent": parsed.intent, "language": parsed.language,
                "parsed": {k: (str(v) if isinstance(v, date) else v) for k, v in parsed.__dict__.items()},
                "forecast_updated": changed}

    def share_location(self, member_id: int, lat: float, lon: float, language: str = "en") -> dict:
        """A WhatsApp location message ({lat, lon}) attached to the member's current plot."""
        m = self.tables["members"].set_index("member_id")
        if member_id not in m.index:
            raise NotFound("Unknown member")
        _, _, _, km = self._location(member_id, lat, lon, "whatsapp_pin")
        attached = None
        with self.Session() as s:
            pl = s.scalars(select(Planting).where(Planting.member_id == member_id, Planting.year == self.year)
                           .order_by(Planting.planting_id.desc())).first()
            if pl is not None:
                pl.lat, pl.lon, pl.location_source = lat, lon, "whatsapp_pin"
                attached = pl.planting_id
            s.add(FieldReport(member_id=member_id, text=f"[location {lat:.5f}, {lon:.5f}]", language=language,
                              intent="location", lat=lat, lon=lon, parsed=json.dumps({"lat": lat, "lon": lon})))
            s.commit()
        self.reload()
        name = m.loc[member_id, "name"].split()[0]
        return {"reply": reports.location_reply(name, language == "kn", attached is not None, km),
                "intent": "location", "planting_id": attached, "km_from_village": round(km, 1) if km is not None else None,
                "forecast_updated": False}

    def recent_reports(self, limit: int = 20) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(select(FieldReport).order_by(FieldReport.id.desc()).limit(limit)).all()
        names = self.tables["members"].set_index("member_id")["name"]
        return [{"id": r.id, "member_id": r.member_id, "name": _s(names.get(r.member_id, "")) or None, "text": r.text,
                 "intent": r.intent, "language": r.language, "created_at": _iso(r.created_at)} for r in rows]
