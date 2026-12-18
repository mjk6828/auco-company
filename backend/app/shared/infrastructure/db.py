from pathlib import Path

from sqlalchemy import Engine
from sqlmodel import Session, create_engine

DB_FILE = "auco-company.db"


class Database:
    """One SQLite file in the data folder. Each app (and each test) owns its own instance."""

    def __init__(self, data_dir: Path | str) -> None:
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        self.engine: Engine = create_engine(
            f"sqlite:///{data_dir / DB_FILE}",
            connect_args={"check_same_thread": False},
        )

    def session(self) -> Session:
        # objects stay readable after commit; repositories map rows to domain entities anyway
        return Session(self.engine, expire_on_commit=False)

    def dispose(self) -> None:
        self.engine.dispose()
