"""Downloading a skill archive from the internet, once, when the owner asks.

- https only, also for every redirect (at most 3)
- every host must resolve to public addresses only: no loopback, private, link-local … (SSRF)
- the download is capped at 10MB, the archive is opened in memory and checked entry by entry
- GitHub addresses are pinned to a commit: the zip of that exact commit is what gets reviewed
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import ipaddress
import re
import socket
import stat
import zipfile
from collections.abc import Callable
from typing import Optional
from urllib.parse import quote, urljoin, urlsplit

import httpx

from ...shared.domain import Invalid
from ..domain.bundle import MAX_FILE_BYTES, SKILL_FILE, BundleFile, safe_path
from ..domain.ports import Archive
from ..domain.remote import RemoteSource
from ..domain.skill import SourceKind

MAX_DOWNLOAD = 10 * 1024 * 1024
MAX_ENTRIES = 5000
MAX_EXTRACTED = 50 * 1024 * 1024  # all skill folders of one archive together
MAX_RATIO = 100  # uncompressed / compressed, for anything bigger than 1MB (zip bombs)
MAX_REDIRECTS = 3
_SHA = re.compile(r"^[0-9a-f]{40}$")

Resolver = Callable[[str], list[str]]


def _resolve(host: str) -> list[str]:
    return [str(info[4][0]) for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]


class HttpSkillFetcher:
    def __init__(
        self,
        transport: Optional[httpx.AsyncBaseTransport] = None,
        resolver: Resolver = _resolve,
        timeout: float = 20.0,
    ) -> None:
        self.transport, self.resolver, self.timeout = transport, resolver, timeout

    async def _check_host(self, url: str) -> None:
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname:
            raise Invalid("https 주소만 받을 수 있어요.")
        host = parts.hostname
        try:
            addrs = [host] if _is_ip(host) else await asyncio.to_thread(self.resolver, host)
        except OSError as e:
            raise Invalid("주소의 서버를 찾을 수 없어요.") from e
        if not addrs:
            raise Invalid("주소의 서버를 찾을 수 없어요.")
        for a in addrs:
            ip = ipaddress.ip_address(a.split("%", 1)[0])
            if not ip.is_global or ip.is_multicast:
                raise Invalid("내부 네트워크 주소에서는 받을 수 없어요.")

    async def _get(
        self, url: str, headers: Optional[dict[str, str]] = None, limit: int = MAX_DOWNLOAD
    ) -> httpx.Response:
        """GET with our own redirect handling (each hop checked) and a hard size cap. Returns a read response."""
        async with httpx.AsyncClient(transport=self.transport, timeout=self.timeout, follow_redirects=False) as client:
            for _ in range(MAX_REDIRECTS + 1):
                await self._check_host(url)
                async with client.stream("GET", url, headers={"User-Agent": "auco-company", **(headers or {})}) as r:
                    if r.is_redirect:
                        location = r.headers.get("location", "")
                        url = urljoin(url, location)
                        continue
                    declared = r.headers.get("content-length")
                    if declared and declared.isdigit() and int(declared) > limit:
                        raise Invalid("받을 파일이 너무 커요 (10MB까지).")
                    body = bytearray()
                    async for chunk in r.aiter_bytes():
                        body += chunk
                        if len(body) > limit:
                            raise Invalid("받을 파일이 너무 커요 (10MB까지).")
                    return httpx.Response(r.status_code, headers=r.headers, content=bytes(body), request=r.request)
        raise Invalid("주소가 너무 여러 번 다른 곳으로 넘어가요.")

    async def download(self, source: RemoteSource) -> Archive:
        try:
            if source.kind is SourceKind.GITHUB:
                return await self._github(source)
            r = await self._get(source.url)
            if r.status_code != 200:
                raise Invalid(f"파일을 받지 못했어요 (응답 {r.status_code}).")
            return Archive(unzip_skills(r.content), hashlib.sha256(r.content).hexdigest())
        except httpx.HTTPError as e:
            raise Invalid("주소에 연결하지 못했어요. 인터넷 연결과 주소를 확인해 주세요.") from e

    async def _github(self, source: RemoteSource) -> Archive:
        ref = source.ref or "HEAD"
        api = f"https://api.github.com/repos/{source.owner}/{source.repo}/commits/{quote(ref, safe='')}"
        r = await self._get(api, {"Accept": "application/vnd.github.sha"}, limit=4096)
        if r.status_code == 404 or r.status_code == 422:
            raise Invalid("GitHub에서 저장소나 브랜치를 찾을 수 없어요 (공개 저장소만 받을 수 있어요).")
        if r.status_code in (403, 429):
            raise Invalid("GitHub 요청 한도에 걸렸어요. 잠시 뒤에 다시 해 주세요.")
        sha = r.text.strip()
        if r.status_code != 200 or not _SHA.match(sha):
            raise Invalid(f"GitHub에서 커밋을 확인하지 못했어요 (응답 {r.status_code}).")
        z = await self._get(f"https://codeload.github.com/{source.owner}/{source.repo}/zip/{sha}")
        if z.status_code != 200:
            raise Invalid(f"GitHub에서 파일을 받지 못했어요 (응답 {z.status_code}).")
        return Archive(unzip_skills(z.content), sha)


def _is_ip(host: str) -> bool:
    try:
        ipaddress.ip_address(host.split("%", 1)[0])
        return True
    except ValueError:
        return False


def _mode(info: zipfile.ZipInfo) -> int:
    return (info.external_attr >> 16) & 0xFFFF


def unzip_skills(data: bytes) -> list[BundleFile]:
    """The files inside every folder of the archive that holds a SKILL.md, read with limits.

    A single top folder (GitHub's `<repo>-<sha>/`) is removed. Links and folders are skipped; anything that
    could step outside, encrypted entries and suspicious compression refuse the whole archive.
    """
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, ValueError) as e:
        raise Invalid("zip 파일이 아니에요.") from e
    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_ENTRIES:
            raise Invalid(f"압축 파일 안의 항목이 너무 많아요 ({MAX_ENTRIES}개까지).")
        entries: list[tuple[str, zipfile.ZipInfo]] = []
        for info in infos:
            if info.is_dir() or stat.S_ISLNK(_mode(info)):
                continue
            if info.flag_bits & 0x1:
                raise Invalid("암호가 걸린 압축 파일은 받을 수 없어요.")
            entries.append((safe_path(info.filename), info))
        tops = {name.split("/", 1)[0] for name, _ in entries}
        if len(tops) == 1 and all("/" in name for name, _ in entries):
            top = tops.pop() + "/"
            entries = [(name[len(top) :], info) for name, info in entries]
        skill_dirs = {
            name[: -len(SKILL_FILE)] for name, _ in entries if name == SKILL_FILE or name.endswith("/" + SKILL_FILE)
        }
        wanted = [(n, i) for n, i in entries if any(n.startswith(d) for d in skill_dirs)]
        out: list[BundleFile] = []
        total = 0
        for name, info in wanted:
            if info.file_size > MAX_FILE_BYTES:
                raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {name[:80]}")
            if info.file_size > 1024 * 1024 and info.file_size > MAX_RATIO * max(info.compress_size, 1):
                raise Invalid("압축률이 비정상적인 파일이 있어요.")
            try:
                with zf.open(info) as f:
                    content = f.read(MAX_FILE_BYTES + 1)  # the header may lie: never read more than the cap
            except (zipfile.BadZipFile, NotImplementedError, RuntimeError, ValueError, EOFError) as e:
                raise Invalid("압축 파일을 풀 수 없어요.") from e
            if len(content) > MAX_FILE_BYTES:
                raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {name[:80]}")
            total += len(content)
            if total > MAX_EXTRACTED:
                raise Invalid("스킬 폴더들이 너무 커요 (모두 합쳐 50MB까지).")
            out.append(BundleFile(name, content, bool(_mode(info) & 0o111)))
        return out
