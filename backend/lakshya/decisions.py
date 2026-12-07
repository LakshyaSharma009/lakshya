"""Turn simulated seasons into board-level numbers: promise levels, options in rupees, ledgers."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd

from .config import GRADE_RULES, PROMISE_LEVELS
from .engine import SimResult

GRADE_INDEX = {"A": 0, "B": 1, "C": 2}


@dataclass
class ContractSpec:
    grade_rule: str = "A"
    window_start: date | None = None
    window_end: date | None = None


def window_weights(sim: SimResult, start: date | None, end: date | None) -> np.ndarray:
    """Fraction of each calendar week that falls inside the delivery window."""
    w = np.ones(sim.n_weeks)
    if start is None and end is None:
        return w
    cal = sim.calendar_start
    s = pd.Timestamp(start) if start else cal
    e = pd.Timestamp(end) + pd.Timedelta(days=1) if end else cal + pd.Timedelta(weeks=sim.n_weeks)
    for k in range(sim.n_weeks):
        ws, we = cal + pd.Timedelta(weeks=k), cal + pd.Timedelta(weeks=k + 1)
        overlap = (min(we, e) - max(ws, s)).days
        w[k] = float(np.clip(overlap / 7.0, 0.0, 1.0))
    return w


def contract_volume(sim: SimResult, spec: ContractSpec, weekly: np.ndarray | None = None,
                    widen: bool = True) -> np.ndarray:
    """Tonnes available for a contract in each simulated season (after honesty widening)."""
    W = sim.weekly() if weekly is None else weekly
    g = [GRADE_INDEX[x] for x in GRADE_RULES[spec.grade_rule]]
    ww = window_weights(sim, spec.window_start, spec.window_end)
    x = (W[:, :, g].sum(axis=2) * ww[None, :]).sum(axis=1)
    if widen and sim.widen != 1.0:
        med = np.median(x)
        x = np.maximum(med + sim.widen * (x - med), 0.0)
    return x


def promise_levels(x: np.ndarray) -> dict[str, float]:
    """Safe = the volume met in 9 of 10 simulated seasons (10th percentile); Balanced 7 of 10; Risky 1 of 2."""
    return {k: float(np.quantile(x, 1 - p)) for k, p in PROMISE_LEVELS.items()}


def evaluate_promise(x: np.ndarray, volume: float, price_per_kg: float, penalty_per_tonne: float,
                     distress_price_per_kg: float, firm_volume: float | None = None,
                     mandi_price: np.ndarray | None = None, handling_markup: float = 0.10) -> dict:
    """Shortfall risk and expected rupee outcomes of promising `volume` tonnes.

    `mandi_price` (Rs/kg, one per simulated season, aligned with x) adds the buyer's side of the cost:
    a buyer left short buys the gap at the mandi plus a handling markup, instead of at the contract price.
    """
    firm = volume if firm_volume is None else firm_volume
    short_firm = np.maximum(firm - x, 0.0)
    buyer_cost = None
    if mandi_price is not None:
        extra_per_kg = np.maximum(mandi_price * (1 + handling_markup) - price_per_kg, 0.0)
        buyer_cost = float((short_firm * 1000 * extra_per_kg).mean())
    delivered = np.minimum(x, volume)
    surplus = np.maximum(x - volume, 0.0)
    revenue = delivered * price_per_kg * 1000
    penalty = short_firm * penalty_per_tonne
    surplus_value = surplus * distress_price_per_kg * 1000
    return {
        "volume_t": round(float(volume), 1),
        "firm_t": round(float(firm), 1),
        "p_shortfall": float(np.mean(x < firm)),
        "expected_shortfall_t": float(short_firm.mean()),
        "expected_penalty": float(penalty.mean()),
        "penalty_p90": float(np.quantile(penalty, 0.9)),
        "expected_surplus_t": float(surplus.mean()),
        "expected_distress_loss": float((surplus * (price_per_kg - distress_price_per_kg) * 1000).mean()),
        "expected_revenue": float((revenue + surplus_value - penalty).mean()),
        "buyer_extra_cost": buyer_cost,
    }


def board_options(x: np.ndarray, price_per_kg: float, penalty_per_tonne: float,
                  distress_price_per_kg: float, requested_t: float | None = None,
                  mandi_price: np.ndarray | None = None, handling_markup: float = 0.10) -> list[dict]:
    lv = promise_levels(x)
    safe, bal, risky = (round(lv["safe"]), round(lv["balanced"]), round(lv["risky"]))
    opts = [
        ("safe", "Safe", "Met in 9 of 10 seasons.", safe),
        ("balanced", "Balanced", "Met in 7 of 10 seasons. More volume, some penalty risk.", bal),
        ("risky", "Risky", "Met in 1 of 2 seasons. The most likely harvest.", risky),
    ]
    optional = max(round(lv["balanced"] - lv["safe"]), 0)
    kw = dict(mandi_price=mandi_price, handling_markup=handling_markup)
    out = []
    for key, name, desc, vol in opts:
        r = evaluate_promise(x, vol, price_per_kg, penalty_per_tonne, distress_price_per_kg, **kw)
        out.append({"key": key, "name": name, "description": desc, **r})
    split = evaluate_promise(x, safe + optional, price_per_kg, penalty_per_tonne, distress_price_per_kg,
                             firm_volume=safe, **kw)
    out.append({"key": "split", "name": "Split contract",
                "description": f"{safe} t firm now, plus {optional} t optional, confirmed closer to harvest. "
                               f"No penalty on the optional part.",
                "optional_t": float(optional), **split})
    if requested_t:
        r = evaluate_promise(x, requested_t, price_per_kg, penalty_per_tonne, distress_price_per_kg, **kw)
        out.append({"key": "requested", "name": "Buyer's ask",
                    "description": f"What the buyer asked for: {requested_t:g} t.", **r})
    risk = lambda p: "Low" if p <= 0.15 else ("Medium" if p <= 0.35 else "High")
    for o in out:
        o["risk"] = risk(o["p_shortfall"])
    return out


def distribution_summary(x: np.ndarray, points: int = 201) -> dict:
    qs = np.linspace(0, 1, points)
    hist, edges = np.histogram(x, bins=40)
    return {
        "quantiles": np.round(np.quantile(x, qs), 2).tolist(),
        "histogram": {"counts": hist.tolist(), "edges": np.round(edges, 2).tolist()},
        "mean": float(x.mean()),
    }


def weekly_bands(sim: SimResult, grade_rule: str = "A") -> list[dict]:
    W = sim.weekly()
    g = [GRADE_INDEX[x] for x in GRADE_RULES[grade_rule]]
    per = W[:, :, g].sum(axis=2)
    if sim.widen != 1.0:
        med = np.median(per, axis=0, keepdims=True)
        per = np.maximum(med + sim.widen * (per - med), 0)
    out = []
    for k in range(sim.n_weeks):
        col = per[:, k]
        start = sim.calendar_start + pd.Timedelta(weeks=k)
        out.append({"week": k, "start": start.date().isoformat(),
                    "q10": float(np.quantile(col, 0.1)), "q50": float(np.quantile(col, 0.5)),
                    "q90": float(np.quantile(col, 0.9)), "mean": float(col.mean())})
    return out


def ledger(sim: SimResult, contracts: list[dict]) -> dict:
    """Jointly evaluate several contracts on the same harvest.

    Each simulated season allocates delivered tonnes week by week: strict-grade
    contracts (Grade A only) first, then contracts that accept A or B. The same
    tonne can never be counted twice.
    """
    W = sim.weekly().copy()
    S = W.shape[0]
    order = sorted(range(len(contracts)), key=lambda i: (contracts[i]["grade_rule"] != "A", i))
    met = np.zeros((S, len(contracts)), dtype=bool)
    short = np.zeros((S, len(contracts)))
    for i in order:
        c = contracts[i]
        ww = window_weights(sim, c.get("window_start"), c.get("window_end"))
        need = np.full(S, float(c["volume_t"]))
        for g in [GRADE_INDEX[x] for x in GRADE_RULES[c["grade_rule"]]]:
            avail = W[:, :, g] * ww[None, :]
            tot = avail.sum(axis=1)
            take = np.minimum(need, tot)
            frac = np.divide(take, tot, out=np.zeros_like(tot), where=tot > 0)
            W[:, :, g] -= avail * frac[:, None]
            need -= take
        short[:, i] = need
        met[:, i] = need <= 1e-6
    rows = []
    for i, c in enumerate(contracts):
        rows.append({**{k: (v.isoformat() if isinstance(v, date) else v) for k, v in c.items()},
                     "p_met": float(met[:, i].mean()),
                     "expected_shortfall_t": float(short[:, i].mean()),
                     "expected_penalty": float((short[:, i] * c["penalty_per_tonne"]).mean())})
    remaining_a = W[:, :, 0].sum(axis=1)
    remaining_ab = W[:, :, :2].sum(axis=(1, 2))
    return {
        "contracts": rows,
        "p_all_met": float(met.all(axis=1).mean()) if contracts else 1.0,
        "total_committed_t": float(sum(c["volume_t"] for c in contracts)),
        "headroom": {"A": promise_levels(remaining_a), "AB": promise_levels(remaining_ab)},
    }


def topup_table(sim: SimResult, spec: ContractSpec, mandi_price: float | None, topups=(0, 0.5, 1, 1.5, 2, 3)):
    """What a small price top-up for members does to safe volume, and what it costs."""
    rows = []
    mu, sd = (None, None)
    if mandi_price is not None:
        mu, sd = float(np.log(mandi_price / sim.fpo_price)), 0.08
    base_x = None
    for t in topups:
        W = sim.weekly(topup=t, price_mu=mu, price_sd=sd)
        x = contract_volume(sim, spec, weekly=W)
        delivered_total = W.sum(axis=(1, 2))
        lv = promise_levels(x)
        if base_x is None:
            base_x = lv
        p_mean = float(sim.delivery_prob(topup=t, price=mandi_price).mean())
        rows.append({
            "topup_per_kg": t,
            "safe_t": lv["safe"], "balanced_t": lv["balanced"], "risky_t": lv["risky"],
            "gain_safe_t": lv["safe"] - base_x["safe"],
            "avg_delivery_prob": p_mean,
            "expected_cost": float((delivered_total * t * 1000).mean()),
        })
    return rows
