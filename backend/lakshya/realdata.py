"""Loaders for real data files dropped into backend/data/real/.

  prices/*.csv   Agmarknet price export (one or more files). Columns used: Arrival Date (or Price Date),
                 Market (or Market Name), Commodity, Modal Price (Rs./Quintal). Divided by 100 for Rs/kg.
  rain.csv       daily rainfall per village from scripts/fetch_rain.py (Open-Meteo archive)
  ndvi.csv       10-day NDVI per plot or village from scripts/fetch_ndvi.py (Sentinel-2, Earth Engine)

Nothing here invents data: if a file is missing the caller keeps the simulated source and labels it so.
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from .config import REAL_DATA_DIR

COMMODITY_TO_CROP = (("green chilli", "chilli"), ("chilli", "chilli"), ("chili", "chilli"),
                     ("tomato", "tomato"), ("onion", "onion"))


def _col(df: pd.DataFrame, *names: str) -> str | None:
    norm = {c.strip().lower().replace(".", "").replace("  ", " "): c for c in df.columns}
    for n in names:
        if n in norm:
            return norm[n]
    for key, c in norm.items():
        if any(key.startswith(n) for n in names):
            return c
    return None


def load_agmarknet(path: Path) -> pd.DataFrame:
    """Parse one Agmarknet CSV export into (crop, date, price Rs/kg, market)."""
    raw = pd.read_csv(path, thousands=",")
    c_date = _col(raw, "arrival date", "price date", "arrival_date", "date")
    c_market = _col(raw, "market", "market name")
    c_comm = _col(raw, "commodity")
    c_modal = _col(raw, "modal price (rs/quintal)", "modal price", "modal_price")
    missing = [n for n, c in (("Arrival Date", c_date), ("Commodity", c_comm), ("Modal Price", c_modal)) if c is None]
    if missing:
        raise ValueError(f"{path.name}: missing column(s) {', '.join(missing)}")

    def crop_of(name: str) -> str | None:
        n = str(name).lower()
        for k, v in COMMODITY_TO_CROP:
            if k in n:
                return v
        return None

    out = pd.DataFrame({
        "crop": raw[c_comm].map(crop_of),
        "date": pd.to_datetime(raw[c_date], dayfirst=True, errors="coerce"),
        "price": pd.to_numeric(raw[c_modal], errors="coerce") / 100.0,
        "market": raw[c_market].astype(str).str.strip() if c_market else "Unknown",
    }).dropna(subset=["crop", "date", "price"])
    return out[out["price"] > 0]


def load_real_prices(root: Path = REAL_DATA_DIR) -> pd.DataFrame:
    files = sorted((root / "prices").glob("*.csv")) if (root / "prices").exists() else []
    frames = [load_agmarknet(f) for f in files]
    if not frames:
        return pd.DataFrame(columns=["crop", "date", "price", "market"])
    d = pd.concat(frames, ignore_index=True)
    return (d.groupby(["crop", "date", "market"], as_index=False)["price"].mean()
             .sort_values(["crop", "date"]).reset_index(drop=True))


def load_real_ndvi(root: Path = REAL_DATA_DIR) -> pd.DataFrame | None:
    """ndvi.csv: date, level (plot|village), planting_id, cluster_id, ndvi. None when absent."""
    path = root / "ndvi.csv"
    if not path.exists():
        return None
    d = pd.read_csv(path, parse_dates=["date"])
    return d.dropna(subset=["ndvi"])


def rain_meta(root: Path = REAL_DATA_DIR) -> dict | None:
    p = root / "rain.json"
    return json.loads(p.read_text()) if p.exists() else None
