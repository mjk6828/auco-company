import os
from pathlib import Path

from sqlmodel import Session, create_engine

DATA_DIR = Path(os.environ.get("AUTOCO_DATA_DIR", Path(__file__).resolve().parents[3] / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    f"sqlite:///{DATA_DIR / 'auco-company.db'}",
    connect_args={"check_same_thread": False},
)


def session() -> Session:
    # objects stay readable after commit; repositories map rows to domain entities anyway
    return Session(engine, expire_on_commit=False)
