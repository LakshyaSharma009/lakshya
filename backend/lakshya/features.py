"""Turn raw FPO tables into model-ready frames, one row per planting.

Only information that would be known at a given stage is used. Member history
features use strictly earlier seasons, so backtests never see the future.

What counts as an observed harvest: the FPO weighs only what is delivered. For
members who sold elsewhere it knows a harvest only if the member self-reported
one (WhatsApp); those rows carry `reported = 1`. A plot with neither has no
harvest figure at all and never reaches yield training.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

from .config import CROPS, STAGES

IRR_CODE = {"drip": 2, "borewell": 1, "rainfed": 0}
CROP_CODE = {"tomato": 0, "onion": 1, "chilli": 2}
SHC_FIELDS = ["shc_n", "shc_p", "shc_k", "shc_ph", "shc_oc"]

# soil_score (v1) was removed: no FPO knows such a number. The optional government Soil Health Card
# replaces it; missing values are filled with the village median and flagged.
BASE_FEATURES = ["crop_code", "area_acres", "sow_day", "irr_code", *SHC_FIELDS, "shc_missing", "hybrid", "tenure",
                 "hist_ratio", "hist_n", "cluster_hist_ratio"]
STAGE_EXTRA = {
    "sowing": [],
    "mid": ["rain_anom_mid", "ndvi_anom_mid"],
    "preharvest": ["rain_anom_mid", "ndvi_anom_mid", "condition_score"],
}
GRADE_EXTRA = {
    "sowing": ["hist_grade_a"],
    "mid": ["hist_grade_a", "rain_anom_mid"],
    "preharvest": ["hist_grade_a", "rain_anom_mid", "grade_a_estimate"],
}


def yield_features(stage: str) -> list[str]:
    # `reported` lets the quantile model treat self-reported harvests as noisier; forecasts set it to 0.
    return BASE_FEATURES + STAGE_EXTRA[stage] + ["reported"]


def grade_features(stage: str) -> list[str]:
    return BASE_FEATURES + GRADE_EXTRA[stage]


def season_start(year: int, crop: str) -> date:
    m, d = CROPS[crop].sow_start
    return date(year, m, d)


def stage_date(year: int, crop: str, stage: str) -> date:
    spec = CROPS[crop]
    start = season_start(year, crop)
    if stage == "sowing":
        return start + timedelta(days=spec.sow_days)
    if stage == "mid":
        return start + timedelta(days=spec.sow_days // 2 + spec.duration_days // 2)
    return start + timedelta(days=spec.sow_days // 2 + spec.duration_days - 14)


def stage_for_date(year: int, crop: str, today: date) -> str:
    """The latest stage whose information date has passed (sowing before that)."""
    reached = [s for s in STAGES if stage_date(year, crop, s) <= today]
    return reached[-1] if reached else "sowing"


def calendar_start(year: int, crop: str) -> date:
    """Day 0 of the weekly delivery calendar (a week before the earliest possible harvest)."""
    return season_start(year, crop) + timedelta(days=CROPS[crop].duration_days - 14)


def n_calendar_weeks(crop: str) -> int:
    spec = CROPS[crop]
    return (spec.sow_days + 28) // 7 + len(spec.harvest_spread) + 4


def _dated(prices: pd.DataFrame) -> pd.DataFrame:
    """Prices with a datetime `date` column (raw synthetic tables hold Python dates; the database gives timestamps)."""
    if pd.api.types.is_datetime64_any_dtype(prices["date"]):
        return prices
    return prices.assign(date=pd.to_datetime(prices["date"]))


def observed_price(prices: pd.DataFrame, year: int, crop: str, stage: str) -> float | None:
    """Latest mandi price on or before the stage date."""
    prices = _dated(prices)
    cutoff = pd.Timestamp(stage_date(year, crop, stage))
    p = prices[(prices["crop"] == crop) & (prices["date"] <= cutoff) &
               (prices["date"] >= pd.Timestamp(season_start(year, crop)))]
    if p.empty:
        return None
    return float(p.sort_values("date")["price"].iloc[-1])


def harvest_price(prices: pd.DataFrame, harvests_dates: pd.Series, year: int, crop: str) -> float | None:
    """Mandi price around the median harvest date of a completed season."""
    if harvests_dates.empty:
        return None
    prices = _dated(prices)
    mid = harvests_dates.median()
    p = prices[(prices["crop"] == crop) & (prices["date"] <= mid + pd.Timedelta(days=7)) &
               (prices["date"] >= pd.Timestamp(season_start(year, crop)))]
    if p.empty:
        return None
    return float(p.sort_values("date")["price"].iloc[-1])


def _history(frame: pd.DataFrame) -> pd.DataFrame:
    """Per member-year statistics from strictly earlier seasons."""
    per = (frame.groupby(["member_id", "year"])
           .agg(r_sum=("ypa_ratio", "sum"), r_n=("ypa_ratio", "count"),
                g_sum=("share_a", "sum"), g_n=("share_a", "count"),
                d_sum=("delivered_f", "sum"), d_n=("delivered_f", "count"),
                pay=("payment_delay_days", "last"))
           .reset_index().sort_values(["member_id", "year"]))
    g = per.groupby("member_id")
    for col in ["r_sum", "r_n", "g_sum", "g_n", "d_sum", "d_n"]:
        per["cum_" + col] = g[col].cumsum() - per[col]
    per["last_pay"] = g["pay"].transform(lambda s: s.ffill().shift(1))
    per["hist_ratio"] = per["cum_r_sum"] / per["cum_r_n"].replace(0, np.nan)
    per["hist_n"] = per["cum_r_n"]
    per["hist_grade_a"] = per["cum_g_sum"] / per["cum_g_n"].replace(0, np.nan)
    per["hist_deliv_rate"] = per["cum_d_sum"] / per["cum_d_n"].replace(0, np.nan)
    return per[["member_id", "year", "hist_ratio", "hist_n", "hist_grade_a", "hist_deliv_rate", "last_pay"]]


def _soil_card(members: pd.DataFrame) -> pd.DataFrame:
    """Soil Health Card fields; missing values become the village median plus a `shc_missing` flag."""
    m = members.copy()
    for c in SHC_FIELDS:
        if c not in m:
            m[c] = np.nan
    m["shc_missing"] = m[SHC_FIELDS].isna().any(axis=1).astype(float)
    for c in SHC_FIELDS:
        village = m.groupby("cluster_id")[c].transform("median")
        m[c] = m[c].fillna(village).fillna(m[c].median())
    return m


def build_frame(t: dict[str, pd.DataFrame], stage: str) -> pd.DataFrame:
    """One row per planting with the features known at `stage` and outcomes where known."""
    members = _soil_card(t["members"].drop(columns=["soil_score"], errors="ignore"))
    plantings = t["plantings"]
    p = plantings.merge(members, on="member_id", how="left", suffixes=("", "_member"))
    if "irrigation_member" in p:  # a sowing report can record the plot's own irrigation
        p["irrigation"] = p["irrigation"].fillna(p["irrigation_member"])
        p = p.drop(columns=["irrigation_member"])
    h = t["harvests"].copy()
    if "reported_harvest_t" not in h:
        h["reported_harvest_t"] = np.nan
    p = p.merge(h, on="planting_id", how="left")
    p = p.merge(t["seasons"][["year", "crop", "fpo_price"]], on=["year", "crop"], how="left")

    base = p["crop"].map(lambda c: CROPS[c].base_yield_t_per_acre)
    weighed = p["harvested_t"]
    p["reported"] = (weighed.isna() & p["reported_harvest_t"].notna()).astype(float)
    p["observed_t"] = weighed.fillna(p["reported_harvest_t"])
    p["ypa_ratio"] = p["observed_t"] / p["area_acres"] / base
    p["share_a"] = p["grade_a_t"] / p["harvested_t"]
    p["share_ab"] = (p["grade_a_t"] + p["grade_b_t"]) / p["harvested_t"]
    p["delivered_f"] = p["delivered"].map({True: 1.0, False: 0.0, 1: 1.0, 0: 0.0})

    starts = p.apply(lambda r: pd.Timestamp(season_start(r["year"], r["crop"])), axis=1)
    p["sow_day"] = (pd.to_datetime(p["sowing_date"]) - starts).dt.days
    p["complete"] = p["sowing_date"].notna() & p["area_acres"].notna()
    p["crop_code"] = p["crop"].map(CROP_CODE)
    p["irr_code"] = p["irrigation"].map(IRR_CODE)
    p["hybrid"] = (p["variety"] == "hybrid").astype(float)
    p["tenure"] = p["year"] - p["joined_year"]
    dur = p["crop"].map(lambda c: CROPS[c].duration_days)
    p["harvest_delay"] = (pd.to_datetime(p["harvest_date"]) - pd.to_datetime(p["sowing_date"])).dt.days - dur

    hist = _history(p)
    p = p.merge(hist, on=["member_id", "year"], how="left")
    p["has_history"] = p["hist_n"].fillna(0) > 0

    # cluster x crop history from earlier seasons
    cy = (p.groupby(["cluster_id", "crop", "year"])["ypa_ratio"].agg(["sum", "count"]).reset_index()
          .sort_values("year"))
    g = cy.groupby(["cluster_id", "crop"])
    cy["cluster_hist_ratio"] = ((g["sum"].cumsum() - cy["sum"]) /
                                (g["count"].cumsum() - cy["count"]).replace(0, np.nan))
    p = p.merge(cy[["cluster_id", "crop", "year", "cluster_hist_ratio"]], on=["cluster_id", "crop", "year"],
                how="left")

    if stage in ("mid", "preharvest"):
        p = p.merge(t["weather"], on=["cluster_id", "year", "crop"], how="left")
        p = p.merge(t["satellite"], on=["cluster_id", "year", "crop"], how="left")
        p["ndvi_source"] = np.where(p["ndvi_anom_mid"].notna(), "village", "none")
        plot_ndvi = t.get("satellite_plot")
        if plot_ndvi is not None and len(plot_ndvi):
            # real plot-level NDVI (from a location pin) replaces the village value where present
            m = p["planting_id"].map(plot_ndvi.set_index("planting_id")["ndvi_anom_mid"])
            p["ndvi_source"] = np.where(m.notna(), "plot", p["ndvi_source"])
            p["ndvi_anom_mid"] = m.fillna(p["ndvi_anom_mid"])
    else:
        p["rain_anom_mid"] = np.nan
        p["ndvi_anom_mid"] = np.nan
        p["ndvi_source"] = "none"
    if stage == "preharvest":
        fv = t["field_visits"][["member_id", "year", "crop", "condition_score", "grade_a_estimate"]]
        fv = fv.groupby(["member_id", "year", "crop"], as_index=False).last()
        p = p.merge(fv, on=["member_id", "year", "crop"], how="left")
    else:
        p["condition_score"] = np.nan
        p["grade_a_estimate"] = np.nan
    return p.sort_values("planting_id").reset_index(drop=True)


def season_prices(t: dict[str, pd.DataFrame], frame: pd.DataFrame) -> pd.DataFrame:
    """Per completed season: mandi price at each stage and at harvest (for price models)."""
    rows = []
    for (year, crop), grp in frame[frame["harvest_date"].notna()].groupby(["year", "crop"]):
        hp = harvest_price(t["mandi_prices"], pd.to_datetime(grp["harvest_date"]).dropna(), year, crop)
        if hp is None:
            continue
        row = {"year": year, "crop": crop, "harvest_price": hp, "fpo_price": grp["fpo_price"].iloc[0]}
        for s in ("sowing", "mid", "preharvest"):
            row[f"price_{s}"] = observed_price(t["mandi_prices"], year, crop, s)
        rows.append(row)
    return pd.DataFrame(rows)
