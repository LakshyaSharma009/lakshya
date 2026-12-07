"""Lakshya forecasting engine.

Pipeline for one crop, one season, one stage:
  1. Yield:    LightGBM quantile models give a yield range for every member plot.
               Ranges are conformally calibrated per group (members with/without
               history, complete/incomplete sowing records, with/without a Soil
               Health Card, weighed vs self-reported harvests), so less-known
               plots get honestly wider ranges.
  2. Grade:    LightGBM regressors give each plot's expected Grade A and A+B share.
  3. Delivery: a logistic model gives each member's chance of delivering to the
               FPO, driven by the mandi-vs-FPO price gap, delivery history and
               payment delays.
  4. Combine:  thousands of simulated seasons. A district factor and a village-
               cluster factor (both estimated from past forecast errors, not
               assumed) make nearby farms move together, and the same district
               factor moves the mandi price, so a bad season also pulls more
               members towards side-selling.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.stats import norm
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

from .config import CROPS, FEW_SEASONS, QUANTILES
from .features import (calendar_start, grade_features, n_calendar_weeks, observed_price, season_prices,
                       yield_features)

TAUS = np.array(QUANTILES)
TAU_EXT = np.concatenate([[0.0], TAUS, [1.0]])
LGB_PARAMS = dict(n_estimators=160, learning_rate=0.05, num_leaves=15, min_child_samples=20,
                  subsample=0.9, subsample_freq=1, colsample_bytree=0.9, verbose=-1, n_jobs=2)
MIN_GROUP = 40


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def extend_quantiles(q: np.ndarray) -> np.ndarray:
    """Add tau=0 and tau=1 end points (with a fattened tail) to sorted quantile rows."""
    lo = q[:, 0] - 1.5 * (q[:, 1] - q[:, 0])
    hi = q[:, -1] + 1.5 * (q[:, -1] - q[:, -2])
    return np.column_stack([np.maximum(lo, 0.0), q, hi])


def sample_quantiles(qext: np.ndarray, u: np.ndarray) -> np.ndarray:
    """Inverse-CDF sampling. qext: (n_members, K) knots at TAU_EXT; u: (n_sims, n_members)."""
    j = np.clip(np.searchsorted(TAU_EXT, u, side="right") - 1, 0, len(TAU_EXT) - 2)
    t0, t1 = TAU_EXT[j], TAU_EXT[j + 1]
    cols = np.arange(qext.shape[0])[None, :]
    v0, v1 = qext[cols, j], qext[cols, j + 1]
    w = (u - t0) / (t1 - t0)
    return v0 + w * (v1 - v0)


def pit(qext: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Probability integral transform of outcomes under each row's predicted distribution."""
    out = np.empty(len(y))
    for i in range(len(y)):
        out[i] = np.interp(y[i], qext[i], TAU_EXT)
    return np.clip(out, 0.005, 0.995)


def _group_key(df: pd.DataFrame) -> pd.Series:
    """Mondrian calibration group: history, complete sowing record, soil card missing, self-reported harvest.

    Forecast plots always have reported = 0 (their harvest is what we predict), so the noisy
    self-reported rows are calibrated on their own and can never narrow anyone else's range.
    """
    shc = df["shc_missing"] if "shc_missing" in df else pd.Series(0.0, index=df.index)
    rep = df["reported"] if "reported" in df else pd.Series(0.0, index=df.index)
    return (df["has_history"].astype(int).astype(str) + df["complete"].astype(int).astype(str)
            + shc.fillna(1).astype(int).astype(str) + rep.fillna(0).astype(int).astype(str))


# --------------------------------------------------------------------------- yield
class YieldModel:
    def __init__(self, stage: str):
        self.stage = stage
        self.features = yield_features(stage)
        self.models: list[lgb.LGBMRegressor] = []
        self.adjust: dict[str, np.ndarray] = {}

    def _fit_quantiles(self, X, y):
        return [lgb.LGBMRegressor(objective="quantile", alpha=float(t), **LGB_PARAMS).fit(X, y) for t in TAUS]

    @staticmethod
    def _predict(models, X) -> np.ndarray:
        return np.sort(np.column_stack([m.predict(X) for m in models]), axis=1)

    def fit(self, df: pd.DataFrame) -> pd.DataFrame:
        """Fit and return out-of-fold calibrated quantiles (used for dependence + honesty checks)."""
        X, y = df[self.features], df["ypa_ratio"].to_numpy()
        groups = df["year"].to_numpy()
        oof = np.zeros((len(df), len(TAUS)))
        n_folds = min(4, len(np.unique(groups)))
        for tr, te in GroupKFold(n_splits=n_folds).split(X, y, groups):
            oof[te] = self._predict(self._fit_quantiles(X.iloc[tr], y[tr]), X.iloc[te])
        # Mondrian (per-group) one-sided conformal shifts: P(y <= q_tau + a) = tau
        resid = y[:, None] - oof
        keys = _group_key(df).to_numpy()
        pooled = self._shifts(resid)
        self.adjust = {"*": pooled}
        for k in np.unique(keys):
            m = keys == k
            self.adjust[k] = self._shifts(resid[m]) if m.sum() >= MIN_GROUP else pooled
        cal = self._apply(oof, keys)
        self.models = self._fit_quantiles(X, y)
        out = df[["planting_id", "year", "crop", "cluster_id", "ypa_ratio"]].copy()
        out["reported"] = df["reported"].to_numpy() if "reported" in df else 0.0
        out["u"] = pit(extend_quantiles(cal), y)
        for j, t in enumerate(TAUS):
            out[f"q{t}"] = cal[:, j]
        return out

    @staticmethod
    def _shifts(resid: np.ndarray) -> np.ndarray:
        n = len(resid)
        levels = np.clip(np.ceil((n + 1) * TAUS) / n, 0, 1) if n else TAUS
        levels = np.where(TAUS < 0.5, np.floor((n + 1) * TAUS) / n, levels) if n else levels
        return np.array([np.quantile(resid[:, j], np.clip(levels[j], 0, 1)) for j in range(len(TAUS))])

    def _apply(self, q: np.ndarray, keys: np.ndarray) -> np.ndarray:
        adj = np.vstack([self.adjust.get(k, self.adjust["*"]) for k in keys])
        return np.maximum(np.sort(q + adj, axis=1), 0.0)

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        q = self._predict(self.models, df[self.features])
        return self._apply(q, _group_key(df).to_numpy())


# --------------------------------------------------------------------------- grade
class GradeModel:
    def __init__(self, stage: str):
        self.features = grade_features(stage)

    def fit(self, df: pd.DataFrame, yield_u: pd.DataFrame) -> None:
        d = df[df["share_a"].notna()]
        X = d[self.features]
        groups = d["year"].to_numpy()
        self.models, self.sd, oof_res = {}, {}, {}
        for target in ("share_a", "share_ab"):
            y = d[target].to_numpy()
            oof = np.zeros(len(d))
            for tr, te in GroupKFold(n_splits=min(4, len(np.unique(groups)))).split(X, y, groups):
                m = lgb.LGBMRegressor(**LGB_PARAMS).fit(X.iloc[tr], y[tr])
                oof[te] = m.predict(X.iloc[te])
            self.models[target] = lgb.LGBMRegressor(**LGB_PARAMS).fit(X, y)
            oof_res[target] = y - oof
            self.sd[target] = float(np.std(y - oof))
        # dependence: share of grade error that is season-wide, and its link to the yield season factor
        r = pd.DataFrame({"year": d["year"].to_numpy(), "crop": d["crop"].to_numpy(),
                          "e": oof_res["share_a"] / max(self.sd["share_a"], 1e-6)})
        self.rho_g = _between_share(r, ["year", "crop"])
        yield_u = yield_u[yield_u["reported"] == 0] if "reported" in yield_u else yield_u
        ys = yield_u.assign(z=norm.ppf(yield_u["u"])).groupby(["year", "crop"])["z"].mean()
        gs = r.groupby(["year", "crop"])["e"].mean()
        both = pd.concat([ys, gs], axis=1, keys=["y", "g"]).dropna()
        self.rho_dg = float(np.clip(both["y"].corr(both["g"]), -0.9, 0.9)) if len(both) > 4 else 0.0

    def predict(self, df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
        a = np.clip(self.models["share_a"].predict(df[self.features]), 0.02, 0.98)
        ab = np.clip(self.models["share_ab"].predict(df[self.features]), a, 1.0)
        return a, ab


def _between_share(r: pd.DataFrame, keys: list[str]) -> float:
    """Variance share explained by group means (one-way random effects, bias corrected)."""
    total = r["e"].var()
    g = r.groupby(keys)["e"]
    between = g.mean().var() - (g.var().mean() / g.size().mean())
    return float(np.clip(between / total, 0.0, 0.8)) if total > 0 else 0.0


# --------------------------------------------------------------------------- delivery
DELIV_FEATURES = ["gap_pos", "gap_neg", "hist_deliv", "no_deliv_hist", "last_pay", "tenure_c"]


class DeliveryModel:
    def _design(self, df: pd.DataFrame, gap) -> pd.DataFrame:
        gap = np.asarray(gap, dtype=float)
        X = pd.DataFrame(index=df.index)
        X["gap_pos"] = np.maximum(gap, 0)
        X["gap_neg"] = np.minimum(gap, 0)
        X["no_deliv_hist"] = df["hist_deliv_rate"].isna().astype(float)
        X["hist_deliv"] = df["hist_deliv_rate"].fillna(self.mean_rate)
        X["last_pay"] = df["last_pay"].fillna(self.median_pay)
        X["tenure_c"] = np.minimum(df["tenure"], 8)
        return X[DELIV_FEATURES]

    def fit(self, df: pd.DataFrame, prices: pd.DataFrame) -> None:
        d = df[df["delivered_f"].notna()].merge(prices[["year", "crop", "harvest_price"]], on=["year", "crop"])
        self.mean_rate = float(d["hist_deliv_rate"].mean())
        self.median_pay = float(d["last_pay"].median())
        gap = (d["harvest_price"] - d["fpo_price"]) / d["fpo_price"]
        self.clf = LogisticRegression(C=1.0, max_iter=500).fit(self._design(d, gap), d["delivered_f"].astype(int))
        self.coef = dict(zip(DELIV_FEATURES, self.clf.coef_[0].round(3)))

    def logit_parts(self, df: pd.DataFrame) -> tuple[np.ndarray, float, float]:
        """Return (member-specific intercept, coef on positive gap, coef on negative gap)."""
        X = self._design(df, np.zeros(len(df)))
        base = self.clf.intercept_[0] + X.to_numpy() @ self.clf.coef_[0]
        return base, float(self.clf.coef_[0][0]), float(self.clf.coef_[0][1])


# --------------------------------------------------------------------------- price & timing
class PriceModel:
    """log(harvest price / FPO price) regressed on the latest observed log(mandi / FPO) at the stage."""

    def fit(self, sp: pd.DataFrame, stage: str) -> None:
        d = sp.dropna(subset=[f"price_{stage}"])
        self.stage = stage
        x = np.log(d[f"price_{stage}"] / d["fpo_price"]).to_numpy()
        y = np.log(d["harvest_price"] / d["fpo_price"]).to_numpy()
        A = np.column_stack([np.ones_like(x), x])
        self.beta, *_ = np.linalg.lstsq(A, y, rcond=None)
        res = y - A @ self.beta
        self.sd = float(np.sqrt(np.sum(res ** 2) / max(len(y) - 2, 1)))
        self.resid = pd.DataFrame({"year": d["year"].to_numpy(), "crop": d["crop"].to_numpy(), "r": res})

    def predict(self, observed: float | None, fpo: float) -> tuple[float, float]:
        if observed is None:
            return float(self.beta[0]), self.sd * 1.2
        return float(self.beta[0] + self.beta[1] * np.log(observed / fpo)), self.sd


class TimingModel:
    """Harvest delay (days beyond the crop's normal duration): season-wide part + member part."""

    def fit(self, df: pd.DataFrame, stage: str) -> None:
        d = df.dropna(subset=["harvest_delay"])
        s = d.groupby(["year", "crop"]).agg(delay=("harvest_delay", "mean"), rain=("rain_anom_mid", "mean"))
        self.sd_idio = float((d["harvest_delay"] - d.groupby(["year", "crop"])["harvest_delay"].transform("mean")).std())
        if stage != "sowing" and s["rain"].notna().all():
            A = np.column_stack([np.ones(len(s)), np.maximum(s["rain"].to_numpy(), 0)])
            self.beta, *_ = np.linalg.lstsq(A, s["delay"].to_numpy(), rcond=None)
            res = s["delay"].to_numpy() - A @ self.beta
        else:
            self.beta = np.array([s["delay"].mean(), 0.0])
            res = s["delay"].to_numpy() - self.beta[0]
        self.sd_shared = float(np.sqrt(np.mean(res ** 2)))

    def predict(self, rain_mean: float | None) -> tuple[float, float, float]:
        r = 0.0 if rain_mean is None or np.isnan(rain_mean) else max(rain_mean, 0)
        return float(self.beta[0] + self.beta[1] * r), self.sd_shared, self.sd_idio


# --------------------------------------------------------------------------- forecaster
@dataclass
class Dependence:
    rho_d: float  # season-wide (district) share of yield uncertainty
    rho_c: float  # village-cluster share
    rho_dp: float  # correlation of district yield factor with mandi price surprise
    rho_g: float  # season-wide share of grade uncertainty
    rho_dg: float  # correlation of grade factor with district yield factor


@dataclass
class SimResult:
    crop: str
    year: int
    stage: str
    plots: pd.DataFrame  # one row per plot with member info and point summaries
    produced: np.ndarray  # (S, M) tonnes harvested
    share_a: np.ndarray  # (S, M)
    share_ab: np.ndarray  # (S, M)
    u_deliver: np.ndarray  # (S, M) uniforms for delivery decisions
    z_price: np.ndarray  # (S,) standard normal price shocks (already correlated with yield)
    start_week: np.ndarray  # (S, M) first harvest week index
    deliv_base: np.ndarray  # (M,) member logit intercepts
    gap_coef: tuple[float, float]
    price_mu: float
    price_sd: float
    fpo_price: float
    observed_price: float | None
    n_weeks: int
    calendar_start: pd.Timestamp
    low_confidence: bool
    widen: float = 1.0
    notes: list[str] = field(default_factory=list)
    cache: dict = field(default_factory=dict)

    def weekly(self, topup: float = 0.0, price_mu: float | None = None, price_sd: float | None = None) -> np.ndarray:
        """Delivered tonnes per (sim, week, grade A/B/C) under a price scenario. Common random numbers."""
        key = (round(topup, 3), price_mu, price_sd)
        if key in self.cache:
            return self.cache[key]
        mu = self.price_mu if price_mu is None else price_mu
        sd = self.price_sd if price_sd is None else price_sd
        price = self.fpo_price * np.exp(mu + sd * self.z_price)
        gap = price / (self.fpo_price + topup) - 1.0
        logit = self.deliv_base[None, :] + self.gap_coef[0] * np.maximum(gap, 0)[:, None] \
            + self.gap_coef[1] * np.minimum(gap, 0)[:, None]
        delivered = self.u_deliver < _sigmoid(logit)
        t = self.produced * delivered
        parts = (t * self.share_a, t * (self.share_ab - self.share_a), t * (1 - self.share_ab))
        S, M = self.produced.shape
        spread = CROPS[self.crop].harvest_spread
        out = np.zeros((S, self.n_weeks, 3))
        sim_idx = np.repeat(np.arange(S), M)
        for j, w in enumerate(spread):
            wk = np.clip(self.start_week + j, 0, self.n_weeks - 1).ravel()
            flat = sim_idx * self.n_weeks + wk
            for g, arr in enumerate(parts):
                out[:, :, g] += np.bincount(flat, weights=(arr * w).ravel(),
                                            minlength=S * self.n_weeks).reshape(S, self.n_weeks)
        if len(self.cache) > 6:
            self.cache.clear()
        self.cache[key] = out
        return out

    def delivery_prob(self, topup: float = 0.0, price: float | None = None) -> np.ndarray:
        """Member delivery probability at a given mandi price (default: expected price)."""
        p = price if price is not None else self.fpo_price * np.exp(self.price_mu)
        gap = p / (self.fpo_price + topup) - 1.0
        return _sigmoid(self.deliv_base + self.gap_coef[0] * max(gap, 0) + self.gap_coef[1] * min(gap, 0))


class Forecaster:
    """All models for one stage, trained on a set of completed seasons."""

    def __init__(self, stage: str):
        self.stage = stage

    def fit(self, tables: dict[str, pd.DataFrame], frame: pd.DataFrame, train_years: list[int]) -> "Forecaster":
        # Every completed plot: whether a member delivered is always known to the FPO.
        done = frame[frame["year"].isin(train_years) & frame["delivered_f"].notna()]
        # Only plots with a harvest figure (weighed, or self-reported) can teach the yield model.
        hist = done[done["ypa_ratio"].notna()]
        self.yield_model = YieldModel(self.stage)
        self.oof = self.yield_model.fit(hist)
        self.grade_model = GradeModel(self.stage)
        self.grade_model.fit(hist, self.oof)
        sp = season_prices(tables, done)
        self.delivery_model = DeliveryModel()
        self.delivery_model.fit(done, sp)
        self.price_model = PriceModel()
        self.price_model.fit(sp, self.stage)
        self.timing_model = TimingModel()
        self.timing_model.fit(done, self.stage)
        self.train_years = sorted(set(hist["year"]))
        self.dep = self._dependence()
        return self

    @property
    def few_seasons(self) -> bool:
        return len(getattr(self, "train_years", [])) < FEW_SEASONS

    def _dependence(self) -> Dependence:
        # Only weighed harvests: a self-reported figure carries its own reporting error, which is
        # independent from farm to farm and would make farms look less tied together than they are.
        weighed = self.oof[self.oof["reported"] == 0] if "reported" in self.oof else self.oof
        z = weighed.assign(e=norm.ppf(weighed["u"]))
        rho_d = _between_share(z, ["year", "crop"])
        zc = z.copy()
        zc["e"] = zc["e"] - zc.groupby(["year", "crop"])["e"].transform("mean")
        rho_c = min(_between_share(zc, ["year", "crop", "cluster_id"]) * (1 - rho_d), 0.95 - rho_d)
        season_z = z.groupby(["year", "crop"])["e"].mean()
        pr = self.price_model.resid.set_index(["year", "crop"])["r"]
        both = pd.concat([season_z, pr], axis=1, keys=["z", "p"]).dropna()
        rho_dp = float(np.clip(both["z"].corr(both["p"]), -0.9, 0.9)) if len(both) > 4 else 0.0
        dep = Dependence(rho_d=rho_d, rho_c=max(rho_c, 0.0), rho_dp=rho_dp,
                         rho_g=self.grade_model.rho_g, rho_dg=self.grade_model.rho_dg)
        if self.few_seasons:
            # A handful of seasons cannot pin down how strongly farms move together, and under-estimating
            # it makes the FPO look safer than it is. Use the same conservative floor as for a new crop.
            dep = Dependence(rho_d=max(dep.rho_d, 0.35), rho_c=min(dep.rho_c, 0.95 - max(dep.rho_d, 0.35)),
                             rho_dp=dep.rho_dp, rho_g=max(dep.rho_g, 0.3), rho_dg=dep.rho_dg)
        return dep

    def _latest_price(self, tables, year, crop, asof):
        """Mandi price known at this stage; for a live season, the latest price as of `asof`."""
        if asof is None:
            return observed_price(tables["mandi_prices"], year, crop, self.stage)
        p = tables["mandi_prices"]
        p = p[(p["crop"] == crop) & (p["date"] <= pd.Timestamp(asof)) & (p["date"].dt.year >= year)]
        return float(p.sort_values("date")["price"].iloc[-1]) if len(p) else None

    # ------------------------------------------------------------------ simulate
    def simulate(self, tables: dict[str, pd.DataFrame], target: pd.DataFrame, crop: str, year: int,
                 n_sims: int, seed: int = 0, independent: bool = False, price_asof=None) -> SimResult:
        """Simulate the season for `target` plots (one crop, one year)."""
        spec = CROPS[crop]
        rng = np.random.default_rng(seed)
        plots = target.reset_index(drop=True)
        M, S = len(plots), n_sims
        if M == 0:
            raise ValueError(f"No sowing records for {spec.name.lower()} in {year} yet. "
                             f"Record sowing reports to get a forecast.")
        notes: list[str] = []
        fpo = float(tables["seasons"].query("year == @year and crop == @crop")["fpo_price"].iloc[0])
        known_crop = crop in set(self.oof["crop"])

        if known_crop:
            q = self.yield_model.predict(plots)
            share_a_mu, share_ab_mu = self.grade_model.predict(plots)
            sd_a, sd_ab = self.grade_model.sd["share_a"], self.grade_model.sd["share_ab"]
            dep = self.dep
            observed = self._latest_price(tables, year, crop, price_asof)
            price_mu, price_sd = self.price_model.predict(observed, fpo)
        else:
            # New crop: district-level prior, deliberately wide, flagged low-confidence.
            cv = spec.prior_cv
            ratio = 0.95 * np.exp(norm.ppf(TAUS) * cv - cv ** 2 / 2)
            q = np.tile(ratio, (M, 1))
            share_a_mu, share_ab_mu = np.full(M, 0.45), np.full(M, 0.80)
            sd_a, sd_ab = 0.18, 0.12
            dep = Dependence(rho_d=max(self.dep.rho_d, 0.35), rho_c=self.dep.rho_c, rho_dp=self.dep.rho_dp,
                             rho_g=max(self.dep.rho_g, 0.3), rho_dg=self.dep.rho_dg)
            observed = self._latest_price(tables, year, crop, price_asof)
            price_mu = float(np.log((observed or spec.base_price) / fpo))
            price_sd = spec.price_vol
            notes.append(f"{spec.name} has never been grown by this FPO: using district-level yield norms "
                         f"(+/-{int(cv * 100)}% per plot) and agronomist input. Treat as low confidence and keep "
                         f"the firm promise small.")
        if known_crop and self.few_seasons:
            notes.append(f"Only {len(self.train_years)} past season(s) of records. Ranges are wide on purpose; "
                         f"keep the firm promise small until more seasons are recorded.")
        if independent:
            dep = Dependence(0.0, 0.0, 0.0, 0.0, 0.0)

        base_yield = spec.base_yield_t_per_acre
        area = plots["area_acres"].fillna(plots["area_acres"].median()).to_numpy()
        qext = extend_quantiles(q) * base_yield * area[:, None]

        cl = plots["cluster_id"].to_numpy()
        cl_idx = np.searchsorted(np.unique(cl), cl)
        Zd = rng.standard_normal(S)
        Zc = rng.standard_normal((S, cl_idx.max() + 1))
        E = rng.standard_normal((S, M))
        z = np.sqrt(dep.rho_d) * Zd[:, None] + np.sqrt(dep.rho_c) * Zc[:, cl_idx] \
            + np.sqrt(max(1 - dep.rho_d - dep.rho_c, 0)) * E
        produced = sample_quantiles(qext, norm.cdf(z)).astype(np.float32)
        del z, E

        zg = dep.rho_dg * Zd + np.sqrt(1 - dep.rho_dg ** 2) * rng.standard_normal(S)
        eg = np.sqrt(dep.rho_g) * zg[:, None] + np.sqrt(1 - dep.rho_g) * rng.standard_normal((S, M))
        share_a = np.clip(share_a_mu[None, :] + sd_a * eg, 0.0, 1.0).astype(np.float32)
        share_ab = np.clip(share_ab_mu[None, :] + sd_ab * eg, share_a, 1.0).astype(np.float32)
        del eg

        z_price = dep.rho_dp * Zd + np.sqrt(1 - dep.rho_dp ** 2) * rng.standard_normal(S)

        rain = plots["rain_anom_mid"].mean() if "rain_anom_mid" in plots else None
        mu_d, sd_s, sd_i = self.timing_model.predict(rain)
        if not known_crop:
            sd_s, sd_i = max(sd_s, 7.0), max(sd_i, 5.0)
        sow = plots["sow_day"].fillna(plots["sow_day"].median() if plots["sow_day"].notna().any()
                                      else spec.sow_days / 2).to_numpy()
        delay = mu_d + sd_s * rng.standard_normal(S)[:, None] + sd_i * rng.standard_normal((S, M))
        start_week = np.floor((sow[None, :] + delay + 14) / 7).astype(np.int16)

        deliv_base, c_pos, c_neg = self.delivery_model.logit_parts(plots)

        q50 = q[:, list(TAUS).index(0.5)] * base_yield * area
        info = plots[["planting_id", "member_id", "name", "cluster_id", "area_acres", "has_history",
                      "complete", "shc_missing"]].copy()
        info["yield_q10"] = q[:, list(TAUS).index(0.1)] * base_yield * area
        info["yield_q50"] = q50
        info["yield_q90"] = q[:, list(TAUS).index(0.9)] * base_yield * area
        info["grade_a"] = share_a_mu

        missing = int((~plots["complete"]).sum())
        if missing:
            notes.append(f"{missing} sowing record(s) are incomplete; their ranges are wider until updated.")
        new = int((~plots["has_history"]).sum())
        if new and known_crop:
            notes.append(f"{new} plot(s) belong to members with no past harvest record; they use the average of "
                         f"similar members and carry wider ranges.")

        return SimResult(
            crop=crop, year=year, stage=self.stage, plots=info, produced=produced, share_a=share_a,
            share_ab=share_ab, u_deliver=rng.uniform(size=(S, M)).astype(np.float32), z_price=z_price,
            start_week=start_week, deliv_base=deliv_base, gap_coef=(c_pos, c_neg), price_mu=price_mu,
            price_sd=price_sd, fpo_price=fpo, observed_price=observed, n_weeks=n_calendar_weeks(crop),
            calendar_start=pd.Timestamp(calendar_start(year, crop)), low_confidence=not known_crop, notes=notes,
        )
