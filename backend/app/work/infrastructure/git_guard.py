"""🔑 Reads the office folder's git settings (never runs git): see `grants.git_runs_code`."""

from __future__ import annotations

from pathlib import Path

from ..domain import grants

MAX_CONFIG = 200_000


class FileGitGuard:
    def runs_code(self, workdir: str) -> bool:
        dot = Path(workdir) / ".git"
        try:
            if not dot.exists():
                return False  # not a git folder: git commands fail before running anything of its own
            if not dot.is_dir() or dot.is_symlink():
                return True  # a worktree or submodule pointer: its settings live elsewhere, so ask
            config = dot / "config"
            text = config.read_text(errors="replace")[:MAX_CONFIG] if config.is_file() else ""
            hooks_dir = dot / "hooks"
            hooks = [p.name for p in hooks_dir.iterdir()] if hooks_dir.is_dir() else []
            return grants.git_runs_code(text, hooks)
        except OSError:
            return True  # can't tell: ask
