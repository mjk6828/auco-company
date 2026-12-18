import os
from pathlib import Path

from sqlmodel import Session, SQLModel, create_engine

DATA_DIR = Path(os.environ.get("AUTOCO_DATA_DIR", Path(__file__).resolve().parents[3] / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    f"sqlite:///{DATA_DIR / 'auco-company.db'}",
    connect_args={"check_same_thread": False},
)


def session() -> Session:
    # objects stay readable after commit; repositories map rows to domain entities anyway
    return Session(engine, expire_on_commit=False)


def init_db() -> None:
    """Create tables for every row model imported so far (main.py imports all repositories first)."""
    SQLModel.metadata.create_all(engine)
