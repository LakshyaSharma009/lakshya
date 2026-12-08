"""v2 API: staff PIN, buyer report privacy, data entry (deliveries, sowing, visits, imports), settings,
buyer-request flow, ledger preview, snapshots and closing a season."""
import base64
import json
import os
import shutil
import uuid
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from lakshya.api import app, svc
from lakshya.db import get_engine
from lakshya.service import NoData, Service

PIN = {"X-Staff-PIN": "2468"}
client = TestClient(app, headers=PIN)
anon = TestClient(app)


@pytest.fixture
def fresh(tmp_path, monkeypatch):
    """A separate Service on its own copy of the database, for tests that move the date or close the season."""
    src = Path(os.environ["LAKSHYA_ARTIFACTS"]) / "lakshya.db"
    shutil.copy(src, tmp_path / "fresh.db")
    s = Service(get_engine(f"sqlite:///{(tmp_path / 'fresh.db').as_posix()}"))
    monkeypatch.setattr(s, "start_retrain", lambda reason="manual": {"state": "skipped"})
    return s


def _member_with(crop):
    ms = client.get("/api/members", params={"limit": 500}).json()["members"]
    return next(m for m in ms if any(p["crop"] == crop for p in m["plots"]))


# ---------------------------------------------------------------- access
def test_every_staff_route_needs_the_pin():
    for path in ("/api/meta", "/api/members", "/api/contracts", "/api/home?crop=tomato", "/api/settings"):
        r = anon.get(path)
        assert r.status_code == 401 and r.json()["detail"]["code"] == "pin"
    assert anon.get("/api/meta", headers={"X-Staff-PIN": "0000"}).status_code == 401
    assert anon.get("/api/health").status_code == 200
    info = anon.get("/api/auth/info").json()
    assert info["demo"] is True and info["pin_hint"] == "2468"
    assert anon.post("/api/auth/check", json={"pin": "1111"}).status_code == 401
    assert anon.post("/api/auth/check", json={"pin": "2468"}).json() == {"ok": True}


def test_buyer_report_is_open_and_has_fpo_totals_only():
    r = anon.get("/api/report")
    assert r.status_code == 200
    d = r.json()
    assert d["fpo"] == "Demo Farmer Producer Company" and d["demo"] is True
    assert set(d["rows"][0]) == {"year", "crop", "promised", "actual", "met"}
    assert d["kept"] == sum(x["met"] for x in d["rows"]) and d["n"] == len(d["rows"])
    text = json.dumps(d).lower()
    names = {m["name"].lower() for m in client.get("/api/members", params={"limit": 500}).json()["members"]}
    assert not any(n in text for n in names)
    for word in ("phone", "member_id", "village", "planting", "+91"):
        assert word not in text


# ---------------------------------------------------------------- home
def test_home_has_one_safe_number_unsold_and_change_since_last_week():
    h = client.get("/api/home", params={"crop": "tomato"}).json()
    assert 0 < h["levels"]["safe"] < h["levels"]["balanced"] < h["levels"]["risky"]
    u = h["unsold"]
    assert u["signed_t"] == 110 and u["proposed_t"] == 160 and u["still_safe_t"] >= 0
    ch = h["change"]
    assert ch is not None and ch["since"] == "2026-11-29"
    if abs(ch["delta"]) >= 0.5:
        assert ch["reason"]["kind"] in ("price", "stage", "sowing", "visits", "area", "records")
    assert [t["state"] for t in h["timeline"]] == ["done", "now", "next"]
    tabs = {c["key"]: c for c in client.get("/api/crops").json()}
    assert tabs["tomato"]["safe"] == pytest.approx(h["levels"]["safe"])
    assert tabs["chilli"]["low_confidence"] is True


def test_home_price_tile_compares_mandi_with_fpo():
    p = client.get("/api/home", params={"crop": "tomato"}).json()["price"]
    assert p["fpo"] > 0 and p["mandi"] > 0 and 0 <= p["delivery"] <= 1 and isinstance(p["observed"], bool)


def test_members_filter_by_village_and_crop_and_sort():
    village = client.get("/api/meta").json()["villages"][0]
    r = client.get("/api/members", params={"village": village["cluster_id"], "limit": 500}).json()
    assert r["total"] > 0 and all(m["cluster_id"] == village["cluster_id"] for m in r["members"])
    onion = client.get("/api/members", params={"crop": "onion", "limit": 500}).json()["members"]
    assert onion and all(any(p["crop"] == "onion" for p in m["plots"]) for m in onion)
    none = client.get("/api/members", params={"crop": "none", "limit": 500}).json()["members"]
    assert all(not m["plots"] for m in none)
    by_area = client.get("/api/members", params={"sort": "area", "limit": 20}).json()["members"]
    areas = [sum(p["area_acres"] for p in m["plots"]) for m in by_area]
    assert areas == sorted(areas, reverse=True)
    assert client.get("/api/members", params={"sort": "drop table"}).status_code == 422


def test_alerts_name_an_action():
    for a in client.get("/api/alerts").json():
        assert a["action"] in ("price", "visits", "contracts") and a["kind"] and "params" in a


# ---------------------------------------------------------------- buyer requests
def test_ledger_preview_does_not_save():
    before = client.get("/api/contracts", params={"crop": "tomato"}).json()["contracts"]
    p = client.post("/api/ledger/preview", json={"crop": "tomato", "grade_rule": "A", "volume_t": 60,
                                                 "penalty_per_tonne": 5000}).json()
    assert p["p_all_met_after"] <= p["p_all_met_before"] + 1e-9
    assert p["n_before"] == len([c for c in before if c["kind"] == "firm"])
    assert len(client.get("/api/contracts", params={"crop": "tomato"}).json()["contracts"]) == len(before)


def test_record_request_is_proposed_idempotent_and_only_the_board_signs():
    rid = uuid.uuid4().hex
    body = {"buyer": "Test buyer", "crop": "onion", "grade_rule": "A", "volume_t": 40, "optional_t": 10,
            "price_per_kg": 18, "penalty_per_tonne": 3000, "distress_price_per_kg": 8, "request_id": rid}
    r1 = client.post("/api/requests", json=body).json()
    r2 = client.post("/api/requests", json=body).json()
    assert len(r1["ids"]) == 2 and r2["duplicate"] is True and sorted(r2["ids"]) == sorted(r1["ids"])
    rows = {c["id"]: c for c in client.get("/api/contracts").json()["contracts"]}
    assert {rows[i]["status"] for i in r1["ids"]} == {"proposed"}
    assert {rows[i]["kind"] for i in r1["ids"]} == {"firm", "optional"}
    firm = next(i for i in r1["ids"] if rows[i]["kind"] == "firm")
    assert client.post(f"/api/contracts/{firm}/sign").json()["status"] == "signed"
    assert client.post("/api/contracts/999999/sign").status_code == 404
    for i in r1["ids"]:
        client.delete(f"/api/contracts/{i}")


def test_contract_dates_are_checked():
    r = client.post("/api/requests", json={"buyer": "X buyer", "crop": "tomato", "volume_t": 5, "price_per_kg": 14,
                                           "penalty_per_tonne": 0, "window_start": "2027-02-01",
                                           "window_end": "2027-01-01"})
    assert r.status_code == 400 and "before the start" in r.json()["detail"]["message"]


# ---------------------------------------------------------------- deliveries
def test_delivery_save_duplicate_tap_undo_and_running_total():
    m = _member_with("tomato")
    before = client.get("/api/deliveries/today").json()
    rid = uuid.uuid4().hex
    body = {"member_id": m["member_id"], "kg_a": 300, "kg_b": 120, "kg_c": 30, "request_id": rid,
            "collection_point": "Test point"}
    r = client.post("/api/deliveries", json=body).json()
    assert r["crop"] == "tomato" and r["warnings"] == []
    again = client.post("/api/deliveries", json=body).json()
    assert again["duplicate"] and again["id"] == r["id"]
    now = client.get("/api/deliveries/today").json()
    assert now["t"] == pytest.approx(before["t"] + 0.45) and now["count"] == before["count"] + 1
    at_point = client.get("/api/deliveries/today", params={"collection_point": "Test point"}).json()
    assert at_point["members"] == 1 and at_point["recent"][0]["name"] == m["name"]
    assert client.delete(f"/api/deliveries/{r['id']}").status_code == 200  # Undo
    assert client.get("/api/deliveries/today").json()["t"] == pytest.approx(before["t"])


def test_delivery_plausibility_and_validation_messages():
    m = _member_with("onion")
    r = client.post("/api/deliveries", json={"member_id": m["member_id"], "kg_a": 90_000}).json()
    assert r["warnings"][0]["kind"] == "implausible"
    client.delete(f"/api/deliveries/{r['id']}")
    bad = client.post("/api/deliveries", json={"member_id": m["member_id"], "kg_a": -5})
    assert bad.status_code == 422 and "Grade A kg should be at least 0" in bad.json()["detail"]["message"]
    empty = client.post("/api/deliveries", json={"member_id": m["member_id"]})
    assert empty.status_code == 400 and "at least one grade" in empty.json()["detail"]["message"]


def test_deliveries_count_against_contracts_during_harvest(fresh):
    fresh.update_settings({"demo_date": date(2027, 1, 20)})
    m = fresh.members(limit=500)["members"]
    grower = next(x for x in m if any(p["crop"] == "tomato" for p in x["plots"]))
    # 16 January is inside both windows (A: 10 to 25 Jan, B: 15 Jan to 15 Feb)
    fresh.add_delivery({"member_id": grower["member_id"], "date": date(2027, 1, 16), "kg_a": 2000, "kg_b": 500})
    rows = {c["buyer"]: c for c in fresh.contract_list("tomato")["contracts"]}
    assert rows["Demo buyer A"]["delivered_t"] == pytest.approx(2.0)  # Grade A only, inside its window
    assert rows["Demo buyer B"]["delivered_t"] == pytest.approx(0.5)  # A or B, after A took the Grade A


# ---------------------------------------------------------------- sowing report, visits, location
def test_sowing_report_with_location_pin_and_undo():
    ms = client.get("/api/members", params={"limit": 500}).json()["members"]
    m = next(x for x in ms if not x["plots"])
    village = next(v for v in client.get("/api/villages").json() if v["name"] == m["village"])
    far = {"member_id": m["member_id"], "crop": "onion", "area_acres": 1.5, "sowing_date": "2026-11-10",
           "lat": village["lat"] + 0.3, "lon": village["lon"], "location_source": "gps_form",
           "shc_n": 250, "shc_p": 20, "shc_k": 260, "shc_ph": 7.1, "shc_oc": 0.6}
    r = client.post("/api/plantings", json=far).json()
    assert r["created"] and r["location_source"] == "gps_form"
    assert r["warnings"][0]["kind"] == "far_from_village" and r["warnings"][0]["km"] > 15
    assert client.get(f"/api/members/{m['member_id']}").json()["shc_ph"] == 7.1
    assert client.delete(f"/api/plantings/{r['planting_id']}").status_code == 200
    near = dict(far, lat=None, lon=None, location_source=None)
    r2 = client.post("/api/plantings", json=near).json()
    assert r2["location_source"] == "village_centroid" and r2["warnings"] == []
    client.delete(f"/api/plantings/{r2['planting_id']}")
    small = client.post("/api/plantings", json=dict(near, area_acres=0.01))
    assert small.status_code == 422 and "Area should be at least 0.05" in small.json()["detail"]["message"]


def test_field_visit_saves_and_can_be_undone():
    v = client.get("/api/visits", params={"crop": "tomato"}).json()
    assert v and {"planting_id", "reasons", "village"} <= set(v[0])
    r = client.post("/api/field-visits", json={"planting_id": v[0]["planting_id"], "condition_score": 7,
                                               "grade_a_estimate": 0.5, "notes": "Looks fine"}).json()
    assert r["id"]
    assert client.delete(f"/api/field-visits/{r['id']}").status_code == 200
    g = client.get("/api/ndvi", params={"planting_id": v[0]["planting_id"]}).json()
    assert g["source"] == "simulated" and g["level"] == "village" and len(g["points"]) > 3


def test_whatsapp_location_attaches_to_the_plot():
    m = _member_with("chilli")
    village = next(v for v in client.get("/api/villages").json() if v["name"] == m["village"])
    r = client.post("/api/reports/location", json={"member_id": m["member_id"], "lat": village["lat"] + 0.001,
                                                   "lon": village["lon"]}).json()
    assert r["planting_id"] and r["km_from_village"] < 1
    m2 = next(x for x in client.get("/api/members", params={"q": m["name"]}).json()["members"]
              if x["member_id"] == m["member_id"])
    assert any(p["location_source"] == "whatsapp_pin" for p in m2["plots"])


# ---------------------------------------------------------------- imports
def _upload(kind, filename, text):
    b64 = base64.b64encode(text.encode("utf-8")).decode()
    return client.post(f"/api/imports/{kind}/preview", json={"filename": filename, "content_base64": b64})


def test_templates_download():
    for kind in ("members", "deliveries"):
        csv = client.get(f"/api/templates/{kind}.csv")
        assert csv.status_code == 200 and csv.content.lstrip(b"\xef\xbb\xbf").split(b",")[0] in (b"name", b"date")
        x = client.get(f"/api/templates/{kind}.xlsx")
        assert x.status_code == 200 and x.content[:2] == b"PK"


def test_member_import_with_one_bad_row_and_a_typo_to_confirm():
    total = client.get("/api/members").json()["total"]
    text = ("name,village,phone,irrigation,joined_year\n"
            "Asha T.,Hosahalli,9876543210,drip,2026\n"
            "Mohan R.,Hosahali,9876543211,borewell,2026\n"  # typo: must be confirmed
            "Nobody X.,Atlantis,9876543212,rainfed,2026\n"  # bad: unknown village
            "Short P.,Kodihalli,12345,rainfed,2026\n")  # bad: phone
    p = _upload("members", "m.csv", text).json()
    assert p["counts"] == {"ok": 1, "check": 1, "error": 2}
    typo = next(r for r in p["rows"] if r["status"] == "check")
    assert "Did you mean Hosahalli?" in typo["message"]
    assert any("10 digits" in r["message"] for r in p["rows"])
    c = client.post("/api/imports/commit", json={"token": p["token"], "confirm_rows": [typo["row"]]}).json()
    assert c == {"imported": 2, "skipped": 2, "kind": "members"}
    assert client.get("/api/members").json()["total"] == total + 2
    again = client.post("/api/imports/commit", json={"token": p["token"], "confirm_rows": []})
    assert again.status_code == 404  # a preview can only be committed once


def test_delivery_import_matches_name_and_village():
    m = _member_with("tomato")
    text = ("date,member_id,member_name,village,crop,kg_grade_a,kg_grade_b,kg_grade_c,payment_date\n"
            f"01/12/2026,{m['member_id']},,,tomato,100,50,10,08/12/2026\n"
            f"01/12/2026,,{m['name']},{m['village']},tomato,80,20,0,\n"
            "31/02/2026,,,,tomato,1,1,1,\n")
    p = _upload("deliveries", "d.csv", text).json()
    assert p["counts"]["ok"] == 2 and p["counts"]["error"] == 1
    c = client.post("/api/imports/commit", json={"token": p["token"]}).json()
    assert c["imported"] == 2 and c["skipped"] == 1


# ---------------------------------------------------------------- settings and season
def test_settings_date_drives_the_stage(fresh):
    s = fresh.get_settings()
    assert s["stages"]["tomato"]["current"] == "mid" and s["demo_date"] == "2026-12-06"
    fresh.update_settings({"demo_date": date(2027, 1, 5)})
    assert fresh.current_stage("tomato") == "preharvest"
    fresh.update_settings({"stage_override": {"tomato": "sowing"}})
    assert fresh.current_stage("tomato") == "sowing"
    with pytest.raises(ValueError):
        fresh.update_settings({"demo_date": date(2030, 1, 1)})
    fresh.update_settings({"fpo_prices": {"onion": 19.0}})
    assert fresh.fpo_price("onion") == 19.0


def test_close_season_moves_records_into_history(fresh):
    n_harv = len(fresh.tables["harvests"])
    cur = int((fresh.tables["plantings"]["year"] == 2026).sum())
    r = fresh.close_season()
    assert r["closed"] == 2026 and r["new_year"] == 2027
    assert r["from_simulation"] + r["from_deliveries"] + r["not_delivered"] == cur
    assert len(fresh.tables["harvests"]) == n_harv + cur
    assert fresh.year == 2027 and fresh.today == date(2027, 9, 1)
    with pytest.raises(NoData):
        fresh.home("tomato")
    assert all(c["safe"] is None for c in fresh.crop_tabs())


def test_retrain_status_endpoint():
    st = client.get("/api/retrain").json()
    assert st["state"] in ("idle", "done", "running", "failed")


def test_replay_years_have_computed_tags():
    ys = client.get("/api/replay/years", params={"crop": "tomato"}).json()
    assert len(ys) >= 1
    kinds = {t["kind"] for y in ys for t in y["tags"]}
    assert kinds <= {"price_high", "price_low", "low_delivery", "good_harvest", "poor_harvest"}
