"""Lakshya HTTP API (FastAPI). Serves the React app from frontend/dist when it has been built.

Access: every /api route needs the staff PIN in the X-Staff-PIN header (env LAKSHYA_STAFF_PIN), except
/api/health, /api/auth/* and /api/report. The buyer report returns FPO-level aggregates only.
"""
from __future__ import annotations

import base64
import datetime as dt
import hmac
import os
from datetime import date
from functools import lru_cache
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints

from . import config
from .config import FRONTEND_DIST, ContractTerms
from .decisions import ContractSpec
from .service import NoData, NotFound, Service

app = FastAPI(title="Lakshya API", version="2.0.0",
              description="Supply promises farmer collectives can actually keep.")
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

OPEN_PATHS = {"/api/health", "/api/auth/info", "/api/auth/check", "/api/report"}


def staff_pin() -> str:
    return os.environ.get("LAKSHYA_STAFF_PIN", config.DEFAULT_STAFF_PIN)


@app.middleware("http")
async def require_pin(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/") and path not in OPEN_PATHS and request.method != "OPTIONS":
        given = request.headers.get("x-staff-pin", "")
        if not hmac.compare_digest(given.encode(), staff_pin().encode()):
            return JSONResponse(status_code=401, content={"detail": {
                "code": "pin", "message": "Enter the staff PIN to continue."}})
    return await call_next(request)


@lru_cache(maxsize=1)
def svc() -> Service:
    return Service()


def guard(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except NoData as e:
        raise HTTPException(status_code=404, detail={"code": "no_data", "message": str(e)}) from e
    except NotFound as e:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": str(e)}) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "invalid", "message": str(e)}) from e


# ---------------------------------------------------------------- plain-language validation errors
FIELD_LABELS = {
    "buyer": "Buyer name", "volume_t": "Tonnes", "price_per_kg": "Price per kg", "penalty_per_tonne": "Penalty per tonne",
    "distress_price_per_kg": "Distress price", "requested_t": "Tonnes asked for", "area_acres": "Area",
    "member_id": "Member", "kg_a": "Grade A kg", "kg_b": "Grade B kg", "kg_c": "Grade C kg", "date": "Date",
    "sowing_date": "Sowing date", "condition_score": "Crop condition", "grade_a_estimate": "Grade A share",
    "lat": "Latitude", "lon": "Longitude", "name": "Name", "phone": "Phone", "joined_year": "Joined year",
    "shc_n": "Nitrogen (N)", "shc_p": "Phosphorus (P)", "shc_k": "Potassium (K)", "shc_ph": "pH",
    "shc_oc": "Organic carbon", "window_start": "Delivery start", "window_end": "Delivery end",
    "mandi_price": "Mandi price", "text": "Message", "demo_date": "Date",
}


def _plain(err: dict) -> str:
    t, ctx = err.get("type", ""), err.get("ctx") or {}
    if t == "missing":
        return "is required"
    if t in ("greater_than", "greater_than_equal"):
        return f"should be {'more than' if t == 'greater_than' else 'at least'} {ctx.get('gt', ctx.get('ge'))}"
    if t in ("less_than", "less_than_equal"):
        return f"should be {'less than' if t == 'less_than' else 'at most'} {ctx.get('lt', ctx.get('le'))}"
    if t.startswith(("float", "int", "decimal")):
        return "should be a number"
    if t.startswith("date"):
        return "should be a date"
    if t == "string_too_short":
        return f"should have at least {ctx.get('min_length')} characters"
    if t == "string_too_long":
        return f"should have at most {ctx.get('max_length')} characters"
    if t in ("literal_error", "enum"):
        return f"should be one of: {ctx.get('expected', '')}"
    return "is not valid"


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    fields = {}
    for e in exc.errors():
        loc = [str(x) for x in e.get("loc", []) if x not in ("body", "query", "path")]
        key = loc[-1] if loc else "request"
        fields[key] = f"{FIELD_LABELS.get(key, key.replace('_', ' ').capitalize())} {_plain(e)}."
    msg = " ".join(fields.values()) or "Some of the details are not valid."
    return JSONResponse(status_code=422, content={"detail": {"code": "invalid", "message": msg, "fields": fields}})


# ---------------------------------------------------------------- request bodies
GradeRule = Literal["A", "AB"]
# Any crop key in the FPO's crop list; the service says "Unknown crop" for one that is not there.
Crop = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{1,20}$")]
Stage = Literal["sowing", "mid", "preharvest"]


class SpecIn(BaseModel):
    crop: Crop
    stage: Stage | None = None
    grade_rule: GradeRule = "A"
    window_start: date | None = None
    window_end: date | None = None

    def spec(self) -> ContractSpec:
        return ContractSpec(self.grade_rule, self.window_start, self.window_end)


class AdvisorIn(SpecIn):
    price_per_kg: float = Field(13.6, gt=0, le=1000)
    penalty_per_tonne: float = Field(6000, ge=0, le=1_000_000)
    distress_price_per_kg: float = Field(6.0, ge=0, le=1000)
    requested_t: float | None = Field(None, gt=0, le=100_000)


class WhatIfIn(SpecIn):
    mandi_price: float | None = Field(None, gt=0, le=1000)


class ContractIn(BaseModel):
    buyer: str = Field(min_length=2, max_length=120)
    crop: Crop
    grade_rule: GradeRule = "A"
    window_start: date | None = None
    window_end: date | None = None
    volume_t: float = Field(gt=0, le=100_000)
    kind: Literal["firm", "optional"] = "firm"
    price_per_kg: float = Field(gt=0, le=1000)
    penalty_per_tonne: float = Field(ge=0, le=1_000_000)
    distress_price_per_kg: float | None = Field(None, ge=0, le=1000)
    request_id: str | None = Field(None, max_length=64)


class RequestIn(ContractIn):
    optional_t: float | None = Field(None, ge=0, le=100_000)


class PreviewIn(BaseModel):
    buyer: str | None = Field(None, max_length=120)
    crop: Crop
    grade_rule: GradeRule = "A"
    window_start: date | None = None
    window_end: date | None = None
    volume_t: float = Field(gt=0, le=100_000)
    penalty_per_tonne: float = Field(0, ge=0, le=1_000_000)


class ReportIn(BaseModel):
    member_id: int
    text: str = Field(min_length=1, max_length=500)


class LocationIn(BaseModel):
    member_id: int
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    language: Literal["en", "kn"] = "en"


class MemberIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    village: str | int
    phone: str | None = Field(None, max_length=20)
    irrigation: Literal["drip", "borewell", "rainfed"] | None = None
    joined_year: int | None = Field(None, ge=1990, le=2100)
    shc_n: float | None = Field(None, ge=0, le=2000)
    shc_p: float | None = Field(None, ge=0, le=500)
    shc_k: float | None = Field(None, ge=0, le=3000)
    shc_ph: float | None = Field(None, ge=3, le=11)
    shc_oc: float | None = Field(None, ge=0, le=10)


class MemberPatch(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=80)
    village: str | int | None = None
    phone: str | None = Field(None, max_length=20)
    irrigation: Literal["drip", "borewell", "rainfed"] | None = None
    joined_year: int | None = Field(None, ge=1990, le=2100)
    shc_n: float | None = Field(None, ge=0, le=2000)
    shc_p: float | None = Field(None, ge=0, le=500)
    shc_k: float | None = Field(None, ge=0, le=3000)
    shc_ph: float | None = Field(None, ge=3, le=11)
    shc_oc: float | None = Field(None, ge=0, le=10)


class PlantingIn(BaseModel):
    member_id: int
    crop: Crop
    area_acres: float = Field(ge=0.05, le=50)
    sowing_date: date | None = None
    variety: Literal["hybrid", "local"] | None = "hybrid"
    variety_note: str | None = Field(None, max_length=40)
    irrigation: Literal["drip", "borewell", "rainfed"] | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lon: float | None = Field(None, ge=-180, le=180)
    location_source: Literal["gps_form", "whatsapp_pin", "village_centroid"] | None = None
    shc_n: float | None = Field(None, ge=0, le=2000)
    shc_p: float | None = Field(None, ge=0, le=500)
    shc_k: float | None = Field(None, ge=0, le=3000)
    shc_ph: float | None = Field(None, ge=3, le=11)
    shc_oc: float | None = Field(None, ge=0, le=10)


class PlantingPatch(BaseModel):
    area_acres: float | None = Field(None, ge=0.05, le=50)
    sowing_date: date | None = None
    variety: Literal["hybrid", "local"] | None = None
    variety_note: str | None = Field(None, max_length=40)
    irrigation: Literal["drip", "borewell", "rainfed"] | None = None
    lat: float | None = None
    lon: float | None = None
    location_source: Literal["gps_form", "whatsapp_pin", "village_centroid"] | None = None


class VisitIn(BaseModel):
    planting_id: int
    condition_score: float = Field(ge=0, le=10)
    grade_a_estimate: float | None = Field(None, ge=0, le=1)
    notes: str | None = Field(None, max_length=1000)
    photo: str | None = Field(None, max_length=4_500_000)  # data URL
    visit_date: date | None = None


class DeliveryIn(BaseModel):
    member_id: int
    crop: Crop | None = None
    date: dt.date | None = None  # dt.date: a field called `date` would hide the type below
    kg_a: float = Field(0, ge=0, le=100_000)
    kg_b: float = Field(0, ge=0, le=100_000)
    kg_c: float = Field(0, ge=0, le=100_000)
    payment_date: dt.date | None = None
    payment_amount: float | None = Field(None, ge=0, le=10_000_000)
    payment_method: Literal["cash", "upi", "bank"] | None = None
    payment_ref: str | None = Field(None, max_length=60)
    collection_point: str | None = Field(None, max_length=80)
    request_id: str | None = Field(None, max_length=64)


class PaymentIn(BaseModel):
    payment_date: dt.date | None = None
    payment_amount: float | None = Field(None, ge=0, le=10_000_000)
    payment_method: Literal["cash", "upi", "bank"] | None = None
    payment_ref: str | None = Field(None, max_length=60)


class ImportIn(BaseModel):
    filename: str = Field(max_length=200)
    content_base64: str = Field(max_length=15_000_000)


class CommitIn(BaseModel):
    token: str
    confirm_rows: list[int] = []


class SettingsIn(BaseModel):
    demo_date: date | None = None
    stage_override: dict[str, str | None] | None = None
    fpo_prices: dict[str, float] | None = None
    fpo_name: str | None = Field(None, min_length=2, max_length=120)


class PinIn(BaseModel):
    pin: str = Field(max_length=40)


# ---------------------------------------------------------------- open routes
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/auth/info")
def auth_info():
    demo = svc().demo
    default = staff_pin() == config.DEFAULT_STAFF_PIN
    return {"demo": demo, "pin_hint": config.DEFAULT_STAFF_PIN if (demo and default) else None,
            "fpo": svc().settings.get("fpo_name")}


@app.post("/api/auth/check")
def auth_check(body: PinIn):
    if not hmac.compare_digest(body.pin.encode(), staff_pin().encode()):
        raise HTTPException(status_code=401, detail={"code": "pin", "message": "That PIN is not right. Try again."})
    return {"ok": True}


@app.get("/api/report")
def buyer_report(stage: Stage = "mid"):
    return guard(svc().buyer_report, stage)


# ---------------------------------------------------------------- season
@app.get("/api/meta")
def meta():
    return svc().meta()


@app.get("/api/crops")
def crop_tabs():
    return svc().crop_tabs()


@app.get("/api/home")
def home(crop: Crop, grade_rule: GradeRule = "A"):
    return guard(svc().home, crop, grade_rule)


@app.get("/api/forecast")
def forecast(crop: Crop, stage: Stage | None = None, grade_rule: GradeRule = "A",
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
def visits(crop: Crop, stage: Stage | None = None):
    return guard(svc().visit_list, crop, stage)


@app.get("/api/prices")
def prices(crop: Crop):
    return guard(svc().prices, crop)


# ---------------------------------------------------------------- track record
@app.get("/api/honesty")
def honesty():
    return svc().honesty()


@app.get("/api/track-record")
def track_record(stage: Stage = "mid"):
    return guard(svc().track_record, stage)


@app.get("/api/replay/years")
def replay_years(crop: Crop):
    return guard(svc().replay_years, crop)


@app.get("/api/replay")
def replay(crop: Crop, year: int):
    return guard(svc().replay, crop, year)


# ---------------------------------------------------------------- buyer requests and contracts
@app.get("/api/contracts")
def contracts(crop: Crop | None = None):
    return guard(svc().contract_list, crop)


@app.post("/api/contracts")
def add_contract(body: ContractIn):
    return guard(svc().add_contract, body.model_dump())


@app.post("/api/requests")
def record_request(body: RequestIn):
    return guard(svc().record_request, body.model_dump())


@app.post("/api/contracts/{cid}/sign")
def sign_contract(cid: int):
    return guard(svc().sign_contract, cid)


@app.delete("/api/contracts/{cid}")
def delete_contract(cid: int):
    guard(svc().delete_contract, cid)
    return {"ok": True}


@app.get("/api/ledger")
def ledger(crop: Crop):
    return guard(svc().ledger, crop)


@app.post("/api/ledger/preview")
def ledger_preview(body: PreviewIn):
    return guard(svc().ledger_preview, body.model_dump())


# ---------------------------------------------------------------- members and records
@app.get("/api/villages")
def villages():
    return svc().villages()


@app.get("/api/members")
def members(q: str | None = Query(None, max_length=80), limit: int = Query(40, ge=1, le=500),
            offset: int = Query(0, ge=0), village: int | None = None,
            crop: str | None = Query(None, max_length=20),
            sort: str = Query("name", pattern="^(name|village|joined|area)$")):
    return svc().members(q, limit, offset, village=village, crop=crop, sort=sort)


@app.get("/api/members/{member_id}")
def member(member_id: int):
    return guard(svc().member, member_id)


@app.post("/api/members")
def add_member(body: MemberIn):
    return guard(svc().add_member, body.model_dump())


@app.put("/api/members/{member_id}")
def update_member(member_id: int, body: MemberPatch):
    return guard(svc().update_member, member_id, body.model_dump(exclude_unset=True))


class CropIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=40)
    name_kn: str | None = Field(None, max_length=60)
    key: str | None = Field(None, max_length=20)
    aliases: list[Annotated[str, StringConstraints(max_length=40)]] = Field(default_factory=list, max_length=20)
    yield_t_per_acre: float = Field(..., gt=0, le=100)
    sow_start: date
    sow_days: int = Field(30, ge=1, le=120)
    duration_days: int = Field(..., ge=20, le=400)
    harvest_weeks: int = Field(3, ge=1, le=26)
    mandi_price: float = Field(..., gt=0, le=1000)
    fpo_price: float = Field(..., gt=0, le=1000)
    confirm_new: bool = False


class CropPatch(BaseModel):
    aliases: list[Annotated[str, StringConstraints(max_length=40)]] | None = Field(None, max_length=20)
    name_kn: str | None = Field(None, max_length=60)


class PendingPlantingIn(PlantingIn):
    crop: Crop | None = None  # not in the list yet: that is why the report waits


class CropRequestIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    planting: PendingPlantingIn


class ResolveIn(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=500)
    crop: Crop
    note: str | None = Field(None, max_length=40)


class RejectIn(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=500)


@app.get("/api/crop-list")
def crop_list():
    return svc().crop_list()


@app.get("/api/crop-search")
def crop_search(q: str = Query(..., min_length=1, max_length=60)):
    return svc().crop_search(q)


@app.post("/api/crop-list")
def add_crop(body: CropIn):
    return guard(svc().add_crop, body.model_dump())


@app.put("/api/crop-list/{key}")
def update_crop(key: str, body: CropPatch):
    return guard(svc().update_crop, key, body.model_dump(exclude_unset=True))


@app.post("/api/crop-requests")
def add_crop_request(body: CropRequestIn):
    return guard(svc().add_crop_request, {"name": body.name, "planting": body.planting.model_dump(mode="json")})


@app.post("/api/crop-requests/resolve")
def resolve_crop_request(body: ResolveIn):
    return guard(svc().resolve_crop_request, body.ids, body.crop, body.note)


@app.post("/api/crop-requests/reject")
def reject_crop_request(body: RejectIn):
    return guard(svc().reject_crop_request, body.ids)


@app.post("/api/plantings")
def add_planting(body: PlantingIn):
    return guard(svc().add_planting, body.model_dump())


@app.put("/api/plantings/{pid}")
def update_planting(pid: int, body: PlantingPatch):
    return guard(svc().update_planting, pid, body.model_dump(exclude_unset=True))


@app.delete("/api/plantings/{pid}")
def delete_planting(pid: int):
    guard(svc().delete_planting, pid)
    return {"ok": True}


@app.post("/api/field-visits")
def add_visit(body: VisitIn):
    return guard(svc().add_visit, body.model_dump())


@app.delete("/api/field-visits/{vid}")
def delete_visit(vid: int):
    guard(svc().delete_visit, vid)
    return {"ok": True}


@app.get("/api/ndvi")
def ndvi(planting_id: int | None = None, cluster_id: int | None = None, crop: Crop | None = None):
    return guard(svc().ndvi, planting_id, cluster_id, crop)


@app.post("/api/deliveries")
def add_delivery(body: DeliveryIn):
    return guard(svc().add_delivery, body.model_dump())


@app.put("/api/deliveries/{did}/payment")
def delivery_payment(did: int, body: PaymentIn):
    return guard(svc().set_delivery_payment, did, body.model_dump())


@app.delete("/api/deliveries/{did}")
def delete_delivery(did: int):
    guard(svc().delete_delivery, did)
    return {"ok": True}


@app.get("/api/deliveries/today")
def deliveries_today(day: date | None = Query(None, alias="date"), collection_point: str | None = None):
    return svc().deliveries_today(day, collection_point)


@app.get("/api/templates/{kind}.{fmt}")
def template(kind: Literal["members", "deliveries"], fmt: Literal["csv", "xlsx"]):
    content, media = guard(svc().template, kind, fmt)
    return Response(content=content, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="lakshya-{kind}-template.{fmt}"'})


@app.post("/api/imports/{kind}/preview")
def import_preview(kind: Literal["members", "deliveries"], body: ImportIn):
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail={"code": "invalid", "message": "The file could not be read."}) from e
    return guard(svc().preview_import, kind, body.filename, raw)


@app.post("/api/imports/commit")
def import_commit(body: CommitIn):
    return guard(svc().commit_import, body.token, body.confirm_rows)


# ---------------------------------------------------------------- season settings
@app.get("/api/settings")
def get_settings():
    return svc().get_settings()


@app.put("/api/settings")
def put_settings(body: SettingsIn):
    return guard(svc().update_settings, body.model_dump(exclude_unset=True))


@app.post("/api/season/close")
def close_season():
    return guard(svc().close_season)


@app.post("/api/retrain")
def retrain():
    return svc().start_retrain("manual")


@app.get("/api/retrain")
def retrain_status():
    return svc().job_status()


# ---------------------------------------------------------------- WhatsApp (simulated)
@app.post("/api/reports")
def report(body: ReportIn):
    return guard(svc().report, body.member_id, body.text)


@app.post("/api/reports/location")
def report_location(body: LocationIn):
    return guard(svc().share_location, body.member_id, body.lat, body.lon, body.language)


@app.get("/api/reports")
def recent_reports():
    return svc().recent_reports()


# ---- serve the built React app (single-service deploy) ----
if FRONTEND_DIST.exists():
    if (FRONTEND_DIST / "assets").exists():
        app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail={"code": "not_found", "message": "No such API route."})
        f = FRONTEND_DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(FRONTEND_DIST / "index.html", headers={"Cache-Control": "no-cache"})
