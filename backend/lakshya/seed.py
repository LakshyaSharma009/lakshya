"""Build everything from scratch: data -> database -> backtest -> trained models.

    python -m lakshya.seed            # full run
    python -m lakshya.seed --quick    # fewer backtest seasons (for development)
"""
from __future__ import annotations

import argparse
import json
import time
from datetime import date

import joblib

from . import backtest
from .config import ARTIFACT_DIR, BACKTEST_FROM, CURRENT_YEAR, STAGES
from .db import BacktestRow, Contract, get_engine, make_session_factory, read_tables, reset_and_load
from .engine import Forecaster
from .features import build_frame
from .synth import generate


def build_frames(tables):
    return {s: build_frame(tables, s) for s in STAGES}


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="backtest only the last 3 seasons")
    args = ap.parse_args(argv)
    t0 = time.time()
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)

    print("1/4 generating synthetic FPO data ...")
    data = generate()
    engine = get_engine()
    reset_and_load(engine, data.tables)
    data.hidden_current.to_csv(ARTIFACT_DIR / "hidden_truth_2026.csv", index=False)
    tables = read_tables(engine)
    frames = build_frames(tables)
    print(f"    {len(tables['members'])} members, {len(tables['plantings'])} plantings, "
          f"{tables['plantings']['year'].nunique()} seasons")

    print("2/4 running honesty backtest ...")
    res = backtest.run(tables, frames, start_year=CURRENT_YEAR - 3 if args.quick else BACKTEST_FROM)
    rows = res["rows"]
    with engine.begin() as conn:
        conn.execute(BacktestRow.__table__.delete())
    rows[[c.name for c in BacktestRow.__table__.columns if c.name != "id"]].to_sql(
        "backtest", engine, if_exists="append", index=False)
    meta = {k: v for k, v in res.items() if k != "rows"}
    (ARTIFACT_DIR / "backtest.json").write_text(json.dumps(meta, indent=2, default=float))
    for s in res["summary"]:
        print(f"    {s['stage']:<10} 90%-safe met {s['hit90']:.0%} (raw {s['hit90_raw']:.0%}), "
              f"70%-safe met {s['hit70']:.0%} (raw {s['hit70_raw']:.0%}), median error {s['wape_median']:.1%} | "
              f"naive independent sum: 90%-safe met {s['hit90_indep']:.0%}")

    print("3/4 training current-season models on all completed seasons ...")
    completed = list(range(int(frames["sowing"]["year"].min()), CURRENT_YEAR))
    models = {s: Forecaster(s).fit(tables, frames[s], completed) for s in STAGES}
    joblib.dump({"models": models, "widen": res["final_widen"]}, ARTIFACT_DIR / "models.joblib", compress=3)
    for s, f in models.items():
        d = f.dep
        print(f"    {s:<10} rho_district={d.rho_d:.2f} rho_cluster={d.rho_c:.2f} "
              f"rho_yield_price={d.rho_dp:+.2f} widen={res['final_widen'][s]:.2f}")

    seed_contracts(engine)
    print(f"4/4 done in {time.time() - t0:.0f}s -> {ARTIFACT_DIR}")


DEMO_CONTRACTS = [
    dict(buyer="Greenleaf Sauces Pvt Ltd", crop="tomato", grade_rule="A", window_start=date(2027, 1, 10),
         window_end=date(2027, 1, 25), volume_t=110, kind="firm", price_per_kg=14.5, penalty_per_tonne=6000,
         status="signed"),
    dict(buyer="Metro Hotels Cooperative", crop="tomato", grade_rule="AB", window_start=date(2027, 1, 15),
         window_end=date(2027, 2, 15), volume_t=160, kind="firm", price_per_kg=13.0, penalty_per_tonne=4000,
         status="proposed"),
    dict(buyer="CityFresh Retail", crop="onion", grade_rule="A", window_start=None, window_end=None,
         volume_t=260, kind="firm", price_per_kg=18.5, penalty_per_tonne=5000, status="signed"),
]


def seed_contracts(engine) -> None:
    with make_session_factory(engine)() as s:
        for c in DEMO_CONTRACTS:
            s.add(Contract(**c))
        s.commit()


if __name__ == "__main__":
    main()
