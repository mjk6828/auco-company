"""Alembic environment: uses the app's table metadata.

The app passes its own connection at startup; the `alembic` command line uses the data folder
from AUTOCO_DATA_DIR (default backend/data), the same way the app reads it."""

from logging.config import fileConfig

from alembic import context
from sqlmodel import SQLModel

from app.migrate import migration_engine
from app.settings import Settings
from app.shared.infrastructure.db import DB_FILE
from app.tables import import_all_tables

config = context.config
if config.config_file_name is not None and config.attributes.get("configure_logger", True):
    fileConfig(config.config_file_name)

import_all_tables()
target_metadata = SQLModel.metadata


def _engine():  # type: ignore[no-untyped-def]
    # the same all-or-nothing transaction the app uses at startup (see app.migrate.migration_engine)
    data_dir = Settings.from_env().data_dir
    data_dir.mkdir(parents=True, exist_ok=True)
    return migration_engine(f"sqlite:///{data_dir / DB_FILE}")


def run_migrations_offline() -> None:
    context.configure(
        url=str(_engine().url),
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=True,  # SQLite can't ALTER most things in place
        transactional_ddl=True,  # wrap the --sql script in BEGIN/COMMIT, all or nothing like online runs
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = config.attributes.get("connection")
    if connection is not None:  # called from the app at startup
        _run(connection)
        return
    engine = _engine()
    try:
        with engine.connect() as conn:
            _run(conn)
    finally:
        engine.dispose()


def _run(connection) -> None:  # type: ignore[no-untyped-def]
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        render_as_batch=True,
        transactional_ddl=True,  # the whole run in one transaction (SQLite can, once BEGIN is ours)
    )
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
