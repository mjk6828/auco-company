"""Runtime settings, read from the environment once at app creation (tests pass their own)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DEFAULT_CORS = r"http://(localhost|127\.0\.0\.1)(:\d+)?"  # local-only app: any localhost port


@dataclass(frozen=True)
class Settings:
    data_dir: Path = DEFAULT_DATA_DIR
    claude_bin: str = "claude"
    cors_regex: str = DEFAULT_CORS
    approval_wait_s: float = 600.0  # how long an approval request waits for the owner before it expires

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            data_dir=Path(os.environ.get("AUTOCO_DATA_DIR", DEFAULT_DATA_DIR)),
            claude_bin=os.environ.get("AUTOCO_CLAUDE_BIN", "claude"),
            cors_regex=os.environ.get("AUTOCO_CORS_REGEX", DEFAULT_CORS),
        )
