from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from ...shared.prompt_blocks import visible_text
from .role_card import DEFAULT_EMOJI, role_emoji, role_name

MAX_DESKS = 8
MAX_ROUTINE = 4000
MAX_ALLOWED_TOOLS = 1000  # not a limit to run into: all of them go on one command line, so not endless
MAX_SKILLS = 8
MAX_RULE = 500
_RULE_SHAPE = re.compile(r"[A-Za-z][A-Za-z0-9_]*(\([^()]+\))?")
_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


class PermissionMode(str, Enum):
    DEFAULT = "default"
    ACCEPT_EDITS = "acceptEdits"
    BYPASS = "bypassPermissions"
    PLAN = "plan"

    @classmethod
    def parse(cls, raw: str) -> PermissionMode:
        try:
            return cls(raw)
        except ValueError:
            raise Invalid(f"permission_mode는 {sorted(m.value for m in cls)} 중 하나여야 해요.") from None


class Status(str, Enum):
    IDLE = "idle"
    WORKING = "working"
    ERROR = "error"


@dataclass(frozen=True)
class AvatarLook:
    skin: str = "#FFD9B8"
    hair: str = "#5B3A29"
    hair_style: int = 0
    shirt: str = "#7CC6FE"

    def __post_init__(self) -> None:
        for color in (self.skin, self.hair, self.shirt):
            if not _HEX.match(color):
                raise Invalid(f"색은 #RRGGBB 형식이어야 해요: {color}")
        if not 0 <= self.hair_style <= 3:
            raise Invalid("머리 모양은 0~3 중 하나예요.")


def allocate_desk(taken: set[int]) -> int:
    """Domain service: first free desk in the office."""
    for desk in range(MAX_DESKS):
        if desk not in taken:
            return desk
    raise Conflict(f"책상이 꽉 찼어요 (최대 {MAX_DESKS}명).")


def _routine(text: str) -> str:
    text = visible_text(text).strip()
    if len(text) > MAX_ROUTINE:
        raise Invalid(f"기본 업무는 {MAX_ROUTINE}자까지 적을 수 있어요.")
    return text


def allowed_tool_rule(rule: str) -> str:
    """A permission rule the claude CLI understands, e.g. `Bash(npm test)` or `WebFetch(domain:example.com)`."""
    rule = rule.strip()
    if not rule or len(rule) > MAX_RULE or not rule.isprintable():
        raise Invalid(f"허용 규칙은 한 줄, {MAX_RULE}자까지예요.")
    # a tool name, optionally with one (...) specifier: nothing that could split into more rules or more CLI flags
    if not _RULE_SHAPE.fullmatch(rule) or "," in rule:
        raise Invalid("허용 규칙 모양이 올바르지 않아요. 예: Bash(npm test)")
    return rule


def _required(value: str, what: str) -> str:
    if not value.strip():
        raise Invalid(f"{what}을(를) 입력해 주세요.")
    return value.strip()


@dataclass
class Employee:
    """Aggregate root: an agent with a desk in one office."""

    office_id: int
    name: str
    role: str
    persona: str
    model: str
    permission_mode: PermissionMode
    look: AvatarLook
    desk: int
    routine: str = ""  # the default work order for this employee ("▶ 기본 업무")
    role_emoji: str = DEFAULT_EMOJI  # copied from the role card when hired: removing the card changes nothing
    allowed_tools: list[str] = field(default_factory=list)  # "항상 허용": passed to claude as --allowedTools
    skills: list[int] = field(default_factory=list)  # 🧰 skill library ids (only reviewed ones get attached)
    is_lead: bool = False  # 👑 팀장: takes the office's issues and runs its meetings (one per office)
    status: Status = Status.IDLE
    session_id: Optional[str] = None  # claude session resumed between tasks
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)

    @classmethod
    def hire(
        cls,
        office_id: int,
        taken_desks: set[int],
        *,
        name: str,
        role: str,
        persona: str,
        model: str,
        permission_mode: PermissionMode,
        look: AvatarLook,
        routine: str = "",
        emoji: str = "",
    ) -> Employee:
        return cls(
            office_id=office_id,
            name=_required(name, "이름"),
            role=role_name(role),
            persona=visible_text(persona).strip(),
            model=_required(model, "모델"),
            permission_mode=permission_mode,
            look=look,
            desk=allocate_desk(taken_desks),
            routine=_routine(routine),
            role_emoji=role_emoji(emoji),
        )

    # ---- profile ----

    def update_profile(
        self,
        *,
        name: Optional[str] = None,
        role: Optional[str] = None,
        emoji: Optional[str] = None,
        persona: Optional[str] = None,
        model: Optional[str] = None,
        permission_mode: Optional[PermissionMode] = None,
        look: Optional[AvatarLook] = None,
        routine: Optional[str] = None,
        allowed_tools: Optional[list[str]] = None,
    ) -> None:
        if name is not None:
            self.name = _required(name, "이름")
        if role is not None and role.strip() != self.role:  # a role from before the length rule may stay as it is
            self.role = role_name(role)
        if emoji is not None:
            self.role_emoji = role_emoji(emoji)
        if persona is not None:
            self.persona = visible_text(persona).strip()
        if model is not None:
            self.model = _required(model, "모델")
        if permission_mode is not None:
            self.permission_mode = permission_mode
        if look is not None:
            self.look = look
        if routine is not None:
            self.routine = _routine(routine)
        if allowed_tools is not None:
            self.allowed_tools = []
            for rule in allowed_tools:
                self.allow_tool(rule)
        if self.status is Status.ERROR:  # being looked after clears the error face
            self.status = Status.IDLE

    def appoint_lead(self) -> None:
        self.is_lead = True

    def step_down(self) -> None:
        self.is_lead = False

    def allow_tool(self, rule: str) -> None:
        """Remember an "항상 허용" rule. Adding one that is already there changes nothing."""
        rule = allowed_tool_rule(rule)
        if rule in self.allowed_tools:
            return
        if len(self.allowed_tools) >= MAX_ALLOWED_TOOLS:
            raise Conflict(f"항상 허용은 {MAX_ALLOWED_TOOLS}개까지예요. 안 쓰는 것을 지워 주세요.")
        self.allowed_tools = [*self.allowed_tools, rule]

    def set_skills(self, skill_ids: list[int], usable: set[int]) -> None:
        """Attach skills. New ones must be reviewed and in use; ones already attached may stay while turned off."""
        ids = list(dict.fromkeys(skill_ids))
        if len(ids) > MAX_SKILLS:
            raise Invalid(f"스킬은 한 직원에 {MAX_SKILLS}개까지 붙일 수 있어요.")
        if any(i not in usable and i not in self.skills for i in ids):
            raise Invalid("검토를 마친(사용 중인) 스킬만 붙일 수 있어요.")
        self.skills = ids

    def detach_skill(self, skill_id: int) -> bool:
        if skill_id not in self.skills:
            return False
        self.skills = [i for i in self.skills if i != skill_id]
        return True

    def move_to_desk(self, desk: int, taken_by_others: set[int]) -> None:
        if not 0 <= desk < MAX_DESKS:
            raise Invalid(f"책상 번호는 0~{MAX_DESKS - 1} 사이예요.")
        if desk in taken_by_others:
            raise Conflict("이미 다른 직원이 쓰는 책상이에요.")
        self.desk = desk

    # ---- work lifecycle (driven by the work context's events) ----

    def start_working(self) -> None:
        self.status = Status.WORKING

    def finish_working(self, succeeded: bool) -> None:
        self.status = Status.IDLE if succeeded else Status.ERROR

    def remember_session(self, session_id: Optional[str]) -> None:
        self.session_id = session_id

    def reset_after_restart(self) -> None:
        self.status = Status.IDLE

    def ensure_can_leave(self) -> None:
        if self.status is Status.WORKING:
            raise Conflict("일하는 중인 직원은 내보낼 수 없어요. 업무를 먼저 취소해 주세요.")
