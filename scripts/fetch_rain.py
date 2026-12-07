"""Download real daily rainfall for the 12 demo village coordinates from the Open-Meteo archive.

    python scripts/fetch_rain.py               # 2012-01-01 .. a week ago
    python scripts/fetch_rain.py --end 2026-11-30

Writes backend/data/real/rain.csv (date, cluster_id, village, lat, lon, precipitation_mm).
Open-Meteo needs no API key: https://open-meteo.com/en/docs/historical-weather-api
The coordinates are the village-cluster centroids in backend/lakshya/synth.py.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
from lakshya.synth import CLUSTERS  # noqa: E402

URL = "https://archive-api.open-meteo.com/v1/archive"
OUT = ROOT / "backend" / "data" / "real" / "rain.csv"


def fetch(lat: float, lon: float, start: date, end: date) -> tuple[list[str], list[float | None]]:
    q = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "start_date": start.isoformat(), "end_date": end.isoformat(),
        "daily": "precipitation_sum", "timezone": "Asia/Kolkata",
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(f"{URL}?{q}", timeout=60) as r:
                d = json.load(r)
            return d["daily"]["time"], d["daily"]["precipitation_sum"]
        except Exception as e:  # network hiccup: back off and retry
            if attempt == 3:
                raise
            print(f"  retry after error: {e}")
            time.sleep(5 * (attempt + 1))
    raise RuntimeError("unreachable")


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2012-01-01")
    ap.add_argument("--end", default=(date.today() - timedelta(days=7)).isoformat())
    a = ap.parse_args(argv)
    start, end = date.fromisoformat(a.start), date.fromisoformat(a.end)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for i, (name, lat, lon) in enumerate(CLUSTERS, start=1):
        days, rain = fetch(lat, lon, start, end)
        rows += [(d, i, name, lat, lon, "" if r is None else r) for d, r in zip(days, rain)]
        print(f"  {name:<14} {len(days)} days")
        time.sleep(1)
    with OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["date", "cluster_id", "village", "lat", "lon", "precipitation_mm"])
        w.writerows(rows)
    meta = {"source": "Open-Meteo historical weather archive (ERA5-based)", "url": URL,
            "variable": "precipitation_sum", "start": start.isoformat(), "end": end.isoformat(),
            "fetched": date.today().isoformat()}
    OUT.with_suffix(".json").write_text(json.dumps(meta, indent=2))
    print(f"wrote {len(rows)} rows -> {OUT}")


if __name__ == "__main__":
    main()
