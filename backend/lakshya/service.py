"""Application service: loads data and models once, caches simulations, answers API questions."""
from __future__ import annotations

import json
import threading
from datetime import date

import joblib
import numpy as np
import pandas as pd
from sqlalchemy import select

from . import reports
from .config import (ARTIFACT_DIR, CROPS, CURRENT_STAGE, CURRENT_YEAR, N_SIMS, STAGE_LABELS, STAGES,
                     ContractTerms)
from .db import BacktestRow, Contract, FieldReport, Planting, get_engine, make_session_factory, read_tables
from .decisions import (ContractSpec, board_options, contract_volume, distribution_summary, ledger,
                        promise_levels, topup_table, weekly_bands)
from .engine import SimResult
from .features import build_frame, calendar_start, season_start, stage_date

TODAY = date(2026, 12, 6)
FPO_NAME = "Hosahalli Raitha Farmer Producer Company"
STAGE_INFO = {
    "sowing": ["Member sowing records (crop, area, date, variety)", "Members' past harvests and deliveries",
               "Mandi price at sowing"],
    "mid": ["IMD rainfall for each village cluster", "Sentinel-2 crop health (NDVI) per village cluster",
            "Latest mandi price"],
    "preharvest": ["Agronomist field checks on sample plots", "Grade estimates from sample photos",
                   "Mandi price two weeks before harvest"],
}


def _iso(d) -> str | None:
    return d.isoformat() if d is not None else None


class Service:
    def __init__(self, engine=None):
        self.engine = engine or get_engine()
        self.Session = make_session_factory(self.engine)
        bundle = joblib.load(ARTIFACT_DIR / "models.joblib")
        self.models = bundle["models"]
        self.widen = bundle["widen"]
        self.backtest_meta = json.loads((ARTIFACT_DIR / "backtest.json").read_text())
        with self.engine.connect() as c:
            self.backtest = pd.read_sql_table("backtest", c)
        self._lock = threading.Lock()
        self.reload()

    # ------------------------------------------------------------------ data
    def reload(self) -> None:
        with self._lock:
            self.tables = read_tables(self.engine)
            self.frames: dict[str, pd.DataFrame] = {}
            self.sims: dict[tuple, SimResult] = {}

    def frame(self, stage: str) -> pd.DataFrame:
        if stage not in self.frames:
            self.frames[stage] = build_frame(self.tables, stage)
        return self.frames[stage]

    def available_stages(self, crop: str) -> list[str]:
        return list(STAGES[: STAGES.index(CURRENT_STAGE[crop]) + 1])

    def _check(self, crop: str, stage: str | None) -> str:
        if crop not in CROPS:
            raise ValueError(f"Unknown crop '{crop}'")
        stage = stage or CURRENT_STAGE[crop]
        if stage not in self.available_stages(crop):
            raise ValueError(f"{STAGE_LABELS[stage]} data is not available yet for {crop}")
        return stage

    def sim(self, crop: str, stage: str | None = None) -> SimResult:
        stage = self._check(crop, stage)
        key = (crop, stage)
        with self._lock:
            if key not in self.sims:
                f = self.frame(stage)
                target = f[(f["year"] == CURRENT_YEAR) & (f["crop"] == crop)]
                s = self.models[stage].simulate(self.tables, target, crop, CURRENT_YEAR, N_SIMS,
                                                seed=STAGES.index(stage) + 101, price_asof=TODAY)
                s.widen = float(self.widen.get(stage, 1.0))
                self.sims[key] = s
            return self.sims[key]

    def fpo_price(self, crop: str, year: int = CURRENT_YEAR) -> float:
        s = self.tables["seasons"]
        return float(s[(s["year"] == year) & (s["crop"] == crop)]["fpo_price"].iloc[0])

    # ------------------------------------------------------------------ meta
    def meta(self) -> dict:
        p = self.tables["plantings"]
        cur = p[p["year"] == CURRENT_YEAR]
        crops = []
        for k, spec in CROPS.items():
            c = cur[cur["crop"] == k]
            crops.append({
                "key": k, "name": spec.name, "name_kn": spec.name_kn, "current_stage": CURRENT_STAGE[k],
                "stages": self.available_stages(k), "plots": int(len(c)), "members": int(c["member_id"].nunique()),
                "area_acres": float(c["area_acres"].sum()), "fpo_price": self.fpo_price(k),
                "has_history": spec.has_history,
                "season_start": season_start(CURRENT_YEAR, k).isoformat(),
                "calendar_start": calendar_start(CURRENT_YEAR, k).isoformat(),
                "stage_dates": {s: stage_date(CURRENT_YEAR, k, s).isoformat() for s in STAGES},
            })
        m = self.tables["members"]
        return {
            "fpo": FPO_NAME, "today": TODAY.isoformat(), "year": CURRENT_YEAR,
            "members": int((m["joined_year"] <= CURRENT_YEAR).sum()),
            "new_members": int((m["joined_year"] == CURRENT_YEAR).sum()),
            "clusters": self.tables["clusters"].to_dict("records"),
            "crops": crops, "stages": [{"key": s, "label": STAGE_LABELS[s], "sources": STAGE_INFO[s]} for s in STAGES],
            "seasons_of_history": int(self.tables["harvests"].merge(self.tables["plantings"])["year"].nunique()),
            "sims": N_SIMS,
        }

    # ------------------------------------------------------------------ forecast
    def forecast(self, crop: str, stage: str | None, spec: ContractSpec) -> dict:
        sim = self.sim(crop, stage)
        x = contract_volume(sim, spec)
        produced = sim.produced.sum(axis=1)
        fan = []
        for s in self.available_stages(crop):
            xs = contract_volume(self.sim(crop, s), spec)
            fan.append({"stage": s, "label": STAGE_LABELS[s], **{f"q{int(q*100)}": float(np.quantile(xs, q))
                                                                for q in (0.05, 0.1, 0.3, 0.5, 0.7, 0.9, 0.95)}})
        exp_price = sim.fpo_price * float(np.exp(sim.price_mu + sim.price_sd ** 2 / 2))
        dp = sim.delivery_prob()
        return {
            "crop": crop, "stage": sim.stage, "stage_label": STAGE_LABELS[sim.stage],
            "grade_rule": spec.grade_rule, "window": [_iso(spec.window_start), _iso(spec.window_end)],
            "levels": promise_levels(x), "distribution": distribution_summary(x),
            "fan": fan, "weekly": weekly_bands(sim, spec.grade_rule),
            "produced": {"q10": float(np.quantile(produced, 0.1)), "q50": float(np.median(produced)),
                         "q90": float(np.quantile(produced, 0.9))},
            "grade_a_share": float(sim.plots["grade_a"].mean()),
            "grade_share": float((sim.produced * (sim.share_a if spec.grade_rule == "A" else sim.share_ab)).sum()
                                 / sim.produced.sum()),
            "delivery": {"avg_prob": float(dp.mean()), "historical": self._hist_delivery(crop)},
            "price": {"fpo": sim.fpo_price, "observed": sim.observed_price, "expected_harvest": exp_price,
                      "range": [sim.fpo_price * float(np.exp(sim.price_mu - 1.2816 * sim.price_sd)),
                                sim.fpo_price * float(np.exp(sim.price_mu + 1.2816 * sim.price_sd))]},
            "low_confidence": sim.low_confidence, "widen": sim.widen, "notes": sim.notes,
            "plots": int(len(sim.plots)), "area_acres": float(sim.plots["area_acres"].sum()),
            "dependence": self.models[sim.stage].dep.__dict__,
            "sims": int(sim.produced.shape[0]),
        }

    def _hist_delivery(self, crop: str) -> float | None:
        h = self.tables["harvests"].merge(self.tables["plantings"], on="planting_id")
        h = h[h["crop"] == crop]
        return float(h["delivered"].mean()) if len(h) else None

    def advisor(self, crop: str, stage: str | None, spec: ContractSpec, terms: ContractTerms,
                requested: float | None) -> dict:
        sim = self.sim(crop, stage)
        x = contract_volume(sim, spec)
        return {
            "crop": crop, "stage": sim.stage, "levels": promise_levels(x),
            "options": board_options(x, terms.price_per_kg, terms.penalty_per_tonne, terms.distress_price_per_kg,
                                     requested),
            "distribution": distribution_summary(x, points=401),
            "terms": terms.__dict__, "low_confidence": sim.low_confidence, "notes": sim.notes,
        }

    def whatif(self, crop: str, stage: str | None, spec: ContractSpec, mandi_price: float | None) -> dict:
        sim = self.sim(crop, stage)
        return {"crop": crop, "stage": sim.stage, "fpo_price": sim.fpo_price, "mandi_price": mandi_price,
                "rows": topup_table(sim, spec, mandi_price)}

    def visit_list(self, crop: str, stage: str | None = None, n: int = 12) -> list[dict]:
        sim = self.sim(crop, stage)
        sd = sim.produced.std(axis=0)
        plots = sim.plots.assign(spread_t=sd).sort_values("spread_t", ascending=False).head(n)
        cl = self.tables["clusters"].set_index("cluster_id")["name"]
        out = []
        for _, r in plots.iterrows():
            reason = []
            if not r["has_history"]:
                reason.append("new member, no past harvest record")
            if not r["complete"]:
                reason.append("sowing record incomplete")
            if r["area_acres"] >= 2:
                reason.append("large plot")
            if not reason:
                reason.append("wide yield range")
            out.append({"member_id": int(r["member_id"]), "name": r["name"], "cluster": cl[r["cluster_id"]],
                        "area_acres": float(r["area_acres"]), "yield_q10": float(r["yield_q10"]),
                        "yield_q50": float(r["yield_q50"]), "yield_q90": float(r["yield_q90"]),
                        "spread_t": float(r["spread_t"]), "reason": ", ".join(reason)})
        return out

    def prices(self, crop: str) -> list[dict]:
        p = self.tables["mandi_prices"]
        p = p[(p["crop"] == crop) & (p["date"] >= pd.Timestamp(CURRENT_YEAR - 2, 6, 1))].sort_values("date")
        s = self.tables["seasons"].set_index(["year", "crop"])["fpo_price"]
        out = []
        for _, r in p.iterrows():
            yr = r["date"].year if r["date"].month >= 6 else r["date"].year - 1
            out.append({"date": r["date"].date().isoformat(), "price": float(r["price"]),
                        "fpo": float(s.get((yr, crop), np.nan))})
        return out

    # ------------------------------------------------------------------ alerts
    def alerts(self) -> list[dict]:
        out = []
        for crop, spec in CROPS.items():
            sim = self.sim(crop)
            name = spec.name
            if sim.observed_price:
                gap = sim.observed_price / sim.fpo_price - 1
                p_now = float(sim.delivery_prob(price=sim.observed_price).mean())
                p_par = float(sim.delivery_prob(price=sim.fpo_price).mean())
                if gap > 0.12:
                    out.append({"crop": crop, "severity": "high" if gap > 0.25 else "medium", "kind": "side_selling",
                                "title": f"{name}: mandi price {gap:+.0%} above FPO price",
                                "body": f"Mandi ₹{sim.observed_price:.1f}/kg vs FPO ₹{sim.fpo_price:.1f}/kg. "
                                        f"If this holds, expected delivery falls to {p_now:.0%} of members "
                                        f"(from {p_par:.0%} at price parity). Consider a small price top-up.",
                                "action": "whatif"})
            if sim.low_confidence:
                out.append({"crop": crop, "severity": "medium", "kind": "low_confidence",
                            "title": f"{name}: new crop, low-confidence forecast",
                            "body": sim.notes[0], "action": "advisor"})
            inc = int((~sim.plots["complete"]).sum())
            if inc:
                out.append({"crop": crop, "severity": "low", "kind": "data_quality",
                            "title": f"{name}: {inc} incomplete sowing record(s)",
                            "body": "Missing sowing dates make ranges wider. Ask members to send their sowing "
                                    "date on WhatsApp.", "action": "visits"})
            new = int((~sim.plots["has_history"]).sum())
            if new and not sim.low_confidence:
                out.append({"crop": crop, "severity": "low", "kind": "new_members",
                            "title": f"{name}: {new} plot(s) from members with no track record",
                            "body": "They use the average of similar nearby members and carry wider ranges.",
                            "action": "visits"})
            led = self.ledger(crop)
            if led["contracts"] and led["p_all_met"] < 0.85:
                out.append({"crop": crop, "severity": "high", "kind": "overcommitted",
                            "title": f"{name}: contracts at risk",
                            "body": f"Only {led['p_all_met']:.0%} chance of meeting every {name.lower()} contract "
                                    f"({led['total_committed_t']:.0f} t committed).", "action": "contracts"})
            if "rain_anom_mid" in self.frame(sim.stage):
                f = self.frame(sim.stage)
                rain = f[(f["year"] == CURRENT_YEAR) & (f["crop"] == crop)]["rain_anom_mid"].mean()
                if pd.notna(rain) and rain > 0.8:
                    out.append({"crop": crop, "severity": "medium", "kind": "delay",
                                "title": f"{name}: heavy rain, harvest may slip",
                                "body": f"Rainfall is {rain:.1f} SD above normal. The weekly forecast already "
                                        f"shifts deliveries later; check contract windows.", "action": "outlook"})
        order = {"high": 0, "medium": 1, "low": 2}
        return sorted(out, key=lambda a: order[a["severity"]])

    # ------------------------------------------------------------------ backtest / trust
    def honesty(self) -> dict:
        bt = self.backtest
        return {
            "summary": self.backtest_meta["summary"], "final_widen": self.backtest_meta["final_widen"],
            "member_calibration": self.backtest_meta["member_calibration"],
            "delivery_calibration": self.backtest_meta["delivery_calibration"],
            "rows": bt.drop(columns=["id"]).to_dict("records"),
        }

    def replay(self, crop: str, year: int) -> dict:
        bt = self.backtest[(self.backtest["crop"] == crop) & (self.backtest["year"] == year)]
        if bt.empty:
            raise ValueError("No backtest for that season")
        stages = []
        for s in STAGES:
            r = bt[bt["stage"] == s].iloc[0]
            stages.append({"stage": s, "label": STAGE_LABELS[s], "sources": STAGE_INFO[s],
                           "date": stage_date(year, crop, s).isoformat(),
                           **{k: float(r[k]) for k in ("q10", "q30", "q50", "q70", "q90", "q10_raw", "q10_indep",
                                                       "widen")}})
        actual = float(bt["actual"].iloc[0])
        sp = self.tables["seasons"]
        f = self.frame("mid")
        season = f[(f["year"] == year) & (f["crop"] == crop)]
        return {"crop": crop, "year": year, "actual": actual, "stages": stages,
                "produced_actual": float(bt["produced_actual"].iloc[0]),
                "delivered_share": float(season["delivered_f"].mean()),
                "fpo_price": float(sp[(sp["year"] == year) & (sp["crop"] == crop)]["fpo_price"].iloc[0]),
                "members": int(season["member_id"].nunique()),
                "years": sorted(self.backtest["year"].unique().tolist())}

    def trust(self, stage: str = "mid") -> dict:
        bt = self.backtest[self.backtest["stage"] == stage].sort_values(["year", "crop"])
        rows = [{"year": int(r.year), "crop": r.crop, "promised_90": float(r.q10), "likely": float(r.q50),
                 "actual": float(r.actual), "met": bool(r.actual >= r.q10),
                 "within_range": bool(r.q10 <= r.actual <= r.q90)} for r in bt.itertuples()]
        met = sum(r["met"] for r in rows)
        return {"fpo": FPO_NAME, "stage": stage, "stage_label": STAGE_LABELS[stage], "rows": rows,
                "met": met, "n": len(rows), "hit_rate": met / len(rows) if rows else None,
                "total_promised": sum(r["promised_90"] for r in rows),
                "total_delivered": sum(r["actual"] for r in rows),
                "generated": TODAY.isoformat()}

    # ------------------------------------------------------------------ contracts
    def contracts(self, crop: str | None = None) -> list[dict]:
        with self.Session() as s:
            q = select(Contract)
            if crop:
                q = q.where(Contract.crop == crop)
            rows = s.scalars(q.order_by(Contract.id)).all()
            return [{"id": c.id, "buyer": c.buyer, "crop": c.crop, "grade_rule": c.grade_rule,
                     "window_start": c.window_start, "window_end": c.window_end, "volume_t": c.volume_t,
                     "kind": c.kind, "price_per_kg": c.price_per_kg, "penalty_per_tonne": c.penalty_per_tonne,
                     "status": c.status} for c in rows]

    def add_contract(self, data: dict) -> dict:
        if data["crop"] not in CROPS:
            raise ValueError("Unknown crop")
        with self.Session() as s:
            c = Contract(**data)
            s.add(c)
            s.commit()
            return {"id": c.id}

    def delete_contract(self, cid: int) -> None:
        with self.Session() as s:
            c = s.get(Contract, cid)
            if c:
                s.delete(c)
                s.commit()

    def ledger(self, crop: str) -> dict:
        firm = [c for c in self.contracts(crop) if c["kind"] == "firm"]
        sim = self.sim(crop)
        res = ledger(sim, firm)
        res["crop"] = crop
        res["stage"] = sim.stage
        return res

    # ------------------------------------------------------------------ farmer reports
    def members(self, q: str | None = None, limit: int = 40) -> list[dict]:
        m = self.tables["members"].merge(self.tables["clusters"][["cluster_id", "name"]].rename(
            columns={"name": "cluster"}), on="cluster_id")
        p = self.tables["plantings"]
        cur = p[p["year"] == CURRENT_YEAR].set_index("member_id")
        if q:
            m = m[m["name"].str.contains(q, case=False)]
        out = []
        for _, r in m.head(limit).iterrows():
            plot = cur.loc[r["member_id"]] if r["member_id"] in cur.index else None
            out.append({"member_id": int(r["member_id"]), "name": r["name"], "cluster": r["cluster"],
                        "phone": r["phone"], "joined_year": int(r["joined_year"]),
                        "crop": None if plot is None else plot["crop"],
                        "area_acres": None if plot is None else float(plot["area_acres"])})
        return out

    def report(self, member_id: int, text: str) -> dict:
        m = self.tables["members"].set_index("member_id")
        if member_id not in m.index:
            raise ValueError("Unknown member")
        name = m.loc[member_id, "name"].split()[0]
        parsed = reports.parse(text, TODAY)
        changed = False
        if parsed.intent == "sow" and not parsed.problems:
            with self.Session() as s:
                pl = s.scalars(select(Planting).where(Planting.member_id == member_id,
                                                      Planting.year == CURRENT_YEAR)).first()
                when = parsed.when or TODAY
                if pl is None:
                    nid = (s.scalar(select(Planting.planting_id).order_by(Planting.planting_id.desc())) or 0) + 1
                    s.add(Planting(planting_id=nid, member_id=member_id, year=CURRENT_YEAR, crop=parsed.crop,
                                   area_acres=parsed.area, sowing_date=when, variety="hybrid"))
                else:
                    pl.crop, pl.area_acres = parsed.crop, parsed.area
                    if parsed.when or pl.sowing_date is None:
                        pl.sowing_date = when
                s.commit()
            changed = True
        fpo = self.fpo_price(parsed.crop) if parsed.crop else None
        if parsed.intent == "price" and fpo is None:
            cur = self.tables["plantings"]
            cur = cur[(cur["year"] == CURRENT_YEAR) & (cur["member_id"] == member_id)]
            fpo = self.fpo_price(cur["crop"].iloc[0]) if len(cur) else None
        text_reply = reports.reply(parsed, name, fpo)
        with self.Session() as s:
            s.add(FieldReport(member_id=member_id, text=text, language=parsed.language, intent=parsed.intent,
                              parsed=json.dumps({k: (str(v) if isinstance(v, date) else v)
                                                 for k, v in parsed.__dict__.items()}, ensure_ascii=False)))
            s.commit()
        if changed:
            self.reload()
        return {"reply": text_reply, "intent": parsed.intent, "language": parsed.language,
                "parsed": {k: (str(v) if isinstance(v, date) else v) for k, v in parsed.__dict__.items()},
                "forecast_updated": changed}

    def recent_reports(self, limit: int = 20) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(select(FieldReport).order_by(FieldReport.id.desc()).limit(limit)).all()
            return [{"id": r.id, "member_id": r.member_id, "text": r.text, "intent": r.intent,
                     "language": r.language, "created_at": _iso(r.created_at)} for r in rows]
