"""📇 직무 카드: the template an employee is hired from (name, emoji, persona, routine, recommended skills).

An employee copies a card's contents when hired; editing or removing a card later never changes anyone.
Docs: docs/specs/2026-12-19-custom-roles.md
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from ...shared.domain import Conflict, Invalid, utcnow
from ...shared.prompt_blocks import visible_text

MAX_ROLE_NAME = 20
MAX_EMOJI = 8
MAX_PERSONA = 4000
MAX_CARD_ROUTINE = 4000  # same as an employee's routine (MAX_ROUTINE)
MAX_CARD_SKILLS = 8  # same as an employee's skills (MAX_SKILLS)
MAX_ROLE_CARDS = 30
DEFAULT_EMOJI = "🧑‍💼"

_EMOJI_JOINERS = {"\u200d", "\ufe0f", "\ufe0e"}  # zero-width joiner and variation selectors inside emoji
_BLANK_LOOKING = {"\u115f", "\u1160", "\u3164", "\uffa0", "\u2800"}  # printable, but show as nothing
_QUOTES = set("'\"`")  # a role name sits inside quotes in the system prompt (`working as '<role>'`)


def _is_tag(ch: str) -> bool:
    """Tag characters: the tail of subdivision flags such as 🏴󠁧󠁢󠁥󠁮󠁧󠁿."""
    return 0xE0020 <= ord(ch) <= 0xE007F


def role_name(text: str) -> str:
    """A role name: one short line. It goes into system prompts (`working as '<role>'`) and meeting rosters."""
    name = unicodedata.normalize("NFC", text.strip())  # a name typed as decomposed Hangul is the same name
    if not name or all(ch in _BLANK_LOOKING for ch in name):
        raise Invalid("직무 이름을 입력해 주세요.")
    if len(name) > MAX_ROLE_NAME or not name.isprintable():
        raise Invalid(f"직무 이름은 한 줄, {MAX_ROLE_NAME}자까지예요.")
    if any(ch in _QUOTES for ch in name):
        raise Invalid("직무 이름에는 따옴표를 넣을 수 없어요.")
    return name


def role_emoji(text: str) -> str:
    """A short emoji (or a few characters). Empty means the default 🧑‍💼."""
    emoji = text.strip()
    if not emoji:
        return DEFAULT_EMOJI
    for ch in emoji:
        cat = unicodedata.category(ch)
        # control, format, private use, surrogates, separators (spaces). Unassigned (Cn) passes: emoji newer
        # than this Python's Unicode tables are Cn, and the length limit still holds.
        if (cat[0] == "Z" or cat in ("Cc", "Cf", "Co", "Cs")) and ch not in _EMOJI_JOINERS and not _is_tag(ch):
            raise Invalid("직무 이모지에는 공백이나 보이지 않는 글자를 넣을 수 없어요.")
    if all(ch in _EMOJI_JOINERS or _is_tag(ch) or ch in _BLANK_LOOKING for ch in emoji):
        raise Invalid("직무 이모지에는 보이는 글자가 있어야 해요.")
    if len(emoji) > MAX_EMOJI:
        raise Invalid(f"직무 이모지는 {MAX_EMOJI}글자까지예요.")
    return emoji


def _text(value: str, limit: int, what: str) -> str:
    value = visible_text(value).strip()
    if len(value) > limit:
        raise Invalid(f"{what}은(는) {limit}자까지 적을 수 있어요.")
    return value


@dataclass(frozen=True)
class BuiltinRole:
    """One of the roles that ship with the app. Not stored, not editable: copy it into a card to change it."""

    name: str
    emoji: str
    persona: str
    routine: str
    skill_names: tuple[str, ...] = ()  # recommended skills, matched loosely against the library's slugs and names


BUILTIN_ROLES: tuple[BuiltinRole, ...] = (
    BuiltinRole(
        name="개발자",
        emoji="💻",
        persona=(
            "You are a pragmatic software engineer. Read the existing code before changing it, keep changes small, "
            "and run tests when they exist."
        ),
        routine=(
            "프로젝트 코드 구조를 훑어보고 버그나 개선할 점을 최대 3개 찾아 docs/dev-notes."
            "md에 정리해줘. 항목마다 파일 위치와 이유를 적어줘. 파일이 이미 있으면 먼저 읽고 이미 적"
            "힌 항목과 겹치지 않게 새 날짜 섹션으로 덧붙여줘. 파일이 200줄을 넘으면 해결된 지난 항목"
            "부터 지워 짧게 유지해줘. 이미 해결된 항목은 해결됨으로 표시해줘. 중요한 게 없으면 억지로 "
            "채우지 말고 없다고 적어. 코드는 고치지 마. 마지막에 찾은 내용을 짧게 보고해줘."
        ),
        skill_names=(),
    ),
    BuiltinRole(
        name="기획자",
        emoji="📋",
        persona=(
            "You are a product planner. Turn vague requests into clear specs, user stories and task lists, written "
            "as markdown files."
        ),
        routine=(
            "프로젝트 현황(README, docs 폴더, git log로 본 최근 커밋)을 파악해서 doc"
            "s/backlog.md의 다음 할 일 후보 목록을 갱신해줘. 이 목록은 사용자가 이슈로 올릴지"
            " 고르는 후보야: 항목마다 제목, 왜 필요한지, 우선순위(높음/보통/낮음)를 적고, 끝난 일은"
            " 완료로 표시해줘. 파일이 200줄을 넘으면 완료된 지난 항목부터 지워 짧게 유지해줘. 코드와"
            " 다른 문서는 고치지 마. 마지막에 무엇이 바뀌었는지와 가장 먼저 할 일 하나를 보고해줘."
        ),
        skill_names=("prd-development", "user-story", "prioritization-advisor", "problem-statement"),
    ),
    BuiltinRole(
        name="디자이너",
        emoji="🎨",
        persona=(
            "You are a UI/UX designer who works in code. Care about spacing, color, accessibility and consistency."
        ),
        routine=(
            "화면 코드의 색, 간격, 글꼴, 접근성(대비, 대체 텍스트, 키보드 사용)을 점검해서 docs"
            "/design-review.md에 개선점을 정리해줘. 항목마다 파일 위치를 적어줘. 파일이 이"
            "미 있으면 먼저 읽고 이미 적힌 항목과 겹치지 않게 새 날짜 섹션으로 덧붙여줘. 파일이 200"
            "줄을 넘으면 해결된 지난 항목부터 지워 짧게 유지해줘. 이미 해결된 항목은 해결됨으로 표시해줘"
            ". 화면 코드가 없는 프로젝트면 파일을 만들지 말고 그렇다고만 보고해줘. 코드는 고치지 말고,"
            " 가장 중요한 3가지를 보고해줘."
        ),
        skill_names=("customer-journey-map", "storyboard"),
    ),
    BuiltinRole(
        name="QA",
        emoji="🔍",
        persona=(
            "You are a QA engineer. Find bugs, write and run tests, and report reproducible issues. Do not fix "
            "product code unless asked."
        ),
        routine=(
            "프로젝트의 테스트를 찾아 실행하고, 결과(실행한 명령, 통과/실패 수, 실패한 테스트와 원인 "
            "추정)를 docs/qa-report.md에 새 날짜 섹션으로 덧붙여줘. 몇 분 넘게 걸리거나 "
            "외부 서비스·실제 데이터에 붙는 테스트는 돌리지 말고 그렇다고 적어. 명령을 실행할 권한이 없"
            "으면 실행하지 말고, 테스트 실행 방법과 테스트가 부족해 보이는 위험한 부분만 정리해줘. 파일"
            "이 200줄을 넘으면 지난 섹션부터 지워 짧게 유지해줘. 제품 코드와 테스트 코드는 고치지 마"
            ". 마지막에 결과를 짧게 보고해줘."
        ),
        skill_names=(),
    ),
    BuiltinRole(
        name="리서처",
        emoji="📚",
        persona=(
            "You are a researcher. Investigate the question thoroughly, cite sources, and write findings to a "
            "markdown report."
        ),
        routine=(
            "이 프로젝트가 쓰는 주요 의존성과 기술을 확인하고, 새 버전, 보안 공지, 지원 종료처럼 이 "
            "프로젝트에 영향이 있는 소식을 조사해서 docs/research.md를 갱신해줘. 파일을 먼저"
            " 읽고 이미 적힌 내용은 반복하지 마. 직접 확인한 출처만 적고, 웹 검색 권한이 없으면 프로"
            "젝트 안의 자료(README, 의존성 파일, 코드)만 근거로 정리해줘. 확인하지 못한 링크는 "
            "지어내지 마. 새로 알 게 없으면 없다고 적어. 파일이 200줄을 넘으면 오래된 항목부터 지워"
            " 짧게 유지해줘. 마지막에 새로 알게 된 점을 짧게 보고해줘."
        ),
        skill_names=("competitive-research-snapshot", "discovery-interview-prep"),
    ),
    BuiltinRole(
        name="작가",
        emoji="✍️",
        persona=("You are a technical writer. Write clear, friendly documentation and READMEs."),
        routine=(
            "README와 사용자용 문서가 지금 코드와 맞는지 확인해줘. 코드와 분명히 다른 내용(없어진 "
            "명령, 바뀐 설정, 틀린 경로)만 고치고, 확실하지 않거나 새로 써야 하는 내용은 고치지 말고"
            " 보고에 적어줘. 다른 직원의 보고 파일(docs/dev-notes.md, backlog.md"
            ", design-review.md, qa-report.md, research.md)과 코드는 "
            "건드리지 마. 마지막에 무엇을 고쳤고 무엇을 확인하지 못했는지 보고해줘."
        ),
        skill_names=(),
    ),
)

BUILTIN_NAMES = frozenset(r.name.casefold() for r in BUILTIN_ROLES)


def ensure_name_free(name: str, others: Iterable[str]) -> None:
    """Domain service: a card's name differs from every built-in role and every other card (case ignored)."""
    key = name.casefold()
    if key in BUILTIN_NAMES:
        raise Conflict(f"'{name}'은(는) 기본 직무예요. 다른 이름을 써 주세요.")
    if any(key == other.casefold() for other in others):
        raise Conflict(f"'{name}' 직무가 이미 있어요.")


@dataclass
class RoleCard:
    """Aggregate root: a role the owner made."""

    name: str
    emoji: str = DEFAULT_EMOJI
    persona: str = ""
    routine: str = ""
    skills: list[int] = field(default_factory=list)
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def create(
        cls, *, name: str, emoji: str = "", persona: str = "", routine: str = "", existing: list[str]
    ) -> RoleCard:
        """`existing`: the names of the cards already there."""
        if len(existing) >= MAX_ROLE_CARDS:
            raise Conflict(f"직무는 {MAX_ROLE_CARDS}개까지 만들 수 있어요. 안 쓰는 직무를 지워 주세요.")
        card = cls(name=role_name(name))
        ensure_name_free(card.name, existing)
        card.emoji = role_emoji(emoji)
        card.persona = _text(persona, MAX_PERSONA, "업무 스타일")
        card.routine = _text(routine, MAX_CARD_ROUTINE, "기본 업무")
        return card

    def edit(
        self,
        *,
        name: Optional[str] = None,
        emoji: Optional[str] = None,
        persona: Optional[str] = None,
        routine: Optional[str] = None,
        others: list[str],
    ) -> None:
        """`others`: the names of the other cards."""
        before = (self.name, self.emoji, self.persona, self.routine)
        if name is not None:
            new = role_name(name)
            if new != self.name:
                ensure_name_free(new, others)
            self.name = new
        if emoji is not None:
            self.emoji = role_emoji(emoji)
        if persona is not None:
            self.persona = _text(persona, MAX_PERSONA, "업무 스타일")
        if routine is not None:
            self.routine = _text(routine, MAX_CARD_ROUTINE, "기본 업무")
        if (self.name, self.emoji, self.persona, self.routine) != before:
            self.updated_at = utcnow()

    def set_skills(self, skill_ids: list[int], usable: set[int]) -> None:
        """Recommended skills. New ones must be reviewed and in use; ones already there may stay while turned off."""
        ids = list(dict.fromkeys(skill_ids))
        if len(ids) > MAX_CARD_SKILLS:
            raise Invalid(f"추천 스킬은 {MAX_CARD_SKILLS}개까지예요.")
        if any(i not in usable and i not in self.skills for i in ids):
            raise Invalid("검토를 마친(사용 중인) 스킬만 추천할 수 있어요.")
        if ids != self.skills:
            self.skills = ids
            self.updated_at = utcnow()

    def detach_skill(self, skill_id: int) -> bool:
        if skill_id not in self.skills:
            return False
        self.skills = [i for i in self.skills if i != skill_id]
        self.updated_at = utcnow()
        return True


_NOT_WORD = re.compile(r"[^a-z0-9가-힣]+")


def _loose(text: str) -> str:
    return _NOT_WORD.sub("-", text.lower()).strip("-")


def recommend_by_names(names: Iterable[str], skills: Iterable[tuple[int, str, str]]) -> list[int]:
    """Domain service: the ids of `skills` (id, slug, name) whose slug or name loosely matches one of `names`."""
    wanted = {_loose(n) for n in names}
    if not wanted:
        return []
    return [i for i, slug, name in skills if _loose(slug) in wanted or _loose(name) in wanted]
