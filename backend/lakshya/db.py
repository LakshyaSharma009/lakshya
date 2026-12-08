"""Database schema and helpers (SQLAlchemy; SQLite by default, PostgreSQL via DATABASE_URL)."""
from __future__ import annotations

import pandas as pd
from sqlalchemy import (Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Text,
                        UniqueConstraint, create_engine, func, inspect, text)
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import ARTIFACT_DIR, DATABASE_URL


class Base(DeclarativeBase):
    pass


class Cluster(Base):
    """A village (village cluster) with its centroid."""
    __tablename__ = "clusters"
    cluster_id = Column(Integer, primary_key=True)
    name = Column(String(80), nullable=False)
    lat = Column(Float)
    lon = Column(Float)


class Member(Base):
    __tablename__ = "members"
    member_id = Column(Integer, primary_key=True)
    name = Column(String(80), nullable=False)
    cluster_id = Column(Integer, ForeignKey("clusters.cluster_id"), nullable=False)
    joined_year = Column(Integer, nullable=False)
    irrigation = Column(String(20))
    phone = Column(String(20))
    # Government Soil Health Card (optional): N, P, K in kg/ha, pH, organic carbon in %
    shc_n = Column(Float)
    shc_p = Column(Float)
    shc_k = Column(Float)
    shc_ph = Column(Float)
    shc_oc = Column(Float)


class Season(Base):
    __tablename__ = "seasons"
    year = Column(Integer, primary_key=True)
    crop = Column(String(20), primary_key=True)
    fpo_price = Column(Float, nullable=False)
    is_current = Column(Boolean, default=False)
    stage = Column(String(20))


class Planting(Base):
    """Member sowing record: one plot of one crop in one season."""
    __tablename__ = "plantings"
    planting_id = Column(Integer, primary_key=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=False)
    year = Column(Integer, nullable=False, index=True)
    crop = Column(String(20), nullable=False)
    area_acres = Column(Float)
    sowing_date = Column(Date, nullable=True)
    variety = Column(String(20))
    variety_note = Column(String(40), nullable=True)  # extra words typed with the crop, e.g. "red" in "red tomato"
    irrigation = Column(String(20), nullable=True)  # plot's own irrigation if reported; else the member's
    lat = Column(Float, nullable=True)
    lon = Column(Float, nullable=True)
    location_source = Column(String(20), nullable=True)  # gps_form | whatsapp_pin | village_centroid


class Weather(Base):
    """Rainfall anomaly over the crop's growth so far, per village cluster."""
    __tablename__ = "weather"
    cluster_id = Column(Integer, primary_key=True)
    year = Column(Integer, primary_key=True)
    crop = Column(String(20), primary_key=True)
    rain_anom_mid = Column(Float)


class Satellite(Base):
    """Sentinel-2 NDVI anomaly at village-cluster level (used when a plot has no location pin)."""
    __tablename__ = "satellite"
    cluster_id = Column(Integer, primary_key=True)
    year = Column(Integer, primary_key=True)
    crop = Column(String(20), primary_key=True)
    ndvi_anom_mid = Column(Float)


class NdviSeries(Base):
    """10-day crop greenness (NDVI) per village for the current season (field-visit chart)."""
    __tablename__ = "ndvi_series"
    id = Column(Integer, primary_key=True, autoincrement=True)
    cluster_id = Column(Integer, nullable=False)
    year = Column(Integer, nullable=False)
    crop = Column(String(20), nullable=False)
    date = Column(Date, nullable=False)
    ndvi = Column(Float, nullable=False)


class FieldVisit(Base):
    __tablename__ = "field_visits"
    id = Column(Integer, primary_key=True, autoincrement=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=False)
    year = Column(Integer, nullable=False)
    crop = Column(String(20), nullable=False)
    condition_score = Column(Float)  # 0-10 crop condition from agronomist check
    grade_a_estimate = Column(Float)  # share of Grade A judged from sample/photos
    planting_id = Column(Integer, nullable=True)
    visit_date = Column(Date, nullable=True)
    notes = Column(Text, nullable=True)
    photo = Column(String(200), nullable=True)  # file name under artifacts/photos
    created_at = Column(DateTime, server_default=func.now())


class Harvest(Base):
    """Collection-point record. harvested_t is only known for members who delivered; members who sold
    elsewhere may self-report a rough figure (reported_harvest_t)."""
    __tablename__ = "harvests"
    planting_id = Column(Integer, ForeignKey("plantings.planting_id"), primary_key=True)
    harvested_t = Column(Float)
    reported_harvest_t = Column(Float)
    harvest_date = Column(Date)
    delivered = Column(Boolean)
    grade_a_t = Column(Float)
    grade_b_t = Column(Float)
    grade_c_t = Column(Float)
    payment_delay_days = Column(Float)


class MandiPrice(Base):
    """Weekly modal price at the local mandi, Rs/kg (simulated unless a real Agmarknet file is loaded)."""
    __tablename__ = "mandi_prices"
    id = Column(Integer, primary_key=True, autoincrement=True)
    crop = Column(String(20), nullable=False, index=True)
    date = Column(Date, nullable=False)
    price = Column(Float, nullable=False)


class Delivery(Base):
    """One weighing at a collection point this season, graded per member."""
    __tablename__ = "deliveries"
    id = Column(Integer, primary_key=True, autoincrement=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=False, index=True)
    planting_id = Column(Integer, nullable=True)
    year = Column(Integer, nullable=False, index=True)
    crop = Column(String(20), nullable=False)
    date = Column(Date, nullable=False)
    kg_a = Column(Float, nullable=False, default=0)
    kg_b = Column(Float, nullable=False, default=0)
    kg_c = Column(Float, nullable=False, default=0)
    payment_date = Column(Date, nullable=True)
    payment_amount = Column(Float, nullable=True)  # rupees paid to the member for this delivery
    payment_method = Column(String(10), nullable=True)  # cash | upi | bank
    payment_ref = Column(String(60), nullable=True)  # UPI or bank reference
    collection_point = Column(String(80), nullable=True)
    source = Column(String(10), nullable=False, default="form")  # form | import
    request_id = Column(String(64), nullable=True, unique=True)  # makes a double-tap harmless
    created_at = Column(DateTime, server_default=func.now())


class Contract(Base):
    __tablename__ = "contracts"
    id = Column(Integer, primary_key=True, autoincrement=True)
    buyer = Column(String(120), nullable=False)
    crop = Column(String(20), nullable=False)
    grade_rule = Column(String(4), nullable=False, default="A")  # "A" or "AB"
    window_start = Column(Date, nullable=True)
    window_end = Column(Date, nullable=True)
    volume_t = Column(Float, nullable=False)
    kind = Column(String(10), nullable=False, default="firm")  # firm | optional
    price_per_kg = Column(Float, nullable=False)
    penalty_per_tonne = Column(Float, nullable=False)
    distress_price_per_kg = Column(Float, nullable=True)
    status = Column(String(20), nullable=False, default="proposed")  # proposed | signed (set by the board only)
    request_id = Column(String(64), nullable=True)  # one buyer-request flow; firm + optional share it
    signed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    __table_args__ = (UniqueConstraint("request_id", "kind", name="uq_contract_request_kind"),)


class FieldReport(Base):
    """Messages from members via the simulated WhatsApp chat."""
    __tablename__ = "field_reports"
    id = Column(Integer, primary_key=True, autoincrement=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=True)
    text = Column(Text, nullable=False)
    language = Column(String(5))
    intent = Column(String(20))
    parsed = Column(Text)
    lat = Column(Float, nullable=True)
    lon = Column(Float, nullable=True)
    created_at = Column(DateTime, server_default=func.now())


class CropRequest(Base):
    """A sowing report for a crop that is not in the crop list yet. It waits here until an admin merges the
    typed name into an existing crop or adds it as a new crop; then the report is saved as a planting."""
    __tablename__ = "crop_requests"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(60), nullable=False)  # what was typed
    member_id = Column(Integer, nullable=True)
    payload = Column(Text, nullable=False)  # JSON: the sowing report without its crop
    status = Column(String(10), nullable=False, default="pending")  # pending | saved | rejected
    crop = Column(String(20), nullable=True)  # the crop it was saved under
    created_at = Column(DateTime, server_default=func.now())


class Setting(Base):
    """Season settings: demo date, stage overrides, FPO name, data-source labels."""
    __tablename__ = "settings"
    key = Column(String(60), primary_key=True)
    value = Column(Text, nullable=False)  # JSON


class ForecastSnapshot(Base):
    """The Safe number and its main inputs per crop and demo date, so the home screen can say what moved."""
    __tablename__ = "forecast_snapshots"
    id = Column(Integer, primary_key=True, autoincrement=True)
    crop = Column(String(20), nullable=False)
    asof = Column(Date, nullable=False)
    safe = Column(Float, nullable=False)
    balanced = Column(Float, nullable=False)
    risky = Column(Float, nullable=False)
    inputs = Column(Text, nullable=False)  # JSON: observed price, plots, area, visits, stage ...
    created_at = Column(DateTime, server_default=func.now())
    __table_args__ = (UniqueConstraint("crop", "asof", name="uq_snapshot_crop_asof"),)


class BacktestRow(Base):
    __tablename__ = "backtest"
    id = Column(Integer, primary_key=True, autoincrement=True)
    year = Column(Integer, nullable=False)
    crop = Column(String(20), nullable=False)
    stage = Column(String(20), nullable=False)
    q10 = Column(Float)
    q30 = Column(Float)
    q50 = Column(Float)
    q70 = Column(Float)
    q90 = Column(Float)
    q10_raw = Column(Float)
    q30_raw = Column(Float)
    q10_indep = Column(Float)
    q30_indep = Column(Float)
    widen = Column(Float)
    actual = Column(Float)
    produced_actual = Column(Float)
    produced_q50 = Column(Float)


def add_missing_columns(engine) -> None:
    """create_all makes new tables but not new columns of old ones: add those (nullable) by hand."""
    insp = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if not insp.has_table(table.name):
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name not in have and col.nullable:
                    conn.execute(text(f'ALTER TABLE {table.name} ADD COLUMN {col.name} {col.type.compile(engine.dialect)}'))


def get_engine(url: str | None = None):
    url = url or DATABASE_URL
    if url.startswith("sqlite"):
        ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
        return create_engine(url, connect_args={"check_same_thread": False})
    return create_engine(url, pool_pre_ping=True)


def make_session_factory(engine):
    return sessionmaker(bind=engine, expire_on_commit=False)


DATA_TABLES = ("clusters", "members", "seasons", "plantings", "weather", "satellite", "ndvi_series",
               "field_visits", "harvests", "mandi_prices", "deliveries")
DATE_COLUMNS = {"plantings": ["sowing_date"], "harvests": ["harvest_date"], "mandi_prices": ["date"],
                "ndvi_series": ["date"], "deliveries": ["date", "payment_date"], "field_visits": ["visit_date"]}


def reset_and_load(engine, tables: dict[str, pd.DataFrame]) -> None:
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for name in DATA_TABLES:
        df = tables.get(name)
        if df is not None and len(df):
            df.to_sql(name, engine, if_exists="append", index=False)


def with_date_types(tables: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    """Date columns as pandas timestamps, the way the models always receive them."""
    out = dict(tables)
    for name, cols in DATE_COLUMNS.items():
        if name in out:
            out[name] = out[name].assign(**{c: pd.to_datetime(out[name][c]) for c in cols if c in out[name]})
    return out


def read_tables(engine) -> dict[str, pd.DataFrame]:
    out = {}
    with engine.connect() as conn:
        for name in DATA_TABLES:
            out[name] = pd.read_sql_table(name, conn)
    return with_date_types(out)
