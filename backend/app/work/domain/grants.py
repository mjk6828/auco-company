"""🔑 단계 허락: what a recipe step may do without asking (`Node.grants`). Only the owner adds one (the approval
card's button, the editor's chips); an agent, a kit or a ✨·💬 draft never does.

A grant is either an app bundle (`@git-save`) or a rule an approval card already makes (`Bash(<one exact command>)`,
`WebFetch(domain:<site>)`, `WebSearch`). Only the exact rules go to claude (`--allowedTools`). A bundle never becomes
a claude rule: a prefix rule like `Bash(git diff:*)` would also let through flags the app can not take back
(`git diff --output=<file>` overwrites a file, `git add -f` stages ignored secrets). So every command reaches the
approval tool, and the app lets it through only when it fits the bundle's strict grammar below (`covers`).

The web bundles look at the whole address, which a claude rule can't (it sees only the site): `@web-found` lets
through an address the app itself saw in this run (`found_pages.py`), `@web-gov` Korean government sites.

Docs: docs/specs/2026-12-22-step-grants.md, docs/specs/2026-12-25-fewer-approvals.md. Pure Python."""

from __future__ import annotations

import re
import shlex
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlparse

from ...shared.domain import Invalid
from .approval import bash_rule, webfetch_rule

MAX_GRANTS = 1000  # per step, bundles included (not a limit to run into: all of them go on one command line)
MAX_GOV_URL = 300  # 🏛️ a longer address could carry a text along: ask
MAX_COMMAND = 1000  # a longer command is never matched to a bundle

# 🧹 the fixed sentence for recipe steps' system prompt (our own words: an order, not data)
ONE_AT_A_TIME = (
    "셸 명령은 &&, ;, | 로 잇지 말고 한 번에 하나씩 실행하세요. 파일을 만들거나 고칠 때는 셸(printf, echo, cat >) "
    "대신 파일 도구(Write, Edit)를 쓰세요. 파일 목록과 내용은 셸 대신 Glob, Read로 보고, PDF도 코드로 뽑지 말고 "
    "Read로 읽으세요. 글자 수는 앱이 화면에 보여 주니 세지 않아도 돼요. "
    "허락받지 않은 명령이 필요하면 그 이유를 결과에 적으세요."
)


@dataclass(frozen=True)
class GrantKind:
    key: str
    label: str
    about: str
    examples: tuple[str, ...]  # what fits, in plain forms (shown under "자세히"; the grammar is `_FITS`)


_LOOK_EXAMPLES = (
    "git status",
    "git diff <파일>",
    "git log --oneline -n 5",
    "git show <커밋>",
    "git branch --show-current",
)

# Never here: `git switch <branch>` (may drop uncommitted changes), `git branch` (deletes too), push / reset / clean /
# rebase / stash, and anything that runs other things (`npm run`, `make`).
KINDS: tuple[GrantKind, ...] = (
    GrantKind("@git-look", "👀 git 살펴보기", "바뀐 내용과 기록을 읽기만 해요", _LOOK_EXAMPLES),
    GrantKind(
        "@git-save",
        "📝 git 새 브랜치에 기록",
        "새 브랜치를 만들고 파일을 담아 기록(커밋)해요. 올리기(push)는 하지 않아요",
        (
            *_LOOK_EXAMPLES,
            "git switch -c <브랜치>",
            "git checkout -b <브랜치>",
            "git add <파일>",
            'git commit -m "<메시지>"',
        ),
    ),
    GrantKind("@mkdir", "📁 폴더 만들기", "새 폴더를 만들어요(지우지 않아요)", ("mkdir -p <폴더>",)),
    GrantKind(
        "@web-gov",
        "🏛️ 정부 사이트 읽기",
        "주소가 go.kr이나 korea.kr로 끝나는 사이트의 페이지를 읽어요",
        ("https://www.<기관>.go.kr/…", "https://www.korea.kr/…"),
    ),
    GrantKind(
        "@web-found",
        "🌐 찾은 페이지 읽기",
        "검색 결과에 나온 페이지, 빈칸에 직접 넣은 주소, 이번 실행에서 이미 허용한 주소를 읽어요. "
        "직원이 새로 지었거나 바꾼 주소는 물어봐요",
        ("검색 결과의 주소 그대로", "빈칸에 넣은 주소 그대로", "이번 실행에서 허용한 주소 그대로"),
    ),
    GrantKind(
        "@look-files",
        "📂 폴더 살펴보기",
        "사무실 폴더 안의 파일 목록과 글자 수만 봐요",
        ("ls <폴더>", "ls -la <폴더>", "ls -R <폴더>", "wc -m <파일>"),
    ),
)
# The bundles the approval card may give to every step of a recipe at once (they only read).
FOR_ALL_STEPS = ("@web-found", "@web-gov", "@look-files")
_BY_KEY = {k.key: k for k in KINDS}


def kind(key: str) -> Optional[GrantKind]:
    return _BY_KEY.get(key)


def label(grant: str) -> Optional[str]:
    """A bundle's name on screen (None for a plain rule: the screen shows the rule's plain words)."""
    found = _BY_KEY.get(grant)
    return found.label if found else None


def cli_rules(grants: Iterable[str]) -> tuple[str, ...]:
    """The grants claude may be told about (`--allowedTools`): the exact rules only, never a bundle."""
    return tuple(dict.fromkeys(g for g in grants if g not in _BY_KEY))


@dataclass(frozen=True)
class Look:
    """What the app itself knows about a request, besides its words. The defaults let nothing more through."""

    url: Optional[str] = None  # a WebFetch request's address, whole
    seen: bool = False  # 🌐 the app saw this very address in this run
    workdir: Optional[str] = None  # the office folder
    inside: bool = False  # 📂 the command's paths really are in that folder (links followed)
    usable: bool = True  # False: this employee's steps take no grants (plan never acts, bypassPermissions never asks)


NOTHING = Look()


# ---------- the bundles' grammar ----------

_NEVER = frozenset(";&|<>`$\\!")  # chaining, background, pipes, redirects, substitution, escapes, history
_UNQUOTED = frozenset("()*?[]{}#")  # subshells, globs, braces, comments: only inside quotes
_BRANCH = re.compile(r"[A-Za-z0-9._/-]+")
_DIGITS = re.compile(r"[0-9]{1,6}")
_STATUS_FLAGS = frozenset({"-s", "--short", "-b", "--branch", "--porcelain"})
_LOOK_FLAGS = frozenset(
    {"--stat", "--name-only", "--name-status", "--cached", "--staged", "--oneline", "--graph", "--decorate"}
)


def _tokens(command: str) -> Optional[list[str]]:
    """The words of one plain command, or None: one printable line, at most MAX_COMMAND characters, none of the
    characters that chain, redirect, substitute or escape (`_NEVER`, quoted or not), no glob / brace / subshell /
    comment outside quotes, no `~` starting a word, and quotes that close."""
    if not command or not command.isprintable() or len(command) > MAX_COMMAND:
        return None
    if any(c in _NEVER for c in command):
        return None
    quote: Optional[str] = None
    for i, c in enumerate(command):
        if quote:
            if c == quote:
                quote = None
        elif c in "'\"":
            quote = c
        elif c in _UNQUOTED or (c == "~" and (i == 0 or command[i - 1] in " \t=:")):
            return None
    try:
        words = shlex.split(command, posix=True)
    except ValueError:
        return None
    return words or None


def _path(word: str, revision: bool = False) -> bool:
    """A file or folder inside the office folder: relative, no `..` step, no `~`, not an option, no pathspec magic.
    A revision to read (`HEAD~1`, `main..HEAD`) may have `~` after its first letter."""
    return (
        bool(word)
        and not word.startswith(("-", "/", ":", "~"))
        and (revision or "~" not in word)
        and not any(c.isspace() for c in word)
        and ".." not in word.split("/")
    )


def _look_args(args: list[str]) -> bool:
    """`git diff` / `log` / `show` arguments: a few read-only flags, then revisions or paths inside the folder."""
    i, paths_only = 0, False
    while i < len(args):
        a = args[i]
        if not paths_only and a == "--":
            paths_only = True
        elif not paths_only and a == "-n":
            if i + 1 >= len(args) or not _DIGITS.fullmatch(args[i + 1]):
                return False
            i += 1
        elif not paths_only and (a in _LOOK_FLAGS or (a.startswith("-") and _DIGITS.fullmatch(a[1:]))):
            pass
        elif not _path(a, revision=not paths_only):
            return False
        i += 1
    return True


def _git_look(w: list[str]) -> bool:
    if len(w) < 2 or w[0] != "git":
        return False
    if w[1] == "status":
        return all(a in _STATUS_FLAGS for a in w[2:])
    if w[1] in ("diff", "log", "show"):
        return _look_args(w[2:])
    return w[1:] == ["branch", "--show-current"]


def _branch(name: str) -> bool:
    return (
        bool(_BRANCH.fullmatch(name))
        and not name.startswith(("-", "/", "."))
        and ".." not in name
        and not name.endswith(("/", ".", ".lock"))
        and "//" not in name
    )


def _git_save(w: list[str]) -> bool:
    if _git_look(w):
        return True
    if len(w) < 3 or w[0] != "git":
        return False
    if w[1:3] in (["switch", "-c"], ["checkout", "-b"]):
        return len(w) == 4 and _branch(w[3])
    if w[1] == "add":
        paths = w[3:] if w[2] == "--" else w[2:]
        return bool(paths) and all(_path(p) for p in paths)
    if w[1] == "commit":
        rest = w[2:]  # -m <message>, once or more, and nothing else
        return (
            bool(rest)
            and len(rest) % 2 == 0
            and all(rest[i] == "-m" for i in range(0, len(rest), 2))
            and all(not m.startswith("-") for m in rest[1::2])
        )
    return False


def _mkdir(w: list[str]) -> bool:
    if w[0] != "mkdir":
        return False
    paths = w[2:] if len(w) > 1 and w[1] == "-p" else w[1:]
    return bool(paths) and all(_path(p) for p in paths)


_FITS: dict[str, Callable[[list[str]], bool]] = {"@git-look": _git_look, "@git-save": _git_save, "@mkdir": _mkdir}

_LOOK_FILES = {"ls": re.compile(r"-[laR1]+"), "wc": re.compile(r"-[mlwc]+")}


def look_paths(command: str, workdir: Optional[str]) -> Optional[tuple[str, ...]]:
    """📂 the paths an `ls` / `wc` command names, or None when it is anything else: only the flags above, and paths
    inside the office folder (relative, or whole ones that start with it). The caller checks where links lead."""
    words = _tokens(command.strip())
    if not words or words[0] not in _LOOK_FILES:
        return None
    paths = [w for w in words[1:] if not _LOOK_FILES[words[0]].fullmatch(w)]
    if words[0] == "wc" and not paths:
        return None  # would wait for something typed
    root = workdir.rstrip("/") if workdir else ""
    for p in paths:
        inner = p[len(root) :].lstrip("/") or "." if root and (p == root or p.startswith(root + "/")) else p
        if not _path(inner):
            return None
    return tuple(paths)


def is_gov_page(url: Optional[str]) -> bool:
    """🏛️ a page of a Korean government site: https, the usual port, a host that is (or ends in) go.kr / korea.kr."""
    if url is None or len(url) > MAX_GOV_URL or webfetch_rule(url) is None:
        return False
    try:
        parts = urlparse(url)
        port = parts.port
    except ValueError:
        return False
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and port in (None, 443) and host.endswith((".go.kr", ".korea.kr"))


def fits(key: str, command: str) -> bool:
    """Whether a shell command is one the bundle `key` lets through (its strict grammar, nothing looser)."""
    words = _tokens(command.strip())
    return words is not None and key in _FITS and _FITS[key](words)


def _bundle_covers(key: str, tool: str, command: Optional[str], look: Look) -> bool:
    if tool == "WebFetch":
        return (key == "@web-found" and look.seen) or (key == "@web-gov" and is_gov_page(look.url))
    if tool != "Bash" or command is None:
        return False
    if key == "@look-files":
        return look.inside and look_paths(command, look.workdir) is not None
    return fits(key, command)


def covers(
    grants: Iterable[str], rule: Optional[str], tool: str, command: Optional[str] = None, look: Look = NOTHING
) -> bool:
    """Whether a step's grants (bundle keys and rules) let a request through without asking: its own exact rule is
    among them, or one of the bundles lets it through (`look`: what the app knows about the address or the paths)."""
    grants = tuple(grants)
    if rule is not None and rule not in _BY_KEY and rule in grants:
        return True
    return any(_bundle_covers(g, tool, command, look) for g in grants if g in _BY_KEY)


def kind_of(command: str) -> Optional[str]:
    """The first bundle (in the table's order) whose grammar this shell command fits."""
    return next((k.key for k in KINDS if fits(k.key, command)), None)


def step_grant(tool: str, rule: Optional[str], command: Optional[str], look: Look = NOTHING) -> Optional[str]:
    """What "이 단계에서는 늘 허용" would add for a request: the first bundle that fits, else its own rule."""
    return next((k.key for k in KINDS if _bundle_covers(k.key, tool, command, look)), rule)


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


# 🔑 git runs code from its folder's own settings: hooks, and config keys that name a program. A file tool the
# employee may use without asking (acceptEdits) can write those, and the next `git status`/`git commit` the bundles
# let through would run it. So a bundle's git command is let through only while the folder's git has none of them.
_RUNS_KEYS = (
    "core.fsmonitor",
    "core.hookspath",
    "core.pager",
    "core.editor",
    "core.sshcommand",
    "core.askpass",
    "core.gitproxy",
    "diff.external",
    "sequence.editor",
    "gpg.program",
    "uploadpack.packobjectshook",
    "credential.helper",
)
_RUNS_SECTIONS = ("alias", "pager", "filter", "include", "includeif")  # any key there runs or pulls in something
_RUNS_ENDINGS = ("textconv", "command", "cmd", "driver", "program")  # diff.<x>.textconv, merge.<x>.driver …


def is_git_command(command: Optional[str]) -> bool:
    words = _tokens(command.strip()) if command else None
    return bool(words) and words[0] == "git"  # type: ignore[index]


def git_runs_code(config: str, hooks: Iterable[str]) -> bool:
    """Whether a folder's git would run a program of its own: any hook that is not a `.sample`, or a config key that
    names one (or includes another file). Pure: the caller reads `.git/config` and the names in `.git/hooks`."""
    if any(not h.endswith(".sample") for h in hooks):
        return True
    top = ""
    for raw in config.splitlines():
        line = raw.strip()
        if not line or line[0] in "#;":
            continue
        if line.startswith("["):
            top = line[1:].split("]", 1)[0].strip().split(" ", 1)[0].split(".", 1)[0].lower()
            if top in _RUNS_SECTIONS:
                return True
            continue
        key = line.split("=", 1)[0].strip().lower()
        if f"{top}.{key}" in _RUNS_KEYS or key.endswith(_RUNS_ENDINGS):
            return True
        if top in ("difftool", "mergetool") and key == "path":
            return True
    return False
