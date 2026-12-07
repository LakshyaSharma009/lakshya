import numpy as np
import pytest
from fastapi.testclient import TestClient

from lakshya.api import app, svc
from lakshya.decisions import ContractSpec, contract_volume

PIN = {"X-Staff-PIN": "2468"}
client = TestClient(app, headers=PIN)


def test_meta_and_health():
    assert client.get("/api/health").json() == {"ok": True}
    m = client.get("/api/meta").json()
    assert {c["key"] for c in m["crops"]} == {"tomato", "onion", "chilli"}
    assert m["seasons_of_history"] >= 10
    assert m["demo"] is True and m["fpo"] == "Demo Farmer Producer Company"


def test_forecast_states_confidence_and_narrows_over_the_season():
    f = client.get("/api/forecast", params={"crop": "tomato"}).json()
    lv = f["levels"]
    assert 0 < lv["safe"] < lv["balanced"] < lv["risky"]
    sow, mid = f["fan"][0], f["fan"][1]
    assert (mid["q90"] - mid["q10"]) < (sow["q90"] - sow["q10"])
    assert len(f["weekly"]) > 5


def test_future_stage_is_refused():
    r = client.get("/api/forecast", params={"crop": "onion", "stage": "preharvest"})
    assert r.status_code == 400


def test_new_crop_is_flagged_low_confidence():
    f = client.get("/api/forecast", params={"crop": "chilli"}).json()
    assert f["low_confidence"] and f["notes"]


def test_delivery_window_reduces_volume():
    full = client.get("/api/forecast", params={"crop": "tomato"}).json()["levels"]["risky"]
    win = client.get("/api/forecast", params={"crop": "tomato", "window_start": "2027-01-10",
                                              "window_end": "2027-01-25"}).json()["levels"]["risky"]
    assert 0 < win < full


def test_shared_shocks_make_the_fpo_less_safe_than_adding_up_plots():
    s = svc()
    f = s.frame("mid")
    target = f[(f["year"] == 2026) & (f["crop"] == "tomato")]
    model = s.models["mid"]
    corr = model.simulate(s.tables, target, "tomato", 2026, 4000, seed=1)
    ind = model.simulate(s.tables, target, "tomato", 2026, 4000, seed=1, independent=True)
    xc = contract_volume(corr, ContractSpec("A"), widen=False)
    xi = contract_volume(ind, ContractSpec("A"), widen=False)
    assert np.quantile(xc, 0.1) < np.quantile(xi, 0.1)
    assert np.std(xc) > 1.3 * np.std(xi)


def test_advisor_options_and_whatif_topup():
    a = client.post("/api/advisor", json={"crop": "tomato", "penalty_per_tonne": 6000, "requested_t": 400}).json()
    keys = [o["key"] for o in a["options"]]
    assert keys == ["safe", "balanced", "risky", "split", "requested"]
    # the buyer's side of the cost is reported and grows with the shortfall risk
    o = {x["key"]: x for x in a["options"]}
    assert 0 <= o["safe"]["buyer_extra_cost"] <= o["requested"]["buyer_extra_cost"]
    assert a["buyer_cost_assumption"]["handling_markup"] == 0.10
    w = client.post("/api/whatif", json={"crop": "tomato", "mandi_price": 18}).json()["rows"]
    assert w[-1]["safe_t"] > w[0]["safe_t"] and w[-1]["expected_cost"] > 0


def test_ledger_never_counts_a_tonne_twice():
    led = client.get("/api/ledger", params={"crop": "tomato"}).json()
    assert 0 <= led["p_all_met"] <= 1
    for c in led["contracts"]:
        assert c["p_met"] >= led["p_all_met"] - 1e-9


def test_contract_crud():
    body = {"buyer": "Test Buyer", "crop": "onion", "grade_rule": "AB", "volume_t": 50,
            "price_per_kg": 18, "penalty_per_tonne": 3000}
    cid = client.post("/api/contracts", json=body).json()["id"]
    listed = client.get("/api/contracts").json()["contracts"]
    assert any(c["id"] == cid and c["status"] == "proposed" for c in listed)
    assert client.delete(f"/api/contracts/{cid}").status_code == 200
    assert not any(c["id"] == cid for c in client.get("/api/contracts").json()["contracts"])
    assert client.delete(f"/api/contracts/{cid}").status_code == 404


def test_honesty_trust_and_replay():
    h = client.get("/api/honesty").json()
    assert len(h["summary"]) == 3
    for s in h["summary"]:
        assert s["hit90"] >= 0.75  # stated 90%: allow sampling noise over ~16 seasons
    cal = [c for c in h["member_calibration"] if not c["new_members"] and c["stage"] == "mid"]
    assert max(abs(c["observed"] - c["tau"]) for c in cal) < 0.04
    t = client.get("/api/track-record").json()
    assert t["n"] > 0 and 0 <= t["kept"] <= t["n"] and t["verdict"] in ("within", "below", "above")
    r = client.get("/api/replay", params={"crop": "tomato", "year": 2022}).json()
    assert len(r["stages"]) == 3


def test_whatsapp_sowing_report_updates_the_forecast():
    m = client.get("/api/members", params={"limit": 500}).json()["members"]
    member = next(x for x in m if not x["plots"])
    before = client.get("/api/forecast", params={"crop": "tomato"}).json()["area_acres"]
    r = client.post("/api/reports", json={"member_id": member["member_id"], "text": "ಬಿತ್ತನೆ ಟೊಮೆಟೊ 2 ಎಕರೆ"}).json()
    assert r["intent"] == "sow" and r["forecast_updated"] and r["language"] == "kn"
    after = client.get("/api/forecast", params={"crop": "tomato"}).json()["area_acres"]
    assert after == pytest.approx(before + 2)
