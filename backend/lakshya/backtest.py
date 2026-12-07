"""Honesty check: replay past seasons as if they were happening now.

For every past season from BACKTEST_FROM, models are trained only on earlier
seasons, the season is forecast at each stage, and the forecast is compared with
what the FPO actually received. This answers: when Lakshya said "90% safe", was
that volume really met about 90% of the time?

Automatic widening is sequential: the widening factor used for season Y is
learned only from backtests of seasons before Y, so the reported coverage after
widening is itself an honest out-of-sample number.
"""
from __future__ import annotations

import time

import numpy as np
import pandas as pd
from scipy.stats import binom

from .config import BACKTEST_FROM, CURRENT_YEAR, N_SIMS_BACKTEST, STAGES
from .decisions import ContractSpec, contract_volume
from .engine import TAUS, Forecaster

BACKTEST_CROPS = ("tomato", "onion")
MIN_ROWS_FOR_WIDEN = 4


def widen_factor(rows: pd.DataFrame, max_k: float = 2.0) -> float:
    """Widen ranges only when past promises were missed more often than their stated confidence allows.

    For the 90% and 70% levels we count past misses. If that many misses would be
    unlikely (binomial tail probability < 20%) for an honest forecaster, we find
    the smallest stretch factor k that would have brought the miss rate back to
    its stated level. One unlucky season does not trigger widening; a pattern does.
    """
    n = len(rows)
    if n < MIN_ROWS_FOR_WIDEN:
        return 1.0
    med, act = rows["q50"].to_numpy(), rows["actual"].to_numpy()
    ks = [1.0]
    for col, level in (("q10_raw", 0.9), ("q30_raw", 0.7)):
        misses = int((act < rows[col].to_numpy()).sum())
        if misses and binom.sf(misses - 1, n, 1 - level) < 0.2:
            spread = np.maximum(med - rows[col].to_numpy(), 1e-6)
            ks.append(float(np.quantile((med - act) / spread, level)))
    return float(np.clip(max(ks), 1.0, max_k))


MIN_TRAIN_SEASONS = 2  # the models need at least two past seasons to cross-fit


def run(tables: dict[str, pd.DataFrame], frames: dict[str, pd.DataFrame], start_year: int = BACKTEST_FROM,
        log=print, current_year: int = CURRENT_YEAR, progress=None) -> dict:
    rows, member_cov, delivery_cal = [], [], []
    first = int(frames["sowing"]["year"].min())
    start_year = max(start_year, first + MIN_TRAIN_SEASONS)
    years = list(range(start_year, current_year))
    for yi, year in enumerate(years):
        train_years = list(range(first, year))
        for stage in STAGES:
            t0 = time.time()
            frame = frames[stage]
            f = Forecaster(stage).fit(tables, frame, train_years)
            for crop in BACKTEST_CROPS:
                target = frame[(frame["year"] == year) & (frame["crop"] == crop)]
                if target.empty:
                    continue
                sim = f.simulate(tables, target, crop, year, N_SIMS_BACKTEST, seed=year * 10 + STAGES.index(stage))
                x = contract_volume(sim, ContractSpec("A"), widen=False)
                actual = float(target["grade_a_t"].fillna(0).sum())
                q = np.quantile(x, [0.1, 0.3, 0.5, 0.7, 0.9])
                # the naive approach: treat every plot as independent and add them up
                ind = f.simulate(tables, target, crop, year, N_SIMS_BACKTEST, seed=year, independent=True)
                qi = np.quantile(contract_volume(ind, ContractSpec("A"), widen=False), [0.1, 0.3])
                rows.append({"year": year, "crop": crop, "stage": stage, "q10_raw": q[0], "q30_raw": q[1],
                             "q50": q[2], "q70_raw": q[3], "q90_raw": q[4], "actual": actual,
                             "q10_indep": qi[0], "q30_indep": qi[1],
                             "produced_actual": float(target["harvested_t"].sum()),  # weighed, all grades
                             "produced_q50": float(np.median(sim.produced.sum(axis=1)))})
                # plot-level calibration of yield ranges: only harvests the FPO actually weighed
                # (self-reported figures are too noisy to judge a range against; side-sellers have none)
                weighed = target[target["harvested_t"].notna()]
                qp = f.yield_model.predict(weighed.assign(reported=0.0))
                y = weighed["ypa_ratio"].to_numpy()
                for j, tau in enumerate(TAUS):
                    member_cov.append({"stage": stage, "tau": float(tau), "hit": (y <= qp[:, j]).mean(),
                                       "n": len(y), "new": False})
                    new = ~weighed["has_history"].to_numpy()
                    if new.sum():
                        member_cov.append({"stage": stage, "tau": float(tau), "hit": (y[new] <= qp[new, j]).mean(),
                                           "n": int(new.sum()), "new": True})
                # delivery model calibration at the realised harvest price
                real_price = _realised_price(tables, target, year, crop)
                if real_price is not None:
                    p = sim.delivery_prob(price=real_price).mean()
                    delivery_cal.append({"year": year, "crop": crop, "stage": stage, "predicted": float(p),
                                         "actual": float(target["delivered_f"].mean()),
                                         "price_gap": real_price / sim.fpo_price - 1})
            log(f"  backtest {year} {stage:<10} {time.time() - t0:5.1f}s")
            if progress:
                progress((yi * len(STAGES) + STAGES.index(stage) + 1) / (len(years) * len(STAGES)))

    if not rows:
        return {"rows": pd.DataFrame(columns=["year", "crop", "stage", "q10", "q30", "q50", "q70", "q90", "q10_raw",
                                              "q30_raw", "q10_indep", "q30_indep", "widen", "actual",
                                              "produced_actual", "produced_q50"]),
                "final_widen": {s: 1.0 for s in STAGES}, "member_calibration": [], "delivery_calibration": [],
                "summary": [], "seasons_tested": 0}
    bt = pd.DataFrame(rows).sort_values(["stage", "year", "crop"]).reset_index(drop=True)
    # sequential widening: season Y uses only rows from seasons < Y at the same stage
    widen = []
    for _, r in bt.iterrows():
        prior = bt[(bt["stage"] == r["stage"]) & (bt["year"] < r["year"])]
        widen.append(widen_factor(prior))
    bt["widen"] = widen
    for col, raw in (("q10", "q10_raw"), ("q30", "q30_raw"), ("q70", "q70_raw"), ("q90", "q90_raw")):
        bt[col] = np.maximum(bt["q50"] + bt["widen"] * (bt[raw] - bt["q50"]), 0)

    final_widen = {s: widen_factor(bt[bt["stage"] == s]) for s in STAGES}
    mc = pd.DataFrame(member_cov)
    calib = []
    for (stage, new), g in mc.groupby(["stage", "new"]):
        for tau, gg in g.groupby("tau"):
            calib.append({"stage": stage, "new_members": bool(new), "tau": tau,
                          "observed": float(np.average(gg["hit"], weights=gg["n"])), "n": int(gg["n"].sum())})
    return {"rows": bt, "final_widen": final_widen, "member_calibration": calib,
            "delivery_calibration": delivery_cal, "summary": summarize(bt), "seasons_tested": len(years)}


def _realised_price(tables, target, year, crop):
    from .features import harvest_price
    return harvest_price(tables["mandi_prices"], target["harvest_date"].dropna(), year, crop)


def summarize(bt: pd.DataFrame) -> list[dict]:
    out = []
    for stage, g in bt.groupby("stage", sort=False):
        out.append({
            "stage": stage, "n": len(g),
            "hit90_raw": float((g["actual"] >= g["q10_raw"]).mean()),
            "hit70_raw": float((g["actual"] >= g["q30_raw"]).mean()),
            "hit90": float((g["actual"] >= g["q10"]).mean()),
            "hit70": float((g["actual"] >= g["q30"]).mean()),
            "hit90_indep": float((g["actual"] >= g["q10_indep"]).mean()),
            "hit70_indep": float((g["actual"] >= g["q30_indep"]).mean()),
            "within_80": float(((g["actual"] >= g["q10"]) & (g["actual"] <= g["q90"])).mean()),
            "wape_median": float(np.abs(g["q50"] - g["actual"]).sum() / max(g["actual"].sum(), 1e-9)),
            "avg_range_pct": float(((g["q90"] - g["q10"]) / g["q50"]).mean()),
        })
    order = {s: i for i, s in enumerate(STAGES)}
    return sorted(out, key=lambda r: order[r["stage"]])
