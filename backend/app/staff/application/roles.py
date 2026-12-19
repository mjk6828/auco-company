"""📇 직무 카드 use cases. Docs: docs/specs/2026-12-19-custom-roles.md"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Conflict, NotFound, iso
from ...shared.events import EventBus
from ..domain import role_draft
from ..domain.events import RoleCardChanged, RoleCardRemoved
from ..domain.ports import RoleCardRepository, RoleWriter, SkillLibrary
from ..domain.role_card import BUILTIN_ROLES, RoleCard, recommend_by_names, role_name


@dataclass(frozen=True)
class RoleView:
    """A role to hire from: a built-in one (`id` None) or one of the owner's cards."""

    id: Optional[int]
    builtin: bool
    name: str
    emoji: str
    persona: str
    routine: str
    skills: list[int]  # what the card keeps (built-in roles keep none)
    recommended_skills: list[int]  # usable skills to pre-check when hiring with this role
    updated_at: Optional[str]


def card_view(c: RoleCard, usable: set[int]) -> RoleView:
    return RoleView(
        id=c.id,
        builtin=False,
        name=c.name,
        emoji=c.emoji,
        persona=c.persona,
        routine=c.routine,
        skills=list(c.skills),
        recommended_skills=[i for i in c.skills if i in usable],
        updated_at=iso(c.updated_at),
    )


@dataclass(frozen=True)
class RoleDraft:
    name: str
    emoji: str = ""
    persona: str = ""
    routine: str = ""
    skills: tuple[int, ...] = ()


@dataclass(frozen=True)
class RolePatch:
    name: Optional[str] = None
    emoji: Optional[str] = None
    persona: Optional[str] = None
    routine: Optional[str] = None
    skills: Optional[list[int]] = None


def _load(repo: RoleCardRepository, card_id: int) -> RoleCard:
    c = repo.get(card_id)
    if c is None:
        raise NotFound("직무를 찾을 수 없어요.")
    return c


class ListRoles:
    def __init__(self, repo: RoleCardRepository, skills: SkillLibrary) -> None:
        self.repo, self.skills = repo, skills

    def __call__(self) -> list[RoleView]:
        listing = [(s.id, s.slug, s.name) for s in self.skills.usable_listing()]
        usable = {i for i, _, _ in listing}
        builtins = [
            RoleView(
                id=None,
                builtin=True,
                name=r.name,
                emoji=r.emoji,
                persona=r.persona,
                routine=r.routine,
                skills=[],
                recommended_skills=recommend_by_names(r.skill_names, listing),
                updated_at=None,
            )
            for r in BUILTIN_ROLES
        ]
        return builtins + [card_view(c, usable) for c in self.repo.list_all()]


class CreateRole:
    def __init__(self, repo: RoleCardRepository, skills: SkillLibrary, bus: EventBus) -> None:
        self.repo, self.skills, self.bus = repo, skills, bus

    async def __call__(self, d: RoleDraft) -> RoleView:
        existing = [c.name for c in self.repo.list_all()]
        card = RoleCard.create(name=d.name, emoji=d.emoji, persona=d.persona, routine=d.routine, existing=existing)
        usable = self.skills.usable(list(d.skills))
        if d.skills:
            card.set_skills(list(d.skills), usable)
        self.repo.add(card)
        await self.bus.publish(RoleCardChanged(card=card))
        return card_view(card, usable)


class UpdateRole:
    def __init__(self, repo: RoleCardRepository, skills: SkillLibrary, bus: EventBus) -> None:
        self.repo, self.skills, self.bus = repo, skills, bus

    async def __call__(self, card_id: int, p: RolePatch) -> RoleView:
        card = _load(self.repo, card_id)
        others = [c.name for c in self.repo.list_all() if c.id != card_id]
        card.edit(name=p.name, emoji=p.emoji, persona=p.persona, routine=p.routine, others=others)
        if p.skills is not None:
            card.set_skills(p.skills, self.skills.usable(p.skills))
        self.repo.save(card)
        await self.bus.publish(RoleCardChanged(card=card))
        return card_view(card, self.skills.usable(card.skills))


class DeleteRole:
    """Employees hired from the card keep what they copied."""

    def __init__(self, repo: RoleCardRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def __call__(self, card_id: int) -> None:
        _load(self.repo, card_id)
        self.repo.delete(card_id)
        await self.bus.publish(RoleCardRemoved(card_id=card_id))


class DetachSkillFromRoles:
    """A skill left the library: no card recommends it."""

    def __init__(self, repo: RoleCardRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def __call__(self, skill_id: int) -> None:
        changed = []
        for card in self.repo.list_all():  # no await until every row is written: nothing read here goes stale
            if card.detach_skill(skill_id):
                self.repo.save(card)
                changed.append(card)
        for card in changed:
            fresh = self.repo.get(card.id)  # type: ignore[arg-type]  # an edit may have landed while we published
            if fresh is not None:
                await self.bus.publish(RoleCardChanged(card=fresh))


@dataclass(frozen=True)
class DraftView:
    emoji: str
    persona: str
    routine: str
    skills: list[int]


class DraftRole:
    """✨ AI로 채우기: one draft at a time, never saved (the owner edits it and presses 저장)."""

    def __init__(self, writer: RoleWriter, skills: SkillLibrary) -> None:
        self.writer, self.skills = writer, skills
        self._busy = asyncio.Lock()

    async def __call__(self, name: str, about: str = "") -> DraftView:
        checked_name, checked_about = role_name(name), role_draft.about_text(about)
        if self._busy.locked():
            raise Conflict("이미 초안을 쓰고 있어요. 끝나면 다시 눌러 주세요.")
        async with self._busy:
            listing = self.skills.usable_listing()
            raw = await self.writer.write(
                role_draft.SYSTEM, role_draft.prompt(checked_name, checked_about, listing), role_draft.SCHEMA
            )
            d = role_draft.read(raw, listing)
            return DraftView(d.emoji, d.persona, d.routine, d.skills)
