"""🎁 꾸러미: an example of one kind of work — an office (icon, name, goal, 일 메모), the employees it needs and its
📋 recipes — that the owner copies and then changes. Not a category list: after it is made it is an ordinary office.

A kit is a JSON file that ships with the app. Reading it checks its shape here; making it goes through the office,
staff and work use cases, which check everything again. Docs: docs/specs/2026-12-20-my-work.md
Pure Python."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from ...shared.domain import Invalid
from ...shared.prompt_blocks import visible_text

MAX_ROLES = 6
MAX_RECIPES = 5
MAX_FOLDER_NAME = 40
# a kit sent by the preview (a ✨ draft the owner changed) is read like a file: sizes are capped here, before
# anything is made (the use cases check again)
MAX_TEXT = 4000
MAX_LINE = 60
MAX_NODES = 8
MAX_EDGES = 16
MAX_FIELDS = 5
MODELS = ("haiku", "sonnet", "opus")
RESULT_FORMATS = ("plain", "blog", "youtube")
_ID = re.compile(r"[a-z0-9-]{1,40}")
_KEY = re.compile(r"[a-z0-9]{1,20}")
_NOT_IN_FOLDER_NAMES = re.compile(r'[\\/:*?"<>|]')


@dataclass(frozen=True)
class KitRole:
    key: str  # what the recipe nodes point at
    name: str  # the employee's name
    role: str
    emoji: str
    persona: str
    model: str
    access: str  # 📋 권한 묶음
    look: tuple[str, str, int, str]  # skin, hair, hair style, shirt


@dataclass(frozen=True)
class KitNode:
    id: str
    role: str  # a KitRole.key
    prompt: str
    confirm: bool
    x: int
    y: int


@dataclass(frozen=True)
class KitRecipe:
    title: str
    about: str
    fields: dict[str, tuple[str, str]]  # blank → (hint, example)
    nodes: tuple[KitNode, ...]
    edges: tuple[tuple[str, str], ...]
    deliverable: Optional[str]
    publish_to: Optional[tuple[str, str]] = None  # 📤 (kind, branch blank)
    publish_stage: str = "ready"  # ready / confirm (🤖 auto only from the app's suggestion, never from a kit)
    result_format: str = "plain"  # 🎁 결과물 모양: plain / blog / youtube


@dataclass(frozen=True)
class Kit:
    id: str
    icon: str
    name: str
    goal: str
    brief: str
    theme: str
    own_folder: bool  # True: the owner picks the folder (a project they already have), no folder is made
    roles: tuple[KitRole, ...]
    recipes: tuple[KitRecipe, ...]


def _str(d: dict[str, Any], key: str, default: Optional[str] = None, limit: int = MAX_LINE) -> str:
    value = d.get(key, default)
    if not isinstance(value, str):
        raise Invalid(f"꾸러미의 {key}가 글자가 아니에요.")
    if len(value) > limit:
        raise Invalid(f"꾸러미의 {key}가 너무 길어요({limit}자까지).")
    return visible_text(value)


def _int(d: dict[str, Any], key: str, default: int = 0) -> int:
    value = d.get(key, default)
    if type(value) is not int:
        raise Invalid(f"꾸러미의 {key}가 숫자가 아니에요.")
    return value


def _list(d: dict[str, Any], key: str) -> list[Any]:
    value = d.get(key, [])
    if not isinstance(value, list):
        raise Invalid(f"꾸러미의 {key}가 목록이 아니에요.")
    return value


def _role(d: Any) -> KitRole:
    if not isinstance(d, dict):
        raise Invalid("꾸러미의 직원 모양이 이상해요.")
    key = _str(d, "key")
    if not _KEY.fullmatch(key):
        raise Invalid("꾸러미의 직원 key가 올바르지 않아요.")
    model = _str(d, "model", "sonnet")
    if model not in MODELS:
        raise Invalid(f"꾸러미의 모델은 {', '.join(MODELS)} 중 하나예요.")
    look = d.get("look", {})
    if not isinstance(look, dict):
        raise Invalid("꾸러미의 직원 모습이 이상해요.")
    return KitRole(
        key=key,
        name=_str(d, "name"),
        role=_str(d, "role"),
        emoji=_str(d, "emoji", ""),
        persona=_str(d, "persona", "", MAX_TEXT),
        model=model,
        access=_str(d, "access"),
        look=(
            _str(look, "skin", "#FFD9B8"),
            _str(look, "hair", "#5B3A29"),
            _int(look, "hair_style"),
            _str(look, "shirt", "#7CC6FE"),
        ),
    )


def _recipe(d: Any, roles: set[str]) -> KitRecipe:
    if not isinstance(d, dict):
        raise Invalid("꾸러미의 레시피 모양이 이상해요.")
    nodes = []
    if len(_list(d, "nodes")) > MAX_NODES or len(_list(d, "edges")) > MAX_EDGES:
        raise Invalid(f"꾸러미의 레시피는 노드 {MAX_NODES}개, 화살표 {MAX_EDGES}개까지예요.")
    for n in _list(d, "nodes"):
        if not isinstance(n, dict):
            raise Invalid("꾸러미의 노드 모양이 이상해요.")
        if "grants" in n:  # 🔑 only the owner gives a step grants, never a kit
            raise Invalid("꾸러미의 단계에는 허락(grants)을 넣을 수 없어요.")
        role = _str(n, "role")
        if role not in roles:
            raise Invalid(f"꾸러미의 노드가 없는 직원({role})을 가리켜요.")
        nodes.append(
            KitNode(
                _str(n, "id"),
                role,
                _str(n, "prompt", limit=MAX_TEXT),
                n.get("confirm", False) is True,
                _int(n, "x"),
                _int(n, "y"),
            )
        )
    edges = []
    for e in _list(d, "edges"):
        if not isinstance(e, dict):
            raise Invalid("꾸러미의 화살표 모양이 이상해요.")
        edges.append((_str(e, "source"), _str(e, "target")))
    raw_fields = d.get("fields", {})
    if (
        not isinstance(raw_fields, dict)
        or len(raw_fields) > MAX_FIELDS
        or not all(isinstance(v, dict) for v in raw_fields.values())
    ):
        raise Invalid("꾸러미의 채울 칸 안내 모양이 이상해요.")
    fields = {str(k)[:MAX_LINE]: (_str(v, "hint", ""), _str(v, "example", "", 200)) for k, v in raw_fields.items()}
    deliverable = d.get("deliverable")
    if deliverable is not None and (not isinstance(deliverable, str) or deliverable not in {n.id for n in nodes}):
        raise Invalid("꾸러미의 결과물 노드가 없어요.")
    publish = d.get("publish")
    target, stage = None, "ready"
    if publish is not None:
        if not isinstance(publish, dict) or not isinstance(publish.get("to"), dict):
            raise Invalid("꾸러미의 발행 설정 모양이 이상해요.")
        target = (_str(publish["to"], "kind"), _str(publish["to"], "branch_blank"))
        stage = _str(publish, "stage", "confirm")
        if stage not in ("ready", "confirm"):
            raise Invalid("꾸러미의 발행 단계는 ready나 confirm이에요.")
    result_format = _str(d, "result_format", "plain")
    if result_format not in RESULT_FORMATS:
        raise Invalid(f"꾸러미의 결과물 모양은 {', '.join(RESULT_FORMATS)} 중 하나예요.")
    return KitRecipe(
        _str(d, "title"),
        _str(d, "about", "", 200),
        fields,
        tuple(nodes),
        tuple(edges),
        deliverable,
        target,
        stage,
        result_format,
    )


def read_kit(d: Any) -> Kit:
    """A kit file's content, checked for shape (not trusted to be right: the use cases check it again)."""
    if not isinstance(d, dict):
        raise Invalid("꾸러미 파일 모양이 이상해요.")
    kit_id = _str(d, "id")
    if not _ID.fullmatch(kit_id):
        raise Invalid("꾸러미 id가 올바르지 않아요.")
    roles = tuple(_role(r) for r in _list(d, "roles"))
    keys = [r.key for r in roles]
    if not 1 <= len(roles) <= MAX_ROLES or len(set(keys)) != len(keys):
        raise Invalid(f"꾸러미의 직원은 1~{MAX_ROLES}명, key는 서로 달라야 해요.")
    recipes = tuple(_recipe(r, set(keys)) for r in _list(d, "recipes"))
    if not 1 <= len(recipes) <= MAX_RECIPES:
        raise Invalid(f"꾸러미의 레시피는 1~{MAX_RECIPES}개예요.")
    return Kit(
        id=kit_id,
        icon=_str(d, "icon", "🏠"),
        name=_str(d, "name"),
        goal=_str(d, "goal", "", 200),
        brief=_str(d, "brief", "", MAX_TEXT),
        theme=_str(d, "theme", "mint"),
        own_folder=d.get("own_folder", False) is True,
        roles=roles,
        recipes=recipes,
    )


def kit_doc(kit: Kit) -> dict[str, Any]:
    """A kit in its file's shape: `read_kit(kit_doc(k)) == k`."""
    return {
        "id": kit.id,
        "icon": kit.icon,
        "name": kit.name,
        "goal": kit.goal,
        "brief": kit.brief,
        "theme": kit.theme,
        "own_folder": kit.own_folder,
        "roles": [
            {
                "key": r.key,
                "name": r.name,
                "role": r.role,
                "emoji": r.emoji,
                "persona": r.persona,
                "model": r.model,
                "access": r.access,
                "look": {"skin": r.look[0], "hair": r.look[1], "hair_style": r.look[2], "shirt": r.look[3]},
            }
            for r in kit.roles
        ],
        "recipes": [
            {
                "title": r.title,
                "about": r.about,
                "fields": {k: {"hint": h, "example": e} for k, (h, e) in r.fields.items()},
                "nodes": [
                    {"id": n.id, "role": n.role, "prompt": n.prompt, "confirm": n.confirm, "x": n.x, "y": n.y}
                    for n in r.nodes
                ],
                "edges": [{"source": a, "target": b} for a, b in r.edges],
                "deliverable": r.deliverable,
                **({"result_format": r.result_format} if r.result_format != "plain" else {}),
                **(
                    {
                        "publish": {
                            "to": {"kind": r.publish_to[0], "branch_blank": r.publish_to[1]},
                            "stage": r.publish_stage,
                        }
                    }
                    if r.publish_to
                    else {}
                ),
            }
            for r in kit.recipes
        ],
    }


# ---------- the folder a kit's office works in ----------


def folder_name(name: str) -> str:
    """An office name as a folder name: no path or forbidden characters, no hidden-file dot, short."""
    kept = "".join(c for c in name if unicodedata.category(c) not in ("Cc", "Cf"))
    text = " ".join(_NOT_IN_FOLDER_NAMES.sub("-", kept).split()).lstrip(". ").rstrip(". ")
    return text[:MAX_FOLDER_NAME].rstrip(". ") or "내 일"


def pick_folder(root: Path, name: str, used: set[str], free: Callable[[Path], bool]) -> Path:
    """`root/<name>`, or `<name>-2`, `-3`… : the first that no office uses and that is new or an empty folder."""
    base = folder_name(name)
    for i in range(1, 100):
        path = root / (base if i == 1 else f"{base}-{i}")
        if str(path) not in used and free(path):
            return path
    raise Invalid("쓸 수 있는 폴더 이름을 찾지 못했어요. 이름을 바꿔 주세요.")
