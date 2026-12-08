"""Deliveries carry what the member was paid: on the day, later, or from an imported sheet."""
import os
import shutil
from datetime import timedelta
from pathlib import Path

import pytest

from lakshya.db import get_engine
from lakshya.service import Service


@pytest.fixture
def svc(tmp_path, monkeypatch):
    shutil.copy(Path(os.environ["LAKSHYA_ARTIFACTS"]) / "lakshya.db", tmp_path / "pay.db")
    s = Service(get_engine(f"sqlite:///{(tmp_path / 'pay.db').as_posix()}"))
    monkeypatch.setattr(s, "start_retrain", lambda reason="manual": {"state": "skipped"})
    return s


def _planted(s):
    p = s.tables["plantings"]
    row = p[p["year"] == s.year].iloc[0]
    return int(row["member_id"]), row["crop"]


def test_payment_on_the_day_and_later(svc):
    m, crop = _planted(svc)
    day = svc.today
    paid = svc.add_delivery({"member_id": m, "crop": crop, "date": day, "kg_a": 100, "payment_date": day,
                             "payment_amount": 1360, "payment_method": "upi", "payment_ref": " UTR 123 "})
    later = svc.add_delivery({"member_id": m, "crop": crop, "date": day, "kg_b": 50})
    today = svc.deliveries_today(day)
    rows = {r["id"]: r for r in today["recent"]}
    assert rows[paid["id"]]["payment_amount"] == 1360 and rows[paid["id"]]["payment_ref"] == "UTR 123"
    assert rows[later["id"]]["payment_date"] is None and today["unpaid"] >= 1
    out = svc.set_delivery_payment(later["id"], {"payment_date": day, "payment_amount": 400, "payment_method": "cash"})
    assert out["payment_method"] == "cash"
    assert {r["id"]: r for r in svc.deliveries_today(day)["recent"]}[later["id"]]["payment_amount"] == 400


def test_payment_needs_a_sensible_date(svc):
    m, crop = _planted(svc)
    day = svc.today
    with pytest.raises(ValueError, match="payment date"):
        svc.add_delivery({"member_id": m, "crop": crop, "date": day, "kg_a": 10, "payment_amount": 100})
    with pytest.raises(ValueError, match="before the delivery"):
        svc.add_delivery({"member_id": m, "crop": crop, "date": day, "kg_a": 10, "payment_date": day - timedelta(days=1)})
