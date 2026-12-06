from datetime import date

import numpy as np
import pandas as pd
import pytest

from lakshya.backtest import widen_factor
from lakshya.decisions import board_options, evaluate_promise, promise_levels
from lakshya.engine import TAUS, extend_quantiles, pit, sample_quantiles
from lakshya.reports import parse
from lakshya.synth import generate


def test_synthetic_data_is_deterministic_and_hides_current_outcomes():
    a, b = generate(seed=3), generate(seed=3)
    pd.testing.assert_frame_equal(a.tables["plantings"], b.tables["plantings"])
    cur_ids = set(a.tables["plantings"].query("year == 2026")["planting_id"])
    assert cur_ids and not cur_ids & set(a.tables["harvests"]["planting_id"])
    assert len(a.hidden_current) == len(cur_ids)
    # grade is known only for delivered produce
    h = a.tables["harvests"]
    assert h.loc[~h["delivered"], "grade_a_t"].isna().all()


def test_quantile_sampling_reproduces_the_predicted_quantiles():
    q = np.array([[2, 3, 4, 5, 6, 7, 8, 9, 10.0]])
    rng = np.random.default_rng(0)
    s = sample_quantiles(extend_quantiles(q), rng.uniform(size=(200_000, 1)))[:, 0]
    assert np.allclose(np.quantile(s, TAUS), q[0], atol=0.05)
    assert np.all(np.diff(extend_quantiles(q)[0]) >= 0)
    u = pit(extend_quantiles(q), np.array([6.0]))
    assert u[0] == pytest.approx(0.5, abs=1e-9)


def test_promise_levels_and_penalty_math():
    x = np.arange(0, 100.0) + 0.5  # uniform 0.5..99.5
    lv = promise_levels(x)
    assert lv["safe90"] == pytest.approx(10.4, abs=0.2)
    assert lv["safe90"] < lv["safe70"] < lv["likely"]
    r = evaluate_promise(x, 50, price_per_kg=10, penalty_per_tonne=1000, distress_price_per_kg=4)
    assert r["p_shortfall"] == pytest.approx(0.5)
    assert r["expected_shortfall_t"] == pytest.approx(12.5, abs=0.01)
    assert r["expected_penalty"] == pytest.approx(12_500, abs=10)
    # split contract: penalty only on the firm part
    split = evaluate_promise(x, 50, 10, 1000, 4, firm_volume=10)
    assert split["expected_penalty"] < r["expected_penalty"] / 10


def test_board_options_are_ordered_by_risk():
    x = np.random.default_rng(1).normal(100, 20, 20_000)
    opts = {o["key"]: o for o in board_options(x, 13, 5000, 6, requested_t=120)}
    assert opts["safe"]["p_shortfall"] == pytest.approx(0.10, abs=0.01)
    assert opts["safe"]["volume_t"] < opts["balanced"]["volume_t"] < opts["aggressive"]["volume_t"]
    assert opts["safe"]["expected_penalty"] < opts["balanced"]["expected_penalty"] < opts["aggressive"]["expected_penalty"]
    assert opts["split"]["firm_t"] == opts["safe"]["volume_t"]
    assert opts["requested"]["volume_t"] == 120


def test_widening_ignores_one_bad_season_but_reacts_to_a_pattern():
    honest = pd.DataFrame({"q50": [100.0] * 10, "q10_raw": [80.0] * 10, "q30_raw": [90.0] * 10,
                           "actual": [100, 95, 110, 70, 120, 105, 99, 101, 115, 92.0]})
    assert widen_factor(honest) == 1.0
    over = honest.assign(actual=[60, 70, 65, 100, 75, 72, 110, 68, 95, 50.0])
    k = widen_factor(over)
    assert k > 1.2
    # after widening, at least 90% of those seasons would have been met
    q10 = 100 + k * (80 - 100)
    assert (over["actual"] >= q10).mean() >= 0.7


@pytest.mark.parametrize("text,intent,crop,area", [
    ("SOW TOMATO 1.5", "sow", "tomato", 1.5),
    ("ಬಿತ್ತನೆ ಟೊಮೆಟೊ ೧.೫ ಎಕರೆ", "sow", "tomato", 1.5),
    ("sow chilli 2 acres", "sow", "chilli", 2.0),
    ("ಬೆಳೆ ಚೆನ್ನಾಗಿದೆ", "condition", None, None),
    ("PEST on onion", "condition", "onion", None),
    ("ಬೆಲೆ", "price", None, None),
    ("hi", "help", None, None),
])
def test_report_parser(text, intent, crop, area):
    p = parse(text, date(2026, 12, 6))
    assert p.intent == intent
    assert p.crop == crop
    assert p.area == area


def test_report_parser_languages_and_dates():
    p = parse("ಕಟಾವು 12/01", date(2026, 12, 6))
    assert p.language == "kn" and p.intent == "harvest" and p.when == date(2027, 1, 12)
    assert parse("SOW TOMATO", date(2026, 12, 6)).problems == ["area"]
