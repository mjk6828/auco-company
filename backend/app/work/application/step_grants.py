"""🔑 단계 허락 queries: the app's bundles (and, later, 🧪 무인 준비). Docs: docs/specs/2026-12-22-step-grants.md"""

from __future__ import annotations

from dataclasses import dataclass

from ..domain import grants


@dataclass(frozen=True)
class GrantKindView:
    key: str
    label: str
    about: str
    rules: list[str]  # shown under "자세히" only


def list_grant_kinds() -> list[GrantKindView]:
    return [GrantKindView(k.key, k.label, k.about, list(k.rules)) for k in grants.KINDS]
