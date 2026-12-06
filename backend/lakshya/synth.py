"""Synthetic FPO data generator.

Real FPO records are not available for the hackathon, so this module creates a
realistic stand-in: one Farmer Producer Organisation in Karnataka with about
300 members in 12 village clusters, growing tomato and onion every rabi season
from 2012 to 2025, plus the current 2026 season where some members switch to
green chilli (a crop the FPO has never grown).

The generator is built so that the hard parts of the problem are present:
  * shared shocks: a district-wide rain or pest event hits every farm together,
    and some of it is only visible late in the season;
  * small plots: satellite signal exists only at village-cluster level;
  * messy data: some sowing dates are missing, only some plots get field visits;
  * side-selling: members sell outside when the mandi price beats the FPO price,
    and bad seasons (low yield) push mandi prices up;
  * grade is only observed at the collection point, i.e. for delivered produce.

The tables mirror the data sources named in the proposal (member sowing records,
collection-point history, IMD weather, Sentinel-2 crop health, Agmarknet mandi
prices, field visits). Only data that would be known by early December 2026 is
written for the current season.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from .config import CROPS, CURRENT_STAGE, CURRENT_YEAR, FIRST_YEAR

CLUSTERS = [
    ("Hosahalli", 13.21, 77.86), ("Kodihalli", 13.18, 77.92), ("Doddahalli", 13.25, 77.95),
    ("Chikkahalli", 13.15, 77.81), ("Bevinahalli", 13.29, 77.83), ("Hunasehalli", 13.12, 77.97),
    ("Mavinahalli", 13.33, 77.90), ("Nayakanahalli", 13.08, 77.88), ("Kempapura", 13.27, 78.01),
    ("Gollahalli", 13.19, 78.04), ("Thimmasandra", 13.36, 77.97), ("Ramapura", 13.10, 77.79),
]
FIRST_NAMES = [
    "Ramesh", "Lakshmamma", "Manjunath", "Gowramma", "Shivanna", "Nagaraj", "Savitha", "Krishnappa",
    "Muniyappa", "Chandrakala", "Basavaraj", "Yellamma", "Venkatesh", "Shanthamma", "Narayanaswamy",
    "Pushpa", "Hanumanthappa", "Renuka", "Siddaraju", "Kamala", "Prakash", "Jayamma", "Srinivas",
    "Sumitra", "Ravikumar", "Bhagyamma", "Anand", "Rathnamma", "Mahesh", "Parvathamma",
]
INITIALS = list("ABCDGHKLMNPRSTV")
IRRIGATION = {"drip": 0.08, "borewell": 0.0, "rainfed": -0.19}
FARMED_CROPS = ("tomato", "onion")


@dataclass
class SyntheticData:
    tables: dict[str, pd.DataFrame]
    hidden_current: pd.DataFrame  # true outcomes of the current season (never written to the DB)


def _season_start(year: int, crop: str) -> date:
    m, d = CROPS[crop].sow_start
    return date(year, m, d)


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def generate(seed: int = 7) -> SyntheticData:
    rng = np.random.default_rng(seed)
    years = list(range(FIRST_YEAR, CURRENT_YEAR + 1))
    n_clusters = len(CLUSTERS)

    clusters = pd.DataFrame(
        [{"cluster_id": i + 1, "name": n, "lat": lat, "lon": lon} for i, (n, lat, lon) in enumerate(CLUSTERS)]
    )

    # ---- members: ~150 founders, ~10 joining per year, 25 new this season ----
    joins = [FIRST_YEAR] * 150
    for y in years[1:-1]:
        joins += [y] * int(rng.integers(7, 13))
    joins += [CURRENT_YEAR] * 25
    n_members = len(joins)
    members = pd.DataFrame({
        "member_id": np.arange(1, n_members + 1),
        "name": [f"{rng.choice(FIRST_NAMES)} {rng.choice(INITIALS)}." for _ in range(n_members)],
        "cluster_id": rng.integers(1, n_clusters + 1, n_members),
        "joined_year": joins,
        "soil_score": np.round(rng.uniform(0.75, 1.15, n_members), 2),
        "irrigation": rng.choice(list(IRRIGATION), n_members, p=[0.25, 0.45, 0.30]),
        "phone": [f"+91 9{rng.integers(100000000, 999999999)}" for _ in range(n_members)],
    })
    skill = rng.normal(0, 0.12, n_members)  # hidden farming skill
    loyalty = rng.normal(0, 1.0, n_members)  # hidden attachment to the FPO
    crop_pref = rng.uniform(0, 1, n_members)  # who tends to grow tomato vs onion
    pay_style = rng.normal(0, 3, n_members)  # some members get paid slower (remote villages)

    plantings, weather, satellite, visits, harvests, prices, seasons = [], [], [], [], [], [], []
    hidden_rows = []
    planting_id = 0
    member_last_paydelay = np.full(n_members, np.nan)

    for y in years:
        is_current = y == CURRENT_YEAR
        R = rng.normal(0, 1)  # district rain anomaly (z-score)
        r_cluster = 0.8 * R + rng.normal(0, 0.6, n_clusters)
        delay_year = 6 * max(R, 0) + rng.normal(0, 3)
        fpo_paydelay_year = rng.uniform(5, 25)
        grade_year = rng.normal(0, 0.25)
        inflation = 1.05 ** (y - CURRENT_YEAR)

        active = members["joined_year"].to_numpy() <= y
        crops_this_year = list(FARMED_CROPS) + (["chilli"] if is_current else [])
        # crop choice per active member
        u = rng.uniform(0, 1, n_members)
        choice = np.where(u < 0.17, None, np.where(crop_pref + rng.normal(0, 0.15, n_members) > 0.5, "tomato", "onion"))
        if is_current:
            switch = (choice == "tomato") & (rng.uniform(0, 1, n_members) < 0.18)
            choice = np.where(switch, "chilli", choice)

        for crop in crops_this_year:
            spec = CROPS[crop]
            start = _season_start(y, crop)
            # district shock: early part visible mid-season, late part only before harvest
            pest_early = -0.22 if rng.uniform() < 0.08 else 0.0
            pest_late = -0.20 if rng.uniform() < 0.08 else 0.0
            d1 = -0.05 * abs(R) + rng.normal(0, 0.06) + pest_early
            d2 = rng.normal(0, 0.05) + pest_late
            d = d1 + d2
            k_cluster = -0.03 * (np.abs(r_cluster) - abs(R)) + rng.normal(0, 0.06, n_clusters)

            # harvest mandi price: bad seasons push prices up
            log_p = np.log(spec.base_price * inflation) - 1.2 * d + rng.normal(0, spec.price_vol) - spec.price_vol ** 2 / 2
            if is_current and crop == "tomato":
                # Demo scenario: rain damage in neighbouring districts is pushing tomato prices up.
                log_p += 0.32
            harvest_price = float(np.exp(log_p))
            fpo_price = round(spec.fpo_price * inflation, 2)
            seasons.append({"year": y, "crop": crop, "fpo_price": fpo_price, "is_current": is_current,
                            "stage": CURRENT_STAGE.get(crop) if is_current else "complete"})

            # weekly mandi price path (Brownian bridge from sowing to end of harvest)
            n_weeks = (spec.sow_days + spec.duration_days) // 7 + len(spec.harvest_spread) + 3
            p0 = np.log(spec.base_price * inflation) + rng.normal(0, 0.2)
            steps = rng.normal(0, 0.035, n_weeks)
            walk = np.cumsum(steps)
            t = np.arange(1, n_weeks + 1) / n_weeks
            bridge = p0 + walk - t * walk[-1] + t * (log_p - p0)
            if is_current and crop == "tomato":
                w_now = (date(2026, 12, 6) - start).days // 7
                bridge = bridge + 0.035 * np.clip(np.arange(n_weeks) - (w_now - 5), 0, 5)
            for w in range(n_weeks):
                day = start + timedelta(days=7 * w)
                if is_current and day > date(2026, 12, 6):
                    break
                prices.append({"crop": crop, "date": day, "price": round(float(np.exp(bridge[w])), 2)})

            # cluster-level observations (IMD rain, Sentinel-2 NDVI) for mid-season
            obs_mid = (not is_current) or CURRENT_STAGE[crop] in ("mid", "preharvest")
            for c in range(n_clusters):
                if obs_mid:
                    weather.append({"cluster_id": c + 1, "year": y, "crop": crop,
                                    "rain_anom_mid": round(float(r_cluster[c] + rng.normal(0, 0.2)), 3)})
                    ndvi = (d1 + k_cluster[c]) / 0.1 + rng.normal(0, 0.5)
                    satellite.append({"cluster_id": c + 1, "year": y, "crop": crop,
                                      "ndvi_anom_mid": round(float(ndvi), 3)})

            idx = np.where(active & (choice == crop))[0]
            for i in idx:
                planting_id += 1
                area = float(np.clip(np.round(rng.lognormal(np.log(1.2), 0.4), 2), 0.4, 3.0))
                sow_offset = int(rng.integers(0, spec.sow_days))
                sow_date = start + timedelta(days=sow_offset)
                variety = "hybrid" if rng.uniform() < 0.6 else "local"
                c = members.at[i, "cluster_id"] - 1
                log_ratio = (
                    np.log(members.at[i, "soil_score"]) + IRRIGATION[members.at[i, "irrigation"]]
                    + skill[i] - 0.004 * max(sow_offset - 20, 0) + (0.08 if variety == "hybrid" else 0)
                    + d + k_cluster[c] + rng.normal(0, 0.13)
                )
                ypa = spec.base_yield_t_per_acre * float(np.exp(log_ratio))
                harvested = area * ypa
                share_a = float(_sigmoid(spec.grade_a_logit + 2.0 * skill[i] - 0.35 * max(r_cluster[c], 0)
                                         + 3.0 * d2 + grade_year + rng.normal(0, 0.35)))
                share_b = (1 - share_a) * 0.65
                harvest_date = sow_date + timedelta(days=int(round(spec.duration_days + delay_year + rng.normal(0, 4))))
                paydelay = float(np.clip(fpo_paydelay_year + pay_style[i] + rng.normal(0, 2), 2, 45))
                prev_delay = member_last_paydelay[i] if not np.isnan(member_last_paydelay[i]) else fpo_paydelay_year
                gap = (harvest_price - fpo_price) / fpo_price
                p_deliver = _sigmoid(1.8 + 0.8 * loyalty[i] - 4.0 * max(gap, 0) + 0.8 * min(gap, 0)
                                     - 0.05 * (prev_delay - 12))
                delivered = bool(rng.uniform() < p_deliver)

                plantings.append({
                    "planting_id": planting_id, "member_id": i + 1, "year": y, "crop": crop,
                    "area_acres": area,
                    "sowing_date": None if rng.uniform() < 0.06 else sow_date,
                    "variety": variety,
                })
                truth = {"planting_id": planting_id, "harvested_t": harvested, "share_a": share_a,
                         "share_b": share_b, "delivered": delivered, "harvest_date": harvest_date}
                if is_current:
                    hidden_rows.append(truth)
                    continue
                if rng.uniform() < 0.45:  # agronomist pre-harvest visit
                    visits.append({
                        "member_id": i + 1, "year": y, "crop": crop,
                        "condition_score": round(float(np.clip(5 + 10 * (log_ratio + rng.normal(0, 0.07)), 0, 10)), 1),
                        "grade_a_estimate": round(float(np.clip(share_a + rng.normal(0, 0.08), 0, 1)), 2),
                    })
                harvests.append({
                    "planting_id": planting_id, "harvested_t": round(harvested, 3),
                    "harvest_date": harvest_date, "delivered": delivered,
                    "grade_a_t": round(harvested * share_a, 3) if delivered else None,
                    "grade_b_t": round(harvested * share_b, 3) if delivered else None,
                    "grade_c_t": round(harvested * (1 - share_a - share_b), 3) if delivered else None,
                    "payment_delay_days": round(paydelay, 1) if delivered else None,
                })
                if delivered:
                    member_last_paydelay[i] = paydelay

    tables = {
        "clusters": clusters,
        "members": members,
        "seasons": pd.DataFrame(seasons),
        "plantings": pd.DataFrame(plantings),
        "weather": pd.DataFrame(weather),
        "satellite": pd.DataFrame(satellite),
        "field_visits": pd.DataFrame(visits),
        "harvests": pd.DataFrame(harvests),
        "mandi_prices": pd.DataFrame(prices),
    }
    return SyntheticData(tables=tables, hidden_current=pd.DataFrame(hidden_rows))
