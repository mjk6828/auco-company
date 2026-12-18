from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import DomainEvent
from .skill import Skill


@dataclass(frozen=True, kw_only=True)
class SkillChanged(DomainEvent):
    """Brought in, reviewed, turned off or on. Carries a snapshot for live views."""

    skill: Skill


@dataclass(frozen=True, kw_only=True)
class SkillRemoved(DomainEvent):
    skill_id: int
