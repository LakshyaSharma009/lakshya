"""Synthetic FPO data generator.

Real FPO records are not available for the hackathon, so this module creates a
realistic stand-in: one Farmer Producer Organisation in Karnataka with about
300 members in 12 village clusters, growing tomato and onion every rabi season
from 2012 to 2025, plus the current 2026 season where some members switch to
green chilli (a crop the FPO has never grown).

The generator is built so that the hard parts of the problem are present:
  * shared shocks: a district-wide rain or pest event hits every farm together,
    and some of it is only visible late in the season;
  * messy data: some sowing dates are missing, only some plots get field visits,
    only about half the members have a government Soil Health Card;
  * side-selling: members sell outside when the mandi price beats the FPO price,
    and bad seasons (low yield) push mandi prices up;
  * the FPO only weighs what is delivered. Harvest amounts of members who sold
    elsewhere are never recorded; about 40% of them self-report a rough figure
    (+/-20%) by WhatsApp. Grade is only observed at the collection point.

The hidden truth (every plot's real harvest, soil quality, farming skill and
loyalty) drives the simulation but is never written to the database.

Only data that would be known by the demo date is written for the current season.

Options:
  history_from   drop every season before this year (cold start: a real FPO has 2-3 seasons of records)
  real_weather   use the real Open-Meteo rainfall in data/real/rain.csv as the rain driver
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta

import numpy as np
import pandas as pd

from .config import CROPS, CURRENT_YEAR, DEFAULT_DEMO_DATE, FIRST_YEAR, REAL_DATA_DIR
from .features import stage_date, stage_for_date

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
SHC_FIELDS = ("shc_n", "shc_p", "shc_k", "shc_ph", "shc_oc")
REPORTED_SHARE = 0.40  # share of non-delivering members who self-report a harvest figure
REPORT_NOISE = 0.20  # self-reported figures are off by up to +/-20%


@dataclass
class SyntheticData:
    tables: dict[str, pd.DataFrame]
    hidden_current: pd.DataFrame  # true outcomes of the current season (never written to the DB)
    sources: dict = field(default_factory=dict)


def _season_start(year: int, crop: str) -> date:
    m, d = CROPS[crop].sow_start
    return date(year, m, d)


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


# --------------------------------------------------------------------------- real rainfall
def load_real_rain() -> pd.DataFrame | None:
    path = REAL_DATA_DIR / "rain.csv"
    if not path.exists():
        return None
    d = pd.read_csv(path, parse_dates=["date"])
    return d.dropna(subset=["precipitation_mm"])


def real_rain_anomalies(rain: pd.DataFrame, years: list[int], crops: list[str],
                        clim_years=range(2012, 2026)) -> dict[tuple[int, str], np.ndarray]:
    """Rainfall anomaly (z-score per village) from sowing start to the mid-season date, per year and crop.

    The climatology uses the same calendar window in 2012-2025. When the window is not complete
    yet (the current season), it is cut at the last day with data, and so is the climatology.
    """
    last = rain["date"].max().date()
    piv = rain.pivot_table(index="date", columns="cluster_id", values="precipitation_mm", aggfunc="sum").sort_index()
    out = {}
    for crop in crops:
        for y in years:
            s, e = _season_start(y, crop), stage_date(y, crop, "mid")
            if s > last:
                continue
            e = min(e, last)
            n_days = (e - s).days

            def total(year):
                a = _season_start(year, crop)
                return piv.loc[pd.Timestamp(a): pd.Timestamp(a + timedelta(days=n_days))].sum(min_count=1)

            clim = pd.DataFrame([total(cy) for cy in clim_years if _season_start(cy, crop) + timedelta(days=n_days) <= last])
            x = total(y)
            z = ((x - clim.mean()) / clim.std(ddof=1).replace(0, np.nan)).fillna(0.0)
            out[(y, crop)] = z.reindex(range(1, len(CLUSTERS) + 1)).fillna(0.0).to_numpy()
    return out


# --------------------------------------------------------------------------- generator
def generate(seed: int = 7, history_from: int | None = None, real_weather: bool = False,
             today: date = DEFAULT_DEMO_DATE) -> SyntheticData:
    rng = np.random.default_rng(seed)
    # Everything added in v2 (Soil Health Cards, self-reported harvests, satellite series) draws from a
    # second stream, so the simulated world itself is identical to v1 and only what is observable changes.
    rng2 = np.random.default_rng(seed + 1000)
    years = list(range(FIRST_YEAR, CURRENT_YEAR + 1))
    n_clusters = len(CLUSTERS)
    current_stage = {c: stage_for_date(CURRENT_YEAR, c, today) for c in CROPS}

    rain_real = None
    if real_weather:
        rain = load_real_rain()
        if rain is None:
            raise FileNotFoundError(f"--real-weather needs {REAL_DATA_DIR / 'rain.csv'} (run scripts/fetch_rain.py)")
        rain_real = real_rain_anomalies(rain, years, list(CROPS))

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
    })
    soil = np.round(rng.uniform(0.75, 1.15, n_members), 2)  # hidden soil quality: no FPO knows this number
    members["irrigation"] = rng.choice(list(IRRIGATION), n_members, p=[0.25, 0.45, 0.30])
    members["phone"] = [f"+91 9{rng.integers(100000000, 999999999)}" for _ in range(n_members)]
    # Government Soil Health Card: about half the members have one. Its values are noisy readings
    # related to the hidden soil quality.
    zsoil = (soil - 0.95) / 0.115
    has_card = rng2.uniform(size=n_members) < 0.5
    shc = {
        "shc_n": 240 + 45 * zsoil + rng2.normal(0, 35, n_members),
        "shc_p": 22 + 5 * zsoil + rng2.normal(0, 5, n_members),
        "shc_k": 250 + 50 * zsoil + rng2.normal(0, 45, n_members),
        "shc_ph": 6.9 + rng2.normal(0, 0.45, n_members),
        "shc_oc": 0.55 + 0.12 * zsoil + rng2.normal(0, 0.08, n_members),
    }
    rounding = {"shc_n": 0, "shc_p": 1, "shc_k": 0, "shc_ph": 1, "shc_oc": 2}
    for k, v in shc.items():
        members[k] = np.where(has_card, np.round(np.clip(v, 0.05, None), rounding[k]), np.nan)

    skill = rng.normal(0, 0.12, n_members)  # hidden farming skill
    loyalty = rng.normal(0, 1.0, n_members)  # hidden attachment to the FPO
    crop_pref = rng.uniform(0, 1, n_members)  # who tends to grow tomato vs onion
    pay_style = rng.normal(0, 3, n_members)  # some members get paid slower (remote villages)

    plantings, weather, satellite, visits, harvests, prices, seasons = [], [], [], [], [], [], []
    ndvi_series = []
    hidden_rows = []
    planting_id = 0
    member_last_paydelay = np.full(n_members, np.nan)

    for y in years:
        is_current = y == CURRENT_YEAR
        R = rng.normal(0, 1)  # district rain anomaly (z-score)
        r_cluster = 0.8 * R + rng.normal(0, 0.6, n_clusters)
        delay_noise = rng.normal(0, 3)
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
            Rc, rc = R, r_cluster
            if rain_real is not None and (y, crop) in rain_real:
                rc = rain_real[(y, crop)]
                Rc = float(np.mean(rc))
            delay_year = 6 * max(Rc, 0) + delay_noise
            # district shock: early part visible mid-season, late part only before harvest
            pest_early = -0.22 if rng.uniform() < 0.08 else 0.0
            pest_late = -0.20 if rng.uniform() < 0.08 else 0.0
            d1 = -0.05 * abs(Rc) + rng.normal(0, 0.06) + pest_early
            d2 = rng.normal(0, 0.05) + pest_late
            d = d1 + d2
            k_cluster = -0.03 * (np.abs(rc) - abs(Rc)) + rng.normal(0, 0.06, n_clusters)

            # harvest mandi price: bad seasons push prices up
            log_p = np.log(spec.base_price * inflation) - 1.2 * d + rng.normal(0, spec.price_vol) - spec.price_vol ** 2 / 2
            if is_current and crop == "tomato":
                # Demo scenario: rain damage in neighbouring districts is pushing tomato prices up.
                log_p += 0.32
            harvest_price = float(np.exp(log_p))
            fpo_price = round(spec.fpo_price * inflation, 2)
            seasons.append({"year": y, "crop": crop, "fpo_price": fpo_price, "is_current": is_current,
                            "stage": current_stage[crop] if is_current else "complete"})

            # weekly mandi price path (Brownian bridge from sowing to end of harvest)
            n_weeks = (spec.sow_days + spec.duration_days) // 7 + len(spec.harvest_spread) + 3
            p0 = np.log(spec.base_price * inflation) + rng.normal(0, 0.2)
            steps = rng.normal(0, 0.035, n_weeks)
            walk = np.cumsum(steps)
            t = np.arange(1, n_weeks + 1) / n_weeks
            bridge = p0 + walk - t * walk[-1] + t * (log_p - p0)
            if is_current and crop == "tomato":
                w_now = (DEFAULT_DEMO_DATE - start).days // 7
                bridge = bridge + 0.035 * np.clip(np.arange(n_weeks) - (w_now - 5), 0, 5)
            for w in range(n_weeks):
                day = start + timedelta(days=7 * w)
                if is_current and day > today:
                    break
                prices.append({"crop": crop, "date": day, "price": round(float(np.exp(bridge[w])), 2)})

            # cluster-level observations (rainfall, Sentinel-2 NDVI) for mid-season
            obs_mid = (not is_current) or current_stage[crop] in ("mid", "preharvest")
            for c in range(n_clusters):
                if obs_mid:
                    gauge_noise = rng.normal(0, 0.2)
                    ndvi_noise = rng.normal(0, 0.5)
                    rain_obs = rc[c] if rain_real is not None and (y, crop) in rain_real else rc[c] + gauge_noise
                    weather.append({"cluster_id": c + 1, "year": y, "crop": crop,
                                    "rain_anom_mid": round(float(rain_obs), 3)})
                    ndvi = (d1 + k_cluster[c]) / 0.1 + ndvi_noise
                    satellite.append({"cluster_id": c + 1, "year": y, "crop": crop,
                                      "ndvi_anom_mid": round(float(ndvi), 3)})
                if is_current:
                    # 10-day greenness series for the field-visit screen, up to the demo date
                    days = (min(today, start + timedelta(days=spec.sow_days + spec.duration_days)) - start).days
                    for k in range(0, max(days, 0) + 1, 10):
                        tt = k / (spec.sow_days / 2 + spec.duration_days)
                        base = 0.18 + 0.6 * np.exp(-((tt - 0.75) / 0.32) ** 2)
                        anom = (d1 + k_cluster[c]) * min(tt / 0.5, 1.0)
                        ndvi_series.append({"cluster_id": c + 1, "year": y, "crop": crop,
                                            "date": start + timedelta(days=k),
                                            "ndvi": round(float(np.clip(base * (1 + 1.2 * anom) + rng2.normal(0, 0.02), 0.05, 0.95)), 3)})

            idx = np.where(active & (choice == crop))[0]
            for i in idx:
                planting_id += 1
                area = float(np.clip(np.round(rng.lognormal(np.log(1.2), 0.4), 2), 0.4, 3.0))
                sow_offset = int(rng.integers(0, spec.sow_days))
                sow_date = start + timedelta(days=sow_offset)
                variety = "hybrid" if rng.uniform() < 0.6 else "local"
                c = members.at[i, "cluster_id"] - 1
                log_ratio = (
                    np.log(soil[i]) + IRRIGATION[members.at[i, "irrigation"]]
                    + skill[i] - 0.004 * max(sow_offset - 20, 0) + (0.08 if variety == "hybrid" else 0)
                    + d + k_cluster[c] + rng.normal(0, 0.13)
                )
                ypa = spec.base_yield_t_per_acre * float(np.exp(log_ratio))
                harvested = area * ypa
                share_a = float(_sigmoid(spec.grade_a_logit + 2.0 * skill[i] - 0.35 * max(rc[c], 0)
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
                visit_noise = (rng.normal(0, 0.07), rng.normal(0, 0.08)) if rng.uniform() < 0.45 else None
                if visit_noise is not None:  # agronomist pre-harvest visit
                    visits.append({
                        "member_id": i + 1, "year": y, "crop": crop,
                        "condition_score": round(float(np.clip(5 + 10 * (log_ratio + visit_noise[0]), 0, 10)), 1),
                        "grade_a_estimate": round(float(np.clip(share_a + visit_noise[1], 0, 1)), 2),
                    })
                # What the FPO can actually see: the weighed delivery, or a rough self-report, or nothing.
                reports = (not delivered) and rng2.uniform() < REPORTED_SHARE
                reported = round(harvested * (1 + rng2.uniform(-REPORT_NOISE, REPORT_NOISE)), 3) if reports else None
                harvests.append({
                    "planting_id": planting_id,
                    "harvested_t": round(harvested, 3) if delivered else None,
                    "reported_harvest_t": reported,
                    "harvest_date": harvest_date if (delivered or reports) else None,
                    "delivered": delivered,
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
        "ndvi_series": pd.DataFrame(ndvi_series),
        "field_visits": pd.DataFrame(visits),
        "harvests": pd.DataFrame(harvests),
        "mandi_prices": pd.DataFrame(prices),
    }
    if history_from is not None:
        tables = cut_history(tables, history_from)
    sources = {"rainfall": "real" if rain_real is not None else "simulated", "satellite": "simulated",
               "mandi_prices": "simulated"}
    return SyntheticData(tables=tables, hidden_current=pd.DataFrame(hidden_rows), sources=sources)


def cut_history(tables: dict[str, pd.DataFrame], first_year: int) -> dict[str, pd.DataFrame]:
    """Keep only seasons from `first_year` on: what a young FPO with a few seasons of records would have."""
    t = dict(tables)
    t["plantings"] = t["plantings"][t["plantings"]["year"] >= first_year].reset_index(drop=True)
    keep = set(t["plantings"]["planting_id"])
    t["harvests"] = t["harvests"][t["harvests"]["planting_id"].isin(keep)].reset_index(drop=True)
    for name in ("seasons", "weather", "satellite", "field_visits", "ndvi_series"):
        if len(t[name]):
            t[name] = t[name][t[name]["year"] >= first_year].reset_index(drop=True)
    p = t["mandi_prices"]
    t["mandi_prices"] = p[pd.to_datetime(p["date"]) >= pd.Timestamp(first_year, 6, 1)].reset_index(drop=True)
    return t
