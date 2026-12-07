"""Download 10-day Sentinel-2 NDVI for each village cluster, and for each plot with a recorded location.

    pip install earthengine-api
    earthengine authenticate                 # once, with a Google account that has Earth Engine access
    python scripts/fetch_ndvi.py --project YOUR_EE_PROJECT --start 2025-10-01 --end 2026-03-31

Writes backend/data/real/ndvi.csv with columns: date, level (village|plot), planting_id, cluster_id, ndvi.
lakshya.realdata.load_real_ndvi reads that file; with it present, the app labels satellite data as real.

NOT RUN in this repository: it needs Earth Engine credentials, which the build machine does not have.
The demo therefore still uses simulated greenness, and the app says so.

Method:
  - Collection COPERNICUS/S2_SR_HARMONIZED (surface reflectance, 10 m).
  - Cloud shadow, cloud and cirrus pixels removed with the scene classification band (SCL classes 3, 8, 9, 10).
  - NDVI = (B8 - B4) / (B8 + B4), median over each 10-day window.
  - Village value: mean over a 2 km buffer around the cluster centroid (a stand-in for the village's fields).
  - Plot value: mean over a 36 m buffer (about 1 acre) around the plot's recorded point, only where the location came from GPS
    (location_source gps_form or whatsapp_pin). Village-centroid plots are skipped: their point is not the field.
  - Windows with no clear pixels are left out rather than filled in.
"""
from __future__ import annotations

import argparse
import csv
import sqlite3
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
from lakshya.synth import CLUSTERS  # noqa: E402

OUT = ROOT / "backend" / "data" / "real" / "ndvi.csv"
DB = ROOT / "backend" / "artifacts" / "lakshya.db"
BAD_SCL = [3, 8, 9, 10]


def windows(start: date, end: date, days: int = 10):
    d = start
    while d < end:
        yield d, min(d + timedelta(days=days), end)
        d += timedelta(days=days)


def gps_plots(year: int) -> list[tuple[int, int, float, float]]:
    """(planting_id, cluster_id, lat, lon) for this season's plots whose location came from GPS."""
    if not DB.exists():
        return []
    con = sqlite3.connect(DB)
    rows = con.execute(
        "SELECT p.planting_id, m.cluster_id, p.lat, p.lon FROM plantings p JOIN members m USING (member_id) "
        "WHERE p.year = ? AND p.lat IS NOT NULL AND p.location_source IN ('gps_form', 'whatsapp_pin')", (year,)
    ).fetchall()
    con.close()
    return rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, help="Google Cloud project registered for Earth Engine")
    ap.add_argument("--start", type=date.fromisoformat, required=True)
    ap.add_argument("--end", type=date.fromisoformat, required=True)
    ap.add_argument("--season", type=int, help="season year whose GPS plots to include (default: year of --start)")
    args = ap.parse_args()

    try:
        import ee
    except ImportError:
        sys.exit("Install the Earth Engine client first: pip install earthengine-api")
    ee.Initialize(project=args.project)

    def ndvi_image(a: date, b: date, region):
        col = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
               .filterBounds(region).filterDate(a.isoformat(), b.isoformat()))
        def prep(img):
            scl = img.select("SCL")
            clear = scl.neq(BAD_SCL[0])
            for c in BAD_SCL[1:]:
                clear = clear.And(scl.neq(c))
            return img.normalizedDifference(["B8", "B4"]).rename("ndvi").updateMask(clear)
        return col.map(prep).median()

    def mean_over(img, geom, scale: int) -> float | None:
        v = img.reduceRegion(ee.Reducer.mean(), geom, scale=scale, maxPixels=1e8).get("ndvi").getInfo()
        return None if v is None else round(float(v), 4)

    # CLUSTERS is a list of (village, lat, lon); cluster ids start at 1 in list order
    targets = [("village", "", i, ee.Geometry.Point([lon, lat]).buffer(2000), 20)
               for i, (_name, lat, lon) in enumerate(CLUSTERS, start=1)]
    targets += [("plot", pid, cid, ee.Geometry.Point([lon, lat]).buffer(36), 10)
                for pid, cid, lat, lon in gps_plots(args.season or args.start.year)]
    area = ee.Geometry.MultiPoint([[lon, lat] for _name, lat, lon in CLUSTERS]).buffer(5000)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    rows = 0
    with OUT.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["date", "level", "planting_id", "cluster_id", "ndvi"])
        for a, b in windows(args.start, args.end):
            img = ndvi_image(a, b, area)
            for level, pid, cid, geom, scale in targets:
                v = mean_over(img, geom, scale)
                if v is not None:
                    w.writerow([a.isoformat(), level, pid, cid, v])
                    rows += 1
            print(f"{a}: done", flush=True)
    print(f"Wrote {rows} rows to {OUT}")


if __name__ == "__main__":
    main()
