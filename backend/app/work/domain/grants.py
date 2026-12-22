"""🔑 단계 허락: what a recipe step may do without asking (`Node.grants`). Only the owner adds one (the approval
card's button, the editor's chips); an agent, a kit or a ✨·💬 draft never does.

A grant is either an app bundle (`@git-save`: a fixed list of rules below, expanded when the step runs) or a rule an
approval card already makes (`Bash(<one exact command>)`, `WebFetch(domain:<site>)`, `WebSearch`). Rules with a
prefix (`Bash(git add:*)`) only ever come from the bundles here: the owner never types one.

Docs: docs/specs/2026-12-22-step-grants.md. Pure Python."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Optional

from ...shared.domain import Invalid
from .approval import _SHELL_PLUMBING, bash_rule, is_risky, webfetch_rule

MAX_GRANTS = 12  # per step, bundles included
MAX_COMMAND = 1000  # a longer command is never matched to a bundle

# 🧹 the fixed sentence for recipe steps' system prompt (our own words: an order, not data)
ONE_AT_A_TIME = (
    "셸 명령은 &&, ;, | 로 잇지 말고 한 번에 하나씩 실행하세요. 파일을 만들거나 고칠 때는 셸(printf, echo, cat >) "
    "대신 파일 도구(Write, Edit)를 쓰세요. 허락받지 않은 명령이 필요하면 그 이유를 결과에 적으세요."
)


@dataclass(frozen=True)
class GrantKind:
    key: str
    label: str
    about: str
    rules: tuple[str, ...]


_GIT_LOOK = (
    "Bash(git status)",
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(git show:*)",
    "Bash(git branch --show-current)",
)

# Never here: `git switch` (may drop uncommitted changes), `git branch` (deletes too), push / reset / clean / rebase /
# stash, and prefixes that run anything (`npm run:*`, `make:*`). Tests keep every rule off `is_risky` and `push`.
KINDS: tuple[GrantKind, ...] = (
    GrantKind("@git-look", "👀 git 살펴보기", "바뀐 내용과 기록을 읽기만 해요", _GIT_LOOK),
    GrantKind(
        "@git-save",
        "📝 git 새 브랜치에 기록",
        "새 브랜치를 만들고 파일을 담아 기록(커밋)해요. 올리기(push)는 하지 않아요",
        (
            *_GIT_LOOK,
            "Bash(git switch -c:*)",
            "Bash(git checkout -b:*)",
            "Bash(git add:*)",
            "Bash(git commit -m:*)",
        ),
    ),
    GrantKind("@mkdir", "📁 폴더 만들기", "새 폴더를 만들어요(지우지 않아요)", ("Bash(mkdir:*)",)),
)
_BY_KEY = {k.key: k for k in KINDS}


def kind(key: str) -> Optional[GrantKind]:
    return _BY_KEY.get(key)


def label(grant: str) -> Optional[str]:
    """A bundle's name on screen (None for a plain rule: the screen shows the rule's plain words)."""
    found = _BY_KEY.get(grant)
    return found.label if found else None


def expand(grants: Iterable[str]) -> tuple[str, ...]:
    """The claude rules a step's grants stand for (each once, in order)."""
    out: list[str] = []
    for g in grants:
        for rule in _BY_KEY[g].rules if g in _BY_KEY else (g,):
            if rule not in out:
                out.append(rule)
    return tuple(out)


def _single(command: str) -> Optional[str]:
    """The command if it is one plain command we may match against a prefix: one printable line, not too long, no
    chaining / pipes / substitution / redirects, nothing risky. None otherwise."""
    text = command.strip()
    if not text or not text.isprintable() or len(text) > MAX_COMMAND or text.startswith("-"):
        return None
    if _SHELL_PLUMBING.search(text) or is_risky(text):
        return None
    return text


def _matches(rule: str, command: str) -> bool:
    """Whether one `Bash(...)` rule covers a single plain command: exact, or `Bash(prefix:*)` with the command being
    the prefix or the prefix followed by a space (whole words only: `git add:*` never covers `git addx`)."""
    if not (rule.startswith("Bash(") and rule.endswith(")")):
        return False
    inner = rule[len("Bash(") : -1]
    if inner.endswith(":*"):
        prefix = inner[:-2]
        return command == prefix or command.startswith(prefix + " ")
    return command == inner


def covers(rules: Iterable[str], rule: Optional[str], tool: str, command: Optional[str] = None) -> bool:
    """Whether these rules let a request through without asking: its own "always allow" rule is among them, or (a
    shell command) one of them covers it as a single plain command."""
    rules = tuple(rules)
    if rule is not None and rule in rules:
        return True
    if tool != "Bash" or command is None:
        return False
    single = _single(command)
    return single is not None and any(_matches(r, single) for r in rules)


def kind_of(command: str) -> Optional[str]:
    """The first bundle that covers this shell command, if it is one plain command (never a risky or chained one)."""
    single = _single(command)
    if single is None:
        return None
    return next((k.key for k in KINDS if any(_matches(r, single) for r in k.rules)), None)


def step_grant(tool: str, rule: Optional[str], command: Optional[str]) -> Optional[str]:
    """What "이 단계에서는 늘 허용" would add for a request: its bundle when it fits one, else its own rule."""
    if tool == "Bash" and command is not None:
        found = kind_of(command)
        if found is not None:
            return found
    return rule


def check(grant: str) -> str:
    """A stored grant: a bundle key, or a rule exactly as an approval card makes it."""
    if not isinstance(grant, str):
        raise Invalid("단계 허락이 올바르지 않아요.")
    if grant in _BY_KEY or grant == "WebSearch":
        return grant
    if grant.startswith("Bash(") and grant.endswith(")") and bash_rule(grant[len("Bash(") : -1]) == grant:
        return grant
    if grant.startswith("WebFetch(domain:") and grant.endswith(")"):
        host = grant[len("WebFetch(domain:") : -1]
        if webfetch_rule(f"https://{host}/") == grant:
            return grant
    raise Invalid("단계 허락은 앱이 정한 묶음이나 승인 카드에서 기억한 것만 넣을 수 있어요.")


def checked(grants: Iterable[str]) -> tuple[str, ...]:
    """A step's grants as stored: each checked, each once (in the order given), at most MAX_GRANTS."""
    out: list[str] = []
    for g in grants:
        g = check(g)
        if g not in out:
            out.append(g)
    if len(out) > MAX_GRANTS:
        raise Invalid(f"단계마다 허락은 {MAX_GRANTS}개까지 둘 수 있어요.")
    return tuple(out)
