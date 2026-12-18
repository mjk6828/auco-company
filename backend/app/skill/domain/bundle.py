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
from collections.abc import Iterable
from dataclasses import dataclass

from ...shared.domain import Invalid

SKILL_FILE = "SKILL.md"
MAX_FILES = 500
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_BYTES = 20 * 1024 * 1024
MAX_PATH = 255
MAX_DESCRIPTION = 1024  # what claude reads to decide when to use the skill
KEPT_KEYS = ("name", "description")
SCRIPT_SUFFIXES = {
    ".sh", ".bash", ".zsh", ".fish", ".py", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".php",
    ".ps1", ".bat", ".cmd", ".exe", ".bin", ".jar", ".applescript", ".command",
}  # fmt: skip

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_KEY = re.compile(r"^([A-Za-z0-9_-]+):(.*)$")
_BLOCK = {"|", "|-", "|+", ">", ">-", ">+"}


def safe_path(path: str) -> str:
    """A relative path inside the bundle, with `/` separators. Anything that could step outside is refused."""
    if not path or len(path) > MAX_PATH or "\\" in path or _CONTROL.search(path):
        raise Invalid(f"스킬 안의 파일 이름이 올바르지 않아요: {path[:80]!r}")
    if path.startswith("/") or re.match(r"^[A-Za-z]:", path):
        raise Invalid(f"스킬 안에 절대 경로가 있어요: {path[:80]!r}")
    if any(part in ("", ".", "..") for part in path.split("/")):
        raise Invalid(f"스킬 안의 경로가 폴더 밖을 가리켜요: {path[:80]!r}")
    return path


def is_hidden(path: str) -> bool:
    """Dot files and folders (.git, a plugin cache's .in_use, …) are never part of a skill."""
    return any(part.startswith(".") for part in path.split("/"))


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
    name: str
    description: str
    stripped_keys: tuple[str, ...]  # front matter settings we removed (shown on the review card)
    text: str  # the cleaned SKILL.md that is stored and given to claude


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
    """Top-level keys of a YAML front matter, read leniently. Only plain and block scalars matter to us."""
    values: dict[str, str] = {}
    order: list[str] = []
    i = 0
    while i < len(lines):
        m = _KEY.match(lines[i])
        if not m:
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
    if text.startswith("---\n"):
        end = text.find("\n---", 3)
        if end != -1 and text[end + 4 : end + 5] in ("", "\n"):
            values, order = _front_matter(text[4:end].split("\n"))
            body = text[end + 5 :]
    name = _CONTROL.sub(" ", values.get("name", "")).strip()[:100] or fallback_name
    description = _CONTROL.sub(" ", values.get("description", "")).strip()[:MAX_DESCRIPTION]
    stripped = tuple(k for k in order if k not in KEPT_KEYS)
    # JSON strings are valid YAML double-quoted scalars: no quoting surprises, whatever the text holds
    quoted_name, quoted_desc = json.dumps(name, ensure_ascii=False), json.dumps(description, ensure_ascii=False)
    head = f"---\nname: {quoted_name}\ndescription: {quoted_desc}\n---\n"
    return SkillDoc(name=name, description=description, stripped_keys=stripped, text=head + body.lstrip("\n"))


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

    @classmethod
    def build(cls, files: Iterable[BundleFile], folder_name: str) -> Bundle:
        kept: list[BundleFile] = []
        hidden = total = 0
        seen: set[str] = set()
        for f in files:
            path = safe_path(f.path)
            if is_hidden(path):
                hidden += 1
                continue
            if path in seen:
                raise Invalid(f"스킬 안에 같은 파일이 두 번 있어요: {path[:80]!r}")
            seen.add(path)
            if len(f.data) > MAX_FILE_BYTES:
                raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {path[:80]}")
            total += len(f.data)
            kept.append(BundleFile(path, f.data, f.executable))
            if len(kept) > MAX_FILES:
                raise Invalid(f"스킬 안의 파일이 너무 많아요 ({MAX_FILES}개까지).")
            if total > MAX_TOTAL_BYTES:
                raise Invalid("스킬이 너무 커요 (모두 합쳐 20MB까지).")
        main = next((f for f in kept if f.path == SKILL_FILE), None)
        if main is None:
            raise Invalid("SKILL.md가 없는 폴더는 스킬이 아니에요.")
        doc = read_skill_md(main.data, folder_name)
        cleaned = BundleFile(SKILL_FILE, doc.text.encode("utf-8"), False)
        kept = [cleaned if f.path == SKILL_FILE else f for f in kept]
        return cls(tuple(kept), doc, bundle_hash(kept), hidden)
