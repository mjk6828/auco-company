"""📋 권한 묶음: named starting permissions for an employee, so someone who doesn't code never picks a permission
mode or an allow list. A kit (🎁) or the hire form names one; after hiring it is an ordinary employee whose
permissions can be changed as usual. No kit bypasses permissions. Docs: docs/specs/2026-12-20-my-work.md
Pure Python."""

from __future__ import annotations

from dataclasses import dataclass

from ...shared.domain import Invalid
from .employee import PermissionMode


@dataclass(frozen=True)
class Access:
    key: str
    label: str  # shown on the hire form and the kit preview
    about: str
    permission_mode: PermissionMode
    allowed_tools: tuple[str, ...]


ACCESS: dict[str, Access] = {
    a.key: a
    for a in (
        Access(
            "research",
            "자료 찾기",
            "인터넷 검색은 묻지 않고, 새 사이트를 읽을 때와 파일을 고칠 때는 물어봐요.",
            PermissionMode.DEFAULT,
            ("WebSearch",),
        ),
        Access(
            "write",
            "글쓰기",
            "인터넷 검색과 사무실 폴더 안에서 파일을 만들고 고치는 일은 묻지 않고, "
            "새 사이트를 읽거나 그 밖의 명령을 실행할 때는 물어봐요.",
            PermissionMode.ACCEPT_EDITS,
            ("WebSearch",),
        ),
        Access(
            "develop",
            "개발",
            "파일을 고치거나 명령을 실행할 때마다 물어봐요. 자주 쓰는 명령은 '항상 허용'으로 둘 수 있어요.",
            PermissionMode.DEFAULT,
            (),
        ),
    )
}


def access(key: str) -> Access:
    try:
        return ACCESS[key]
    except KeyError:
        raise Invalid(f"권한 묶음은 {', '.join(ACCESS)} 중 하나여야 해요.") from None
