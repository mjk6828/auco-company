"""A skill bundle: the files of one skill folder, checked and cleaned before it enters the library. Pure Python.

A skill is instructions plus files the employee's claude may run, so nothing here trusts the input:
paths are checked, sizes are capped, and SKILL.md keeps only `name` and `description` in its front matter.
The spike (docs/specs/2026-12-19-skills.md) showed that settings such as `allowed-tools` or `hooks` turn
opening the skill into one opaque permission ask; without them every command inside goes through the
normal permission mode and approval card.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, replace

from ...shared.domain import Invalid

SKILL_FILE = "SKILL.md"
MAX_FILES = 500
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_BYTES = 20 * 1024 * 1024
MAX_SKILL_MD_BYTES = 128 * 1024  # the CLI skips bigger SKILL.md files without a word
MAX_PATH = 255
MAX_DESCRIPTION = 1024  # what claude reads to decide when to use the skill
KEPT_KEYS = ("name", "description")
UNKNOWN_KEY = "(알 수 없는 설정)"  # front matter lines we could not read as `key: value`
INLINE_SHELL = "!`명령`"  # `!`cmd`` in the body: shell the CLI may run when the skill loads
SCRIPT_SUFFIXES = {
    ".sh", ".bash", ".zsh", ".fish", ".py", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".php",
    ".ps1", ".bat", ".cmd", ".exe", ".bin", ".jar", ".applescript", ".command",
}  # fmt: skip

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
# the claude CLI's own front matter pattern: it ends at the first `---` anywhere, even mid-line
_FRONT = re.compile(r"^---\s*\n([\s\S]*?)---\s*\n?")
_KEY = re.compile(r"""^["']?([A-Za-z0-9_-]+)["']?\s*:(.*)$""")
_BLOCK = {"|", "|-", "|+", ">", ">-", ">+"}
_DASHES = re.compile(r"-{3,}")
_INLINE_SHELL = re.compile(r"!`")


def _has_format_chars(text: str) -> bool:
    """Bidi overrides, zero-width characters …: they make a name look like something else."""
    return any(unicodedata.category(c) == "Cf" for c in text)


def _plain(text: str) -> str:
    """One line of display text: no control or format characters, no `---` (the CLI would end its front matter)."""
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Cf") else c for c in text)
    return _DASHES.sub("—", " ".join(text.split()))


def safe_path(path: str) -> str:
    """A relative path inside the bundle, with `/` separators. Anything that could step outside is refused."""
    if not path or len(path) > MAX_PATH or "\\" in path or _CONTROL.search(path) or _has_format_chars(path):
        raise Invalid(f"스킬 안의 파일 이름이 올바르지 않아요: {path[:80]!r}")
    if path.startswith("/") or re.match(r"^[A-Za-z]:", path):
        raise Invalid(f"스킬 안에 절대 경로가 있어요: {path[:80]!r}")
    if any(part in ("", ".", "..") for part in path.split("/")):
        raise Invalid(f"스킬 안의 경로가 폴더 밖을 가리켜요: {path[:80]!r}")
    return path


def is_hidden(path: str) -> bool:
    """Dot files and folders (.git, a plugin cache's .in_use, …) are never part of a skill."""
    return any(part.startswith(".") for part in path.split("/"))


def _fold(path: str) -> str:
    """How a case-insensitive, normalizing disk (macOS) sees a path."""
    return unicodedata.normalize("NFC", path).casefold()


@dataclass(frozen=True)
class BundleFile:
    path: str
    data: bytes
    executable: bool = False

    @property
    def script(self) -> bool:
        name = self.path.rsplit("/", 1)[-1].lower()
        suffix = name[name.rfind(".") :] if "." in name else ""
        return self.executable or suffix in SCRIPT_SUFFIXES or self.data.startswith(b"#!")


@dataclass(frozen=True)
class SkillDoc:
    name: str  # display name, as the author wrote it
    description: str
    stripped_keys: tuple[str, ...]  # what we removed (shown on the review card)
    body: str  # SKILL.md after the front matter, with inline shell defused

    def text(self, cli_name: str) -> str:
        """The SKILL.md we store: our own front matter. JSON strings are valid YAML double-quoted scalars."""
        name, desc = json.dumps(cli_name, ensure_ascii=False), json.dumps(self.description, ensure_ascii=False)
        return f"---\nname: {name}\ndescription: {desc}\n---\n{self.body}"


def _unquote(value: str) -> str:
    v = value.strip()
    if len(v) >= 2 and v[0] == v[-1] == '"':
        try:
            out = json.loads(v)
            return out if isinstance(out, str) else v[1:-1]
        except json.JSONDecodeError:
            return v[1:-1]
    if len(v) >= 2 and v[0] == v[-1] == "'":
        return v[1:-1].replace("''", "'")
    return v


def _front_matter(lines: list[str]) -> tuple[dict[str, str], list[str]]:
    """Top-level keys of a YAML front matter, read leniently. Only plain and block scalars matter to us.
    A top-level line that is not `key: value` (a flow mapping, a list …) is reported as UNKNOWN_KEY."""
    values: dict[str, str] = {}
    order: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        m = _KEY.match(line)
        if not m:
            if line.strip() and not line.lstrip().startswith("#") and line[:1] not in (" ", "\t"):
                if UNKNOWN_KEY not in order:
                    order.append(UNKNOWN_KEY)
            i += 1
            continue
        key, inline = m.group(1), m.group(2).strip()
        i += 1
        body: list[str] = []
        while i < len(lines) and (not lines[i].strip() or lines[i][:1] in (" ", "\t")):
            body.append(lines[i])
            i += 1
        while body and not body[-1].strip():
            body.pop()
        if inline in _BLOCK:
            pieces = [b.strip() for b in body]
            value = "\n".join(pieces) if inline.startswith("|") else " ".join(p for p in pieces if p)
        else:
            value = " ".join([_unquote(inline), *(b.strip() for b in body)]).strip()
        if key not in values:
            order.append(key)
            values[key] = value
        elif key in KEPT_KEYS:
            order.append(f"{key} (두 번째)")  # YAML would refuse or take either; we keep the first
    return values, order


def read_skill_md(raw: bytes, fallback_name: str) -> SkillDoc:
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise Invalid("SKILL.md를 읽을 수 없어요 (UTF-8 글이 아니에요).") from e
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    values: dict[str, str] = {}
    order: list[str] = []
    body = text
    m = _FRONT.match(text)  # exactly what the CLI would read as front matter
    if m:
        values, order = _front_matter(m.group(1).split("\n"))
        body = text[m.end() :]
    name = _plain(values.get("name", ""))[:100] or _plain(fallback_name)[:100] or "skill"
    description = _plain(values.get("description", ""))[:MAX_DESCRIPTION]
    stripped = [k for k in order if k not in KEPT_KEYS]
    if _INLINE_SHELL.search(body):
        body = _INLINE_SHELL.sub("! `", body)  # shown as text, never run when the skill loads
        stripped.append(INLINE_SHELL)
    return SkillDoc(name=name, description=description, stripped_keys=tuple(stripped), body=body.lstrip("\n"))


def bundle_hash(files: Iterable[BundleFile]) -> str:
    """Content hash of a bundle: paths, contents and the executable flag. Order does not matter."""
    h = hashlib.sha256()
    for f in sorted(files, key=lambda f: f.path):
        h.update(f.path.encode())
        h.update(b"\0" + hashlib.sha256(f.data).digest() + (b"x" if f.executable else b"-") + b"\n")
    return h.hexdigest()


@dataclass(frozen=True)
class Bundle:
    files: tuple[BundleFile, ...]
    doc: SkillDoc
    content_hash: str
    skipped_hidden: int

    @property
    def has_scripts(self) -> bool:
        return any(f.script for f in self.files)

    def named(self, slug: str) -> Bundle:
        """The bundle whose SKILL.md is named `slug`: what claude sees as `auco-skills:<slug>`."""
        main = BundleFile(SKILL_FILE, self.doc.text(slug).encode("utf-8"), False)
        files = tuple(main if f.path == SKILL_FILE else f for f in self.files)
        return replace(self, files=files, content_hash=bundle_hash(files))

    @classmethod
    def build(cls, files: Iterable[BundleFile], folder_name: str) -> Bundle:
        kept: list[BundleFile] = []
        hidden = total = 0
        seen: set[str] = set()
        folders: set[str] = set()
        for f in files:
            path = safe_path(f.path)
            if len(f.data) > MAX_FILE_BYTES:
                raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {path[:80]}")
            total += len(f.data)  # hidden files count too: they were still sent to us
            if total > MAX_TOTAL_BYTES:
                raise Invalid("스킬이 너무 커요 (모두 합쳐 20MB까지).")
            if is_hidden(path):
                hidden += 1
                continue
            key = _fold(path)
            if key in seen or key in folders:
                raise Invalid(f"스킬 안에 같은 이름의 파일이 두 번 있어요 (대소문자·글자 모양만 다름): {path[:80]!r}")
            parts = key.split("/")
            parents = {"/".join(parts[:n]) for n in range(1, len(parts))}
            if parents & seen:
                raise Invalid(f"스킬 안에 파일과 폴더 이름이 겹쳐요: {path[:80]!r}")
            seen.add(key)
            folders |= parents
            kept.append(BundleFile(path, f.data, f.executable))
            if len(kept) > MAX_FILES:
                raise Invalid(f"스킬 안의 파일이 너무 많아요 ({MAX_FILES}개까지).")
        main = next((f for f in kept if f.path == SKILL_FILE), None)
        if main is None:
            raise Invalid("SKILL.md가 없는 폴더는 스킬이 아니에요.")
        if len(main.data) > MAX_SKILL_MD_BYTES:
            raise Invalid("SKILL.md가 너무 길어요 (128KB까지).")
        doc = read_skill_md(main.data, folder_name)
        return cls(tuple(kept), doc, "", hidden).named(doc.name)
