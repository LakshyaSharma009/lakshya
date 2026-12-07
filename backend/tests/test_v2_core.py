"""v2 honesty fixes, cold start, parser and real-data loaders (no running service needed)."""
from datetime import date

import numpy as np
import pandas as pd
import pytest

from lakshya import backtest
from lakshya.config import CROPS, FEW_SEASONS
from lakshya.db import with_date_types
from lakshya.engine import Forecaster
from lakshya.features import BASE_FEATURES, build_frame, stage_for_date, yield_features
from lakshya.realdata import load_agmarknet
from lakshya.reports import fmt_area, parse
from lakshya.synth import cut_history, generate, real_rain_anomalies


@pytest.fixture(scope="module")
def data():
    return generate(seed=3)


def test_no_unobservable_harvest_amount_reaches_training(data):
    t = data.tables
    h = t["harvests"]
    # The FPO only weighs what is delivered: no harvest figure for members who sold elsewhere.
    assert h.loc[~h["delivered"].astype(bool), "harvested_t"].isna().all()
    assert h.loc[h["delivered"].astype(bool), "harvested_t"].notna().all()
    # Some side-sellers self-report a rough figure (about 40%), never delivered members.
    nd = ~h["delivered"].astype(bool)
    share = h.loc[nd, "reported_harvest_t"].notna().mean()
    assert 0.3 < share < 0.5
    assert h.loc[~nd, "reported_harvest_t"].isna().all()
    for stage in ("sowing", "mid", "preharvest"):
        f = build_frame(t, stage)
        train = f[f["ypa_ratio"].notna()]
        base = train["crop"].map(lambda c: CROPS[c].base_yield_t_per_acre)
        seen = train["harvested_t"].fillna(train["reported_harvest_t"])
        # every training target is exactly what the FPO saw (a weighing or a self-report)
        assert np.allclose(train["ypa_ratio"] * train["area_acres"] * base, seen)
        assert ((train["reported"] == 1) == train["harvested_t"].isna()).all()
        # plots with neither have no target at all
        hidden = f[(f["delivered_f"] == 0) & f["reported_harvest_t"].isna()]
        assert len(hidden) and hidden["ypa_ratio"].isna().all()


def test_soil_score_is_gone_and_soil_card_is_optional(data):
    m = data.tables["members"]
    assert "soil_score" not in m.columns
    assert "soil_score" not in BASE_FEATURES
    assert 0.35 < m["shc_n"].notna().mean() < 0.65
    f = build_frame(data.tables, "sowing")
    # missing cards are filled with the village median and flagged, never left to look "known"
    assert f["shc_n"].notna().all()
    assert set(f["shc_missing"].unique()) == {0.0, 1.0}
    assert (f.loc[f["shc_missing"] == 1, "shc_n"] > 0).all()


def test_reported_flag_is_a_model_feature_and_forecasts_use_zero(data):
    assert "reported" in yield_features("mid")
    f = build_frame(data.tables, "mid")
    cur = f[f["year"] == 2026]
    assert (cur["reported"] == 0).all() and cur["ypa_ratio"].isna().all()


def test_stage_comes_from_the_date():
    assert stage_for_date(2026, "tomato", date(2026, 12, 6)) == "mid"
    assert stage_for_date(2026, "onion", date(2026, 12, 6)) == "sowing"
    assert stage_for_date(2026, "tomato", date(2027, 1, 5)) == "preharvest"
    assert stage_for_date(2026, "tomato", date(2026, 9, 20)) == "sowing"


def test_cold_start_three_seasons_gives_wide_honest_ranges(data):
    cold = with_date_types(cut_history(data.tables, 2023))  # as the models get them from the database
    assert sorted(cold["plantings"]["year"].unique()) == [2023, 2024, 2025, 2026]
    frames = {s: build_frame(cold, s) for s in ("sowing", "mid", "preharvest")}
    f = Forecaster("mid").fit(cold, frames["mid"], [2023, 2024, 2025])
    assert f.few_seasons and len(f.train_years) < FEW_SEASONS
    assert f.dep.rho_d >= 0.35  # shared-shock share floored, never under-estimated from 3 seasons
    target = frames["mid"][(frames["mid"]["year"] == 2026) & (frames["mid"]["crop"] == "tomato")]
    sim = f.simulate(cold, target, "tomato", 2026, 2000, seed=1)
    assert any("past season" in n for n in sim.notes)
    # backtest copes with too few seasons: it starts once two seasons can be used for training
    res = backtest.run(cold, frames, start_year=2018, log=lambda *_: None, current_year=2026)
    assert set(res["rows"]["year"]) == {2025}
    empty = backtest.run(cold, frames, start_year=2030, log=lambda *_: None, current_year=2026)
    assert empty["summary"] == [] and empty["seasons_tested"] == 0


@pytest.mark.parametrize("text,area", [
    ("sow tomato 1 acre 20 gunta", 1.5), ("ಬಿತ್ತನೆ ಟೊಮೆಟೊ 1 ಎಕರೆ 20 ಗುಂಟೆ", 1.5),
    ("sow onion 20 guntas", 0.5), ("SOW TOMATO 2", 2.0), ("sow chilli 1 20 gunta", 1.5),
])
def test_parser_accepts_guntas(text, area):
    p = parse(text, date(2026, 12, 6))
    assert p.intent == "sow" and p.area == pytest.approx(area)


def test_area_formatting():
    assert fmt_area(1.5) == "1 acre 20 guntas"
    assert fmt_area(0.25) == "10 guntas"
    assert fmt_area(2.0) == "2 acres"


def test_agmarknet_loader_divides_quintal_prices(tmp_path):
    p = tmp_path / "kolar.csv"
    p.write_text("Sl no.,District Name,Market Name,Commodity,Variety,Grade,Min Price (Rs./Quintal),"
                 "Max Price (Rs./Quintal),Modal Price (Rs./Quintal),Price Date\n"
                 "1,Kolar,Kolar,Tomato,Hybrid,FAQ,800,1600,1200,01 Dec 2026\n"
                 "2,Kolar,Kolar,Onion,Local,FAQ,1500,2500,\"2,000\",02 Dec 2026\n"
                 "3,Kolar,Kolar,Beans,Local,FAQ,1500,2500,2100,02 Dec 2026\n")
    d = load_agmarknet(p)
    assert set(d["crop"]) == {"tomato", "onion"}
    assert d.loc[d["crop"] == "tomato", "price"].iloc[0] == pytest.approx(12.0)
    assert d.loc[d["crop"] == "onion", "price"].iloc[0] == pytest.approx(20.0)
    assert (d["market"] == "Kolar").all()


def test_real_rain_anomaly_is_a_zscore_against_climatology():
    days = pd.date_range("2012-06-01", "2026-03-31", freq="D")
    rows = []
    for cid in range(1, 13):
        for d in days:
            wet = 30.0 if d.year == 2020 else 2.0  # 2020 is very wet everywhere
            rows.append({"date": d, "cluster_id": cid, "precipitation_mm": wet})
    z = real_rain_anomalies(pd.DataFrame(rows), [2019, 2020], ["tomato"])
    assert (z[(2020, "tomato")] > 2).all()
    assert (z[(2019, "tomato")] < 0).all()
