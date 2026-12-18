"""Bring the database schema up to date with Alembic at startup."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect

from .shared.infrastructure.db import engine

BACKEND_DIR = Path(__file__).resolve().parent.parent
# Schema that databases made before Alembic (create_all) already have.
BASELINE = "0001"


def _config() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.attributes["configure_logger"] = False  # keep uvicorn's logging as is
    return cfg


def upgrade_db() -> None:
    cfg = _config()
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        tables = set(inspect(conn).get_table_names())
        if "office" in tables and "alembic_version" not in tables:
            # created by create_all before Alembic existed: it already matches the baseline
            command.stamp(cfg, BASELINE)
        command.upgrade(cfg, "head")
