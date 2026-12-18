"""Bring the database schema up to date with Alembic at startup."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import URL, Engine, create_engine, event, inspect

BACKEND_DIR = Path(__file__).resolve().parent.parent
# Schema that databases made before Alembic (create_all) already have.
BASELINE = "0001"


def _config() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.attributes["configure_logger"] = False  # keep uvicorn's logging as is
    return cfg


def migration_engine(url: URL | str) -> Engine:
    """An engine only for migrations, where all of a migration run is one SQLite transaction.

    Python's sqlite3 commits CREATE/ALTER/DROP on its own, so a migration that fails halfway would leave its
    first steps behind (a half-built schema at the old revision that blocks every later start). Taking over
    BEGIN ourselves makes the DDL transactional: a failure rolls everything back. The app's own engine is
    left as it is."""
    engine = create_engine(url)

    @event.listens_for(engine, "connect")
    def _no_implicit_commits(dbapi_connection, _record):  # type: ignore[no-untyped-def]
        dbapi_connection.isolation_level = None  # let us issue BEGIN; sqlite3 stops managing transactions

    @event.listens_for(engine, "begin")
    def _begin(conn):  # type: ignore[no-untyped-def]
        conn.exec_driver_sql("BEGIN")

    return engine


def upgrade_db(engine: Engine) -> None:
    """Bring the schema to head, all or nothing (see migration_engine)."""
    migrations = migration_engine(engine.url)
    try:
        _upgrade(migrations)
    finally:
        migrations.dispose()


def _upgrade(engine: Engine) -> None:
    cfg = _config()
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        tables = set(inspect(conn).get_table_names())
        if "office" in tables and "alembic_version" not in tables:
            # created by create_all before Alembic existed: it already matches the baseline
            command.stamp(cfg, BASELINE)
        command.upgrade(cfg, "head")
