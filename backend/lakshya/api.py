"""Lakshya HTTP API (FastAPI). Serves the React app from frontend/dist when it has been built."""
from __future__ import annotations

from datetime import date
from functools import lru_cache
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import FRONTEND_DIST, ContractTerms
from .decisions import ContractSpec
from .service import Service

app = FastAPI(title="Lakshya API", version="1.0.0",
              description="Supply promises farmer collectives can actually keep.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@lru_cache(maxsize=1)
def svc() -> Service:
    return Service()


def guard(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


GradeRule = Literal["A", "AB"]


class SpecIn(BaseModel):
    crop: str
    stage: str | None = None
    grade_rule: GradeRule = "A"
    window_start: date | None = None
    window_end: date | None = None

    def spec(self) -> ContractSpec:
        return ContractSpec(self.grade_rule, self.window_start, self.window_end)


class AdvisorIn(SpecIn):
    price_per_kg: float = Field(13.6, gt=0)
    penalty_per_tonne: float = Field(6000, ge=0)
    distress_price_per_kg: float = Field(6.0, ge=0)
    requested_t: float | None = Field(None, gt=0)


class WhatIfIn(SpecIn):
    mandi_price: float | None = Field(None, gt=0)


class ContractIn(BaseModel):
    buyer: str = Field(min_length=2, max_length=120)
    crop: str
    grade_rule: GradeRule = "A"
    window_start: date | None = None
    window_end: date | None = None
    volume_t: float = Field(gt=0)
    kind: Literal["firm", "optional"] = "firm"
    price_per_kg: float = Field(gt=0)
    penalty_per_tonne: float = Field(ge=0)
    status: Literal["proposed", "signed"] = "proposed"


class ReportIn(BaseModel):
    member_id: int
    text: str = Field(min_length=1, max_length=500)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/meta")
def meta():
    return svc().meta()


@app.get("/api/forecast")
def forecast(crop: str, stage: str | None = None, grade_rule: GradeRule = "A",
             window_start: date | None = None, window_end: date | None = None):
    return guard(svc().forecast, crop, stage, ContractSpec(grade_rule, window_start, window_end))


@app.post("/api/advisor")
def advisor(body: AdvisorIn):
    terms = ContractTerms(body.price_per_kg, body.penalty_per_tonne, body.distress_price_per_kg)
    return guard(svc().advisor, body.crop, body.stage, body.spec(), terms, body.requested_t)


@app.post("/api/whatif")
def whatif(body: WhatIfIn):
    return guard(svc().whatif, body.crop, body.stage, body.spec(), body.mandi_price)


@app.get("/api/alerts")
def alerts():
    return svc().alerts()


@app.get("/api/visits")
def visits(crop: str, stage: str | None = None):
    return guard(svc().visit_list, crop, stage)


@app.get("/api/prices")
def prices(crop: str):
    return svc().prices(crop)


@app.get("/api/honesty")
def honesty():
    return svc().honesty()


@app.get("/api/replay")
def replay(crop: str, year: int):
    return guard(svc().replay, crop, year)


@app.get("/api/trust")
def trust(stage: str = Query("mid", pattern="^(sowing|mid|preharvest)$")):
    return svc().trust(stage)


@app.get("/api/contracts")
def contracts(crop: str | None = None):
    return svc().contracts(crop)


@app.post("/api/contracts")
def add_contract(body: ContractIn):
    return guard(svc().add_contract, body.model_dump())


@app.delete("/api/contracts/{cid}")
def delete_contract(cid: int):
    svc().delete_contract(cid)
    return {"ok": True}


@app.get("/api/ledger")
def ledger(crop: str):
    return guard(svc().ledger, crop)


@app.get("/api/members")
def members(q: str | None = None):
    return svc().members(q)


@app.post("/api/reports")
def report(body: ReportIn):
    return guard(svc().report, body.member_id, body.text)


@app.get("/api/reports")
def recent_reports():
    return svc().recent_reports()


# ---- serve the built React app (single-service deploy) ----
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = FRONTEND_DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(FRONTEND_DIST / "index.html")
