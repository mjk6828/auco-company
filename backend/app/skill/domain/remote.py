"""Skills from the internet: which addresses we accept, and finding skill folders inside a downloaded archive.

Pure Python. Downloading itself (limits, private addresses, redirects) is the fetcher adapter's job.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from urllib.parse import quote, unquote, urlsplit

from ...shared.domain import Invalid
from .bundle import SKILL_FILE, BundleFile
from .skill import SourceKind

MAX_URL = 500
_NAME = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_REF = re.compile(r"^[A-Za-z0-9._/-]{1,200}$")


@dataclass(frozen=True)
class RemoteSource:
    """Where to download from. `location` (without the skill folder) is the same every time, whatever the commit."""

    kind: SourceKind
    url: str  # what the user gave, cleaned
    owner: str = ""
    repo: str = ""
    ref: str = ""  # branch, tag or commit asked for ("" = the default branch)
    subpath: str = ""  # folder inside the repository the address pointed at

    def location(self, skill_path: str) -> str:
        """The stored source of one skill in this archive: the same address finds it again for updates."""
        if self.kind is SourceKind.GITHUB:
            url = f"https://github.com/{self.owner}/{self.repo}"
            if self.ref or skill_path:
                url += f"/tree/{quote(self.ref or 'HEAD', safe='')}"  # HEAD = the default branch
            return f"{url}/{quote(skill_path, safe='/')}" if skill_path else url
        return f"{self.url}#{quote(skill_path, safe='/')}" if skill_path else self.url


def parse_source(url: str) -> RemoteSource:
    """A GitHub repository address (optionally /tree/<ref>/<folder>) or an https address of a .zip file."""
    url = (url or "").strip()
    if not url or len(url) > MAX_URL or any(c.isspace() for c in url):
        raise Invalid("스킬 주소를 확인해 주세요.")
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise Invalid("https 주소만 받을 수 있어요.")
    if not parts.hostname or parts.username or parts.password:
        raise Invalid("스킬 주소를 확인해 주세요.")
    host = parts.hostname.lower()
    if host in ("github.com", "www.github.com"):
        segs = [unquote(s) for s in parts.path.split("/") if s]
        if len(segs) < 2:
            raise Invalid("GitHub 저장소 주소를 넣어 주세요 (예: https://github.com/<계정>/<저장소>).")
        # GitHub names ignore case: one spelling, so the same skill is not brought in twice
        owner, repo = segs[0].lower(), segs[1].removesuffix(".git").lower()
        if not _NAME.match(owner) or not _NAME.match(repo):
            raise Invalid("GitHub 저장소 주소를 확인해 주세요.")
        ref = subpath = ""
        if len(segs) > 2:
            if segs[2] not in ("tree", "blob") or len(segs) < 4:
                raise Invalid("GitHub 주소는 저장소나 폴더(/tree/<브랜치>/<폴더>)를 넣어 주세요.")
            # a branch name may contain "/": we only take one segment; deeper branches use the commit address
            ref, subpath = segs[3], "/".join(segs[4:])
            if segs[2] == "blob" and (subpath == SKILL_FILE or subpath.endswith("/" + SKILL_FILE)):
                subpath = subpath[: -len(SKILL_FILE)].rstrip("/")
            if not _REF.match(ref) or ".." in ref or any(p in ("", ".", "..") for p in subpath.split("/") if subpath):
                raise Invalid("GitHub 주소를 확인해 주세요.")
        clean = f"https://github.com/{owner}/{repo}"
        return RemoteSource(SourceKind.GITHUB, clean, owner, repo, ref, subpath)
    if not parts.path.lower().endswith(".zip"):
        raise Invalid("GitHub 저장소 주소나 .zip 파일 주소를 넣어 주세요.")
    if parts.query:  # often a signed link: it would be kept and shown as the skill's source
        raise Invalid("?가 붙은 주소(서명된 링크 등)는 받을 수 없어요. 공개된 .zip 주소를 넣어 주세요.")
    return RemoteSource(SourceKind.ZIP, parts._replace(fragment="").geturl())


@dataclass(frozen=True)
class Found:
    path: str  # skill folder inside the archive ("" = the top)
    files: list[BundleFile]  # its files, paths relative to that folder


def find_skills(files: Iterable[BundleFile], under: str = "") -> list[Found]:
    """Every folder holding a SKILL.md (at or below `under`), with the files under it."""
    files = list(files)
    prefix = f"{under}/" if under else ""
    dirs = sorted(
        {
            f.path[: -len(SKILL_FILE)].rstrip("/")
            for f in files
            if f.path == SKILL_FILE or f.path.endswith("/" + SKILL_FILE)
        }
    )
    out = []
    for d in dirs:
        if under and d != under and not d.startswith(prefix):
            continue
        p = f"{d}/" if d else ""
        out.append(
            Found(d, [BundleFile(f.path[len(p) :], f.data, f.executable) for f in files if f.path.startswith(p)])
        )
    return out
