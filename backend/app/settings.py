"""Runtime settings, read from the environment once at app creation (tests pass their own)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DEFAULT_CORS = r"http://(localhost|127\.0\.0\.1)(:\d+)?"  # local-only app: any localhost port
DEFAULT_MCP_URL = "http://127.0.0.1:8000/mcp"  # where employee claude processes reach this backend to ask
DEFAULT_CLAUDE_HOME = Path.home() / ".claude"  # where installed skills can be copied from (read only)


@dataclass(frozen=True)
class Settings:
    data_dir: Path = DEFAULT_DATA_DIR
    claude_bin: str = "claude"
    cors_regex: str = DEFAULT_CORS
    approval_wait_s: float = 600.0  # how long an approval request waits for the owner before it expires
    mcp_url: str = DEFAULT_MCP_URL
    claude_home: Path = DEFAULT_CLAUDE_HOME
    draft_model: str = "sonnet"  # ✨ AI로 채우기 (role card drafts)
    gh_bin: str = "gh"  # 🐙 GitHub issues, through the owner's own `gh auth login`
    schedule_tick_s: float = 30.0  # ⏰ how often due schedules are looked for (0: never; tests tick by hand)

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            data_dir=Path(os.environ.get("AUTOCO_DATA_DIR", DEFAULT_DATA_DIR)),
            claude_bin=os.environ.get("AUTOCO_CLAUDE_BIN", "claude"),
            cors_regex=os.environ.get("AUTOCO_CORS_REGEX", DEFAULT_CORS),
            mcp_url=os.environ.get("AUTOCO_MCP_URL", DEFAULT_MCP_URL),
            claude_home=Path(os.environ.get("AUTOCO_CLAUDE_HOME", DEFAULT_CLAUDE_HOME)).expanduser(),
            draft_model=os.environ.get("AUTOCO_DRAFT_MODEL", "sonnet"),
            gh_bin=os.environ.get("AUTOCO_GH_BIN", "gh"),
        )
