"""Database schema and helpers (SQLAlchemy; SQLite by default, PostgreSQL via DATABASE_URL)."""
from __future__ import annotations

import pandas as pd
from sqlalchemy import (Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Text,
                        create_engine, func)
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import ARTIFACT_DIR, DATABASE_URL


class Base(DeclarativeBase):
    pass


class Cluster(Base):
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
    soil_score = Column(Float)
    irrigation = Column(String(20))
    phone = Column(String(20))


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


class Weather(Base):
    """IMD rainfall anomaly over the crop's growth so far, per village cluster."""
    __tablename__ = "weather"
    cluster_id = Column(Integer, primary_key=True)
    year = Column(Integer, primary_key=True)
    crop = Column(String(20), primary_key=True)
    rain_anom_mid = Column(Float)


class Satellite(Base):
    """Sentinel-2 NDVI anomaly, aggregated to village-cluster level (plots are too small)."""
    __tablename__ = "satellite"
    cluster_id = Column(Integer, primary_key=True)
    year = Column(Integer, primary_key=True)
    crop = Column(String(20), primary_key=True)
    ndvi_anom_mid = Column(Float)


class FieldVisit(Base):
    __tablename__ = "field_visits"
    id = Column(Integer, primary_key=True, autoincrement=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=False)
    year = Column(Integer, nullable=False)
    crop = Column(String(20), nullable=False)
    condition_score = Column(Float)  # 0-10 crop condition from agronomist check
    grade_a_estimate = Column(Float)  # share of Grade A judged from sample/photos


class Harvest(Base):
    """Collection-point record plus the member's reported total harvest."""
    __tablename__ = "harvests"
    planting_id = Column(Integer, ForeignKey("plantings.planting_id"), primary_key=True)
    harvested_t = Column(Float)
    harvest_date = Column(Date)
    delivered = Column(Boolean)
    grade_a_t = Column(Float)
    grade_b_t = Column(Float)
    grade_c_t = Column(Float)
    payment_delay_days = Column(Float)


class MandiPrice(Base):
    """Agmarknet-style weekly modal price at the local mandi, Rs/kg."""
    __tablename__ = "mandi_prices"
    id = Column(Integer, primary_key=True, autoincrement=True)
    crop = Column(String(20), nullable=False, index=True)
    date = Column(Date, nullable=False)
    price = Column(Float, nullable=False)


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
    status = Column(String(20), nullable=False, default="proposed")  # proposed | signed
    created_at = Column(DateTime, server_default=func.now())


class FieldReport(Base):
    """Messages from members via the WhatsApp / voice prototype."""
    __tablename__ = "field_reports"
    id = Column(Integer, primary_key=True, autoincrement=True)
    member_id = Column(Integer, ForeignKey("members.member_id"), nullable=True)
    text = Column(Text, nullable=False)
    language = Column(String(5))
    intent = Column(String(20))
    parsed = Column(Text)
    created_at = Column(DateTime, server_default=func.now())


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


def get_engine(url: str | None = None):
    url = url or DATABASE_URL
    if url.startswith("sqlite"):
        ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
        return create_engine(url, connect_args={"check_same_thread": False})
    return create_engine(url, pool_pre_ping=True)


def make_session_factory(engine):
    return sessionmaker(bind=engine, expire_on_commit=False)


DATA_TABLES = ("clusters", "members", "seasons", "plantings", "weather", "satellite",
               "field_visits", "harvests", "mandi_prices")


def reset_and_load(engine, tables: dict[str, pd.DataFrame]) -> None:
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for name in DATA_TABLES:
        df = tables[name]
        if len(df):
            df.to_sql(name, engine, if_exists="append", index=False)


def read_tables(engine) -> dict[str, pd.DataFrame]:
    out = {}
    with engine.connect() as conn:
        for name in DATA_TABLES:
            out[name] = pd.read_sql_table(name, conn)
    for name, cols in {"plantings": ["sowing_date"], "harvests": ["harvest_date"], "mandi_prices": ["date"]}.items():
        for c in cols:
            out[name][c] = pd.to_datetime(out[name][c])
    return out
