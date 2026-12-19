"""🧩 워크플로우: a saved picture of employee nodes joined by arrows (A → B: B starts when A is done and gets A's
result). Branches (one node, many next) and joins (many before, one node) are fine; loops are not.

The order and every node's work order are the owner's own words: an agent's output never picks who runs next.
Pure Python."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Optional

from ...shared.domain import Invalid, utcnow
from ...shared.prompt_blocks import visible_text

MAX_NODES = 8
MAX_EDGES = 16
MAX_PROMPT = 4000
MAX_TITLE = 40
MAX_BLANKS = 5
MAX_BLANK_NAME = 20
MAX_BLANK_VALUE = 1000
MAX_POSITION = 4000
MAX_FILLED_PROMPT = 8000  # an order with its blanks filled in

_NODE_ID = re.compile(r"[A-Za-z0-9]{1,12}")
BLANK = re.compile(r"\{([\w ]{1," + str(MAX_BLANK_NAME) + r"})\}")


@dataclass(frozen=True)
class Node:
    id: str
    employee_id: Optional[int]  # None: not picked yet, or the employee left the office
    prompt: str
    confirm: bool = False  # ✋ the owner looks at the result before the next nodes start
    x: int = 0
    y: int = 0

    @classmethod
    def of(
        cls, id: str, employee_id: Optional[int], prompt: str, confirm: bool = False, x: int = 0, y: int = 0
    ) -> Node:
        if not _NODE_ID.fullmatch(id):
            raise Invalid("노드 이름이 올바르지 않아요.")
        text = visible_text(prompt).strip()
        if len(text) > MAX_PROMPT:
            raise Invalid(f"노드의 할 일은 {MAX_PROMPT}자까지 적을 수 있어요.")
        if not (0 <= x <= MAX_POSITION and 0 <= y <= MAX_POSITION):
            raise Invalid("노드 위치가 캔버스 밖이에요.")
        return cls(id, employee_id, text, confirm, x, y)


@dataclass(frozen=True)
class Edge:
    source: str
    target: str


# ---------- the picture ----------


def parents(edges: Iterable[Edge], node_id: str) -> list[str]:
    return [e.source for e in edges if e.target == node_id]


def topological(nodes: Iterable[Node], edges: Iterable[Edge]) -> Optional[list[str]]:
    """Node ids in an order where every arrow points forward; None if there is a loop."""
    ids = [n.id for n in nodes]
    edges = list(edges)
    before = {i: sum(1 for e in edges if e.target == i) for i in ids}
    ready = [i for i in ids if before[i] == 0]
    out: list[str] = []
    while ready:
        i = ready.pop(0)
        out.append(i)
        for e in edges:
            if e.source == i:
                before[e.target] -= 1
                if before[e.target] == 0:
                    ready.append(e.target)
    return out if len(out) == len(ids) else None


def joined(nodes: Iterable[Node], edges: Iterable[Edge]) -> bool:
    """Every node is reachable from every other one along arrows in either direction (no loose node)."""
    ids = [n.id for n in nodes]
    if len(ids) <= 1:
        return True
    near: dict[str, set[str]] = {i: set() for i in ids}
    for e in edges:
        near[e.source].add(e.target)
        near[e.target].add(e.source)
    seen, todo = {ids[0]}, [ids[0]]
    while todo:
        for j in near[todo.pop()] - seen:
            seen.add(j)
            todo.append(j)
    return len(seen) == len(ids)


def check_picture(nodes: tuple[Node, ...], edges: tuple[Edge, ...]) -> None:
    if not 1 <= len(nodes) <= MAX_NODES:
        raise Invalid(f"노드는 1~{MAX_NODES}개로 그려 주세요.")
    if len(edges) > MAX_EDGES:
        raise Invalid(f"화살표는 {MAX_EDGES}개까지 그릴 수 있어요.")
    ids = {n.id for n in nodes}
    if len(ids) != len(nodes):
        raise Invalid("같은 이름의 노드가 둘 있어요.")
    if any(e.source not in ids or e.target not in ids for e in edges):
        raise Invalid("화살표가 없는 노드를 가리켜요.")
    if any(e.source == e.target for e in edges):
        raise Invalid("노드에서 자기 자신으로 가는 화살표는 그릴 수 없어요.")
    if len(set(edges)) != len(edges):
        raise Invalid("같은 화살표가 두 번 있어요.")
    if topological(nodes, edges) is None:
        raise Invalid("화살표가 빙글 도는 길(고리)이 있어요. 워크플로우는 한쪽으로만 흘러야 해요.")


def blanks_in(text: str) -> list[str]:
    """`{주제}` → "주제", in the order they appear, each once."""
    out: list[str] = []
    for m in BLANK.finditer(text):
        name = m.group(1).strip()
        if name and name not in out:
            out.append(name)
    return out


def fill(text: str, values: Mapping[str, str]) -> str:
    def put(m: re.Match[str]) -> str:
        name = m.group(1).strip()
        return values[name] if name in values else m.group(0)

    return BLANK.sub(put, text)


def _title(title: str) -> str:
    text = " ".join(visible_text(title).split())
    if not text:
        raise Invalid("워크플로우 이름을 적어 주세요.")
    if len(text) > MAX_TITLE:
        raise Invalid(f"이름은 {MAX_TITLE}자까지 적을 수 있어요.")
    return text


@dataclass
class Workflow:
    """Aggregate root: one saved workflow. Saving an unfinished picture is fine; running needs a finished one."""

    office_id: int
    title: str
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...] = ()
    version: int = 1  # bumped by every change: a save from an older picture is refused
    id: Optional[int] = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)

    @classmethod
    def create(cls, office_id: int, title: str, nodes: Iterable[Node], edges: Iterable[Edge]) -> Workflow:
        nodes, edges = tuple(nodes), tuple(edges)
        check_picture(nodes, edges)
        wf = cls(office_id=office_id, title=_title(title), nodes=nodes, edges=edges)
        wf.blanks()  # too many blanks is refused now, not when it runs
        return wf

    def edit(self, title: str, nodes: Iterable[Node], edges: Iterable[Edge]) -> None:
        nodes, edges = tuple(nodes), tuple(edges)
        check_picture(nodes, edges)
        title = _title(title)
        old = self.nodes
        self.nodes = nodes
        try:
            self.blanks()
        except Invalid:
            self.nodes = old
            raise
        self.title, self.edges = title, edges
        self._touch()

    def blanks(self) -> list[str]:
        names: list[str] = []
        for n in self.nodes:
            names += [b for b in blanks_in(n.prompt) if b not in names]
        if len(names) > MAX_BLANKS:
            raise Invalid(f"빈칸({{이름}})은 {MAX_BLANKS}개까지 둘 수 있어요.")
        return names

    def problems(self, members: set[int]) -> list[str]:
        """Why it can't run now (empty: it can). `members`: who works in this office now."""
        out: list[str] = []
        if any(n.employee_id is None or n.employee_id not in members for n in self.nodes):
            out.append("직원이 정해지지 않은 노드가 있어요.")
        if any(not n.prompt for n in self.nodes):
            out.append("할 일이 비어 있는 노드가 있어요.")
        if not joined(self.nodes, self.edges):
            out.append("화살표로 이어지지 않은 노드가 있어요.")
        return out

    def filled(self, inputs: Mapping[str, str], members: set[int]) -> tuple[tuple[Node, ...], dict[str, str]]:
        """The nodes as they run (blanks filled in) and the cleaned values used. Refuses a picture that can't
        run."""
        problems = self.problems(members)
        if problems:
            raise Invalid(problems[0])
        values: dict[str, str] = {}
        for name in self.blanks():
            value = visible_text(str(inputs.get(name, ""))).strip()
            if not value:
                raise Invalid(f"빈칸 '{name}'을(를) 채워 주세요.")
            if len(value) > MAX_BLANK_VALUE:
                raise Invalid(f"빈칸 '{name}'은(는) {MAX_BLANK_VALUE}자까지 적을 수 있어요.")
            values[name] = value
        nodes = tuple(replace(n, prompt=fill(n.prompt, values)) for n in self.nodes)
        if any(len(n.prompt) > MAX_FILLED_PROMPT for n in nodes):
            raise Invalid(f"빈칸을 채운 할 일이 너무 길어요. 노드마다 {MAX_FILLED_PROMPT}자까지예요.")
        return nodes, values

    def forget(self, employee_id: int) -> bool:
        """The employee left the office: their nodes wait for someone else. True if any node changed."""
        if not any(n.employee_id == employee_id for n in self.nodes):
            return False
        self.nodes = tuple(replace(n, employee_id=None) if n.employee_id == employee_id else n for n in self.nodes)
        self._touch()
        return True

    def _touch(self) -> None:
        self.version += 1
        self.updated_at = utcnow()
