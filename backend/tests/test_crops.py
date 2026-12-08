"""Crop list: matching what people type, adding a crop without duplicates, and sowing reports for a crop that is
not in the list yet."""
import os
import shutil
from datetime import date
from pathlib import Path

import pytest

from lakshya import crops
from lakshya.db import get_engine
from lakshya.service import Service


@pytest.fixture
def svc(tmp_path, monkeypatch):
    src = Path(os.environ["LAKSHYA_ARTIFACTS"]) / "lakshya.db"
    shutil.copy(src, tmp_path / "crops.db")
    s = Service(get_engine(f"sqlite:///{(tmp_path / 'crops.db').as_posix()}"))
    monkeypatch.setattr(s, "start_retrain", lambda reason="manual": {"state": "skipped"})
    return s


def _member(s):
    return int(s.tables["members"]["member_id"].iloc[0])


NEW_CROP = {"name": "Field bean", "name_kn": "ಅವರೆ", "aliases": ["avare", "avarekalu"], "yield_t_per_acre": 2.0,
            "sow_start": date(2026, 9, 1), "sow_days": 40, "duration_days": 110, "harvest_weeks": 4,
            "mandi_price": 40.0, "fpo_price": 38.0}


def test_typed_names_land_on_one_crop():
    for typed in ("Tomato", "tomatoes", "Tamatoes", "tamatar", "ಟೊಮೆಟೊ", "red tomato", "tomato crop"):
        best = crops.match(typed)[0]
        assert best["key"] == "tomato", typed
    assert crops.match("red tomatoes")[0]["leftover"] == "red"
    assert crops.match("mirchi")[0]["key"] == "chilli"
    assert crops.match("oni")[0] == {**crops.match("oni")[0], "key": "onion", "how": "prefix"}
    assert crops.match("xyzzy") == []


def test_standard_list_offers_crops_by_any_name():
    hit = crops.standard_match("avare")[0]
    assert hit["key"] == "field_bean" and hit["name_kn"] == "ಅವರೆ"
    assert crops.standard_match("corn")[0]["key"] == "maize"


def test_add_crop_then_record_sowing_and_forecast(svc):
    out = svc.add_crop(NEW_CROP)
    key = out["key"]
    assert key == "field_bean" and key in svc.crops
    assert any(c["key"] == key and c["custom"] for c in svc.meta()["crops"])
    for m in svc.tables["members"]["member_id"].iloc[:25]:
        svc.add_planting({"member_id": int(m), "crop": key, "area_acres": 1.5, "sowing_date": None,
                          "variety": "local", "irrigation": "rainfed", "lat": None, "lon": None,
                          "location_source": None})
    home = svc.home(key)
    assert home["low_confidence"] is True and home["levels"]["safe"] > 0
    assert svc.crop_search("avarekalu")["crops"][0]["key"] == key


def test_the_same_crop_cannot_be_added_twice(svc):
    with pytest.raises(ValueError, match="already in the list as Tomato"):
        svc.add_crop({**NEW_CROP, "name": "Tomato", "aliases": []})
    with pytest.raises(ValueError, match="looks like Tomato"):
        svc.add_crop({**NEW_CROP, "name": "Tamatoes", "aliases": []})
    with pytest.raises(ValueError, match="already in the list as Onion"):
        svc.add_crop({**NEW_CROP, "name": "Shallot", "aliases": ["eerulli"]})


def test_waiting_report_is_merged_with_the_variety_note(svc):
    m = _member(svc)
    body = {"member_id": m, "area_acres": 0.5, "sowing_date": None, "variety": "hybrid", "irrigation": None,
            "lat": None, "lon": None, "location_source": None}
    svc.add_crop_request({"name": "Red tamatoes", "planting": body})
    reqs = svc.crop_requests()
    assert len(reqs) == 1 and reqs[0]["suggest"]["key"] == "tomato" and reqs[0]["suggest"]["note"] == "red"
    res = svc.resolve_crop_request(reqs[0]["ids"], "tomato")
    assert res == {"saved": 1, "failed": []}
    p = svc.tables["plantings"]
    row = p[(p["member_id"] == m) & (p["year"] == svc.year) & (p["crop"] == "tomato")].iloc[0]
    assert row["variety_note"] == "red"
    assert svc.crop_requests() == []


def test_new_crop_from_a_request_and_reject(svc):
    m = _member(svc)
    body = {"member_id": m, "area_acres": 1.0, "sowing_date": None, "variety": "local", "irrigation": None,
            "lat": None, "lon": None, "location_source": None}
    svc.add_crop_request({"name": "Avare", "planting": body})
    svc.add_crop_request({"name": "Dragon fruit", "planting": body})
    reqs = {r["name"]: r for r in svc.crop_requests()}
    assert reqs["Avare"]["suggest"] is None and reqs["Avare"]["standard"]["key"] == "field_bean"
    key = svc.add_crop(NEW_CROP)["key"]
    assert svc.resolve_crop_request(reqs["Avare"]["ids"], key)["saved"] == 1
    assert svc.reject_crop_request(reqs["Dragon fruit"]["ids"]) == {"rejected": 1}
    assert svc.crop_requests() == []


def test_extra_names_for_a_built_in_crop(svc):
    svc.update_crop("tomato", {"aliases": ["tamatar", "tomatoes", "nati tomato"]})
    assert "nati tomato" in svc.crops["tomato"].aliases
    with pytest.raises(ValueError, match="already a name of Onion"):
        svc.update_crop("tomato", {"aliases": ["onion"]})
