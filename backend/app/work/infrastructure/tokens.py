"""RunTokens adapter: one random secret per running task, kept only in memory (a restart forgets them all)."""

from __future__ import annotations

import secrets
from typing import Optional


class InMemoryRunTokens:
    def __init__(self) -> None:
        self._tasks: dict[str, int] = {}

    def issue(self, task_id: int) -> str:
        token = secrets.token_urlsafe(32)
        self._tasks[token] = task_id
        return token

    def task_of(self, token: str) -> Optional[int]:
        for known, task_id in self._tasks.items():  # compare_digest: no timing hints about valid tokens
            if secrets.compare_digest(known, token):
                return task_id
        return None

    def revoke(self, token: str) -> None:
        self._tasks.pop(token, None)
