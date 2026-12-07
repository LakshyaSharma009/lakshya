"""Build everything from scratch: data -> database -> backtest -> trained models.

    python -m lakshya.seed                       # full run
    python -m lakshya.seed --quick               # fewer backtest seasons (for development)
    python -m lakshya.seed --history-from 2023   # cold start: only 2023 onward on record
    python -m lakshya.seed --real-weather        # real Open-Meteo rainfall drives the simulated yields
"""
from __future__ import annotations

import argparse
import json
import time
from datetime import date, datetime, timedelta

import joblib
from sqlalchemy import delete

from . import backtest
from .config import (ARTIFACT_DIR, BACKTEST_FROM, CURRENT_YEAR, DEFAULT_DEMO_DATE, DEMO_FPO_NAME, REAL_DATA_DIR,
                     STAGES)
from .db import BacktestRow, Contract, Setting, get_engine, make_session_factory, read_tables, reset_and_load
from .engine import Forecaster
from .features import build_frame
from .synth import generate


def build_frames(tables):
    return {s: build_frame(tables, s) for s in STAGES}


def train_all(tables, current_year: int, quick: bool = False, log=print, progress=None) -> tuple[dict, dict]:
    """Backtest (for honest widening) then fit the current-season models on every completed season.

    Returns (bundle for models.joblib, backtest result). `progress(fraction, label)` is optional.
    """
    frames = build_frames(tables)
    prog = progress or (lambda f, label: None)
    prog(0.02, "Preparing data")
    res = backtest.run(tables, frames, start_year=current_year - 3 if quick else BACKTEST_FROM, log=log,
                       current_year=current_year, progress=lambda f: prog(0.02 + 0.78 * f, "Checking past seasons"))
    first = int(frames["sowing"]["year"].min())
    completed = list(range(first, current_year))
    models = {}
    for i, s in enumerate(STAGES):
        prog(0.8 + 0.18 * i / len(STAGES), "Training current-season models")
        models[s] = Forecaster(s).fit(tables, frames[s], completed)
    bundle = {"models": models, "widen": res["final_widen"], "trained_at": datetime.now().isoformat(timespec="seconds"),
              "seasons": completed}
    return bundle, res


def save_training(engine, bundle: dict, res: dict) -> None:
    rows = res["rows"]
    with engine.begin() as conn:
        conn.execute(BacktestRow.__table__.delete())
    if len(rows):
        rows[[c.name for c in BacktestRow.__table__.columns if c.name != "id"]].to_sql(
            "backtest", engine, if_exists="append", index=False)
    meta = {k: v for k, v in res.items() if k != "rows"}
    tmp = ARTIFACT_DIR / "backtest.json.tmp"
    tmp.write_text(json.dumps(meta, indent=2, default=float))
    tmp.replace(ARTIFACT_DIR / "backtest.json")
    tmpm = ARTIFACT_DIR / "models.joblib.tmp"
    joblib.dump(bundle, tmpm, compress=3)
    tmpm.replace(ARTIFACT_DIR / "models.joblib")


def data_sources(sources: dict) -> dict:
    rain_meta = REAL_DATA_DIR / "rain.json"
    out = {}
    for key in ("rainfall", "satellite", "mandi_prices"):
        out[key] = {"status": sources.get(key, "simulated")}
    if out["rainfall"]["status"] == "real" and rain_meta.exists():
        m = json.loads(rain_meta.read_text())
        out["rainfall"].update({"source": "Open-Meteo archive", "updated": m.get("end")})
    return out


def write_settings(engine, values: dict) -> None:
    with make_session_factory(engine)() as s:
        for k, v in values.items():
            s.merge(Setting(key=k, value=json.dumps(v)))
        s.commit()


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="backtest only the last 3 seasons")
    ap.add_argument("--history-from", type=int, default=None, help="keep only seasons from this year (cold start)")
    ap.add_argument("--real-weather", action="store_true", help="use data/real/rain.csv as the rain driver")
    args = ap.parse_args(argv)
    t0 = time.time()
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)

    print("1/5 generating synthetic FPO data ...")
    data = generate(history_from=args.history_from, real_weather=args.real_weather)
    engine = get_engine()
    reset_and_load(engine, data.tables)
    data.hidden_current.to_csv(ARTIFACT_DIR / "hidden_truth_2026.csv", index=False)
    tables = read_tables(engine)
    print(f"    {len(tables['members'])} members, {len(tables['plantings'])} plantings, "
          f"{tables['plantings']['year'].nunique()} seasons")

    print("2/5 running honesty backtest ...")
    bundle, res = train_all(tables, CURRENT_YEAR, quick=args.quick)
    for s in res["summary"]:
        print(f"    {s['stage']:<10} Safe met {s['hit90']:.0%} (raw {s['hit90_raw']:.0%}), "
              f"Balanced met {s['hit70']:.0%} (raw {s['hit70_raw']:.0%}), median error {s['wape_median']:.1%} | "
              f"naive independent sum: Safe met {s['hit90_indep']:.0%}  (n={s['n']})")
    print("3/5 current-season models trained on all completed seasons")
    for s, f in bundle["models"].items():
        d = f.dep
        print(f"    {s:<10} rho_district={d.rho_d:.2f} rho_cluster={d.rho_c:.2f} "
              f"rho_yield_price={d.rho_dp:+.2f} widen={res['final_widen'][s]:.2f}")
    save_training(engine, bundle, res)

    write_settings(engine, {
        "fpo_name": DEMO_FPO_NAME, "demo_mode": True, "current_year": CURRENT_YEAR,
        "demo_date": DEFAULT_DEMO_DATE.isoformat(), "stage_override": {},
        "data_sources": data_sources(data.sources), "history_from": args.history_from,
    })
    seed_contracts(engine)

    print("4/5 storing forecast snapshots (one week ago and today) ...")
    from .service import Service
    svc = Service(engine)
    svc.record_snapshots(DEFAULT_DEMO_DATE - timedelta(days=7))
    svc.record_snapshots(DEFAULT_DEMO_DATE)
    print(f"5/5 done in {time.time() - t0:.0f}s -> {ARTIFACT_DIR}")


DEMO_CONTRACTS = [
    dict(buyer="Demo buyer A", crop="tomato", grade_rule="A", window_start=date(2027, 1, 10),
         window_end=date(2027, 1, 25), volume_t=110, kind="firm", price_per_kg=14.5, penalty_per_tonne=6000,
         distress_price_per_kg=6.0, status="signed"),
    dict(buyer="Demo buyer B", crop="tomato", grade_rule="AB", window_start=date(2027, 1, 15),
         window_end=date(2027, 2, 15), volume_t=160, kind="firm", price_per_kg=13.0, penalty_per_tonne=4000,
         distress_price_per_kg=6.0, status="proposed"),
    dict(buyer="Demo buyer C", crop="onion", grade_rule="A", window_start=None, window_end=None,
         volume_t=260, kind="firm", price_per_kg=18.5, penalty_per_tonne=5000, distress_price_per_kg=8.0,
         status="signed"),
]


def seed_contracts(engine) -> None:
    with make_session_factory(engine)() as s:
        s.execute(delete(Contract))
        for c in DEMO_CONTRACTS:
            s.add(Contract(**c, signed_at=datetime(2026, 11, 20) if c["status"] == "signed" else None))
        s.commit()


if __name__ == "__main__":
    main()
