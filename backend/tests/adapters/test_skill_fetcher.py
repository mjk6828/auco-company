"""Downloading skills: https only, public addresses only, size caps, pinned GitHub commits, safe unzipping.

Never touches the internet: httpx.MockTransport answers and a fake resolver decides what hosts resolve to.
"""

from __future__ import annotations

import io
import os
import stat
import zipfile

import httpx
import pytest

from app.shared.domain import Invalid
from app.skill.domain.remote import parse_source
from app.skill.infrastructure.fetcher import HttpSkillFetcher, unzip_skills

pytestmark = pytest.mark.anyio

SHA = "a" * 40
MD = b"---\nname: prd\ndescription: d\n---\nB\n"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def make_zip(entries: dict[str, bytes], modes: dict[str, int] | None = None, top: str = "") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in entries.items():
            info = zipfile.ZipInfo(top + name)
            info.external_attr = ((modes or {}).get(name, 0o100644)) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)
    return buf.getvalue()


def public(_: str) -> list[str]:
    return ["140.82.112.3"]


def fetcher(handler, resolver=public) -> HttpSkillFetcher:  # type: ignore[no-untyped-def]
    return HttpSkillFetcher(transport=httpx.MockTransport(handler), resolver=resolver)


# ---------- unzip ----------


def test_unzip_keeps_only_skill_folders_and_strips_the_top_folder():
    z = make_zip(
        {"README.md": b"r", "skills/prd/SKILL.md": MD, "skills/prd/ref.md": b"x", "src/big.bin": b"x" * 10},
        modes={"skills/prd/ref.md": 0o100755},
        top="repo-abc/",
    )
    files = {f.path: f for f in unzip_skills(z)}
    assert set(files) == {"skills/prd/SKILL.md", "skills/prd/ref.md"}
    assert files["skills/prd/ref.md"].executable


def test_unzip_skips_links_and_refuses_escapes():
    z = make_zip({"SKILL.md": MD, "evil": b"/etc/passwd"}, modes={"evil": stat.S_IFLNK | 0o777})
    assert [f.path for f in unzip_skills(z)] == ["SKILL.md"]
    for bad in ("../x/SKILL.md", "/abs/SKILL.md", "a\\b/SKILL.md"):
        with pytest.raises(Invalid):
            unzip_skills(make_zip({bad: MD}))


def test_unzip_refuses_bombs_big_files_and_non_zips():
    with pytest.raises(Invalid, match="압축률"):
        unzip_skills(make_zip({"SKILL.md": MD, "zeros.txt": b"\0" * (1024 * 1024 + 10)}))
    with pytest.raises(Invalid, match="2MB"):
        unzip_skills(make_zip({"SKILL.md": MD, "big.bin": os.urandom(2 * 1024 * 1024 + 1)}))
    with pytest.raises(Invalid, match="zip"):
        unzip_skills(b"not a zip")


# ---------- addresses ----------


def test_addresses():
    g = parse_source("https://github.com/acme/skills/tree/main/skills/prd")
    assert (g.owner, g.repo, g.ref, g.subpath) == ("acme", "skills", "main", "skills/prd")
    assert g.location("skills/prd") == "https://github.com/acme/skills/tree/main/skills/prd"
    root = parse_source("https://github.com/acme/skills.git")
    assert root.location("") == "https://github.com/acme/skills"
    assert root.location("a/b") == "https://github.com/acme/skills/tree/HEAD/a/b"
    again = parse_source(root.location("a/b"))  # an update check finds the same folder again
    assert (again.ref, again.subpath, again.location("a/b")) == ("HEAD", "a/b", root.location("a/b"))
    blob = parse_source("https://github.com/acme/skills/blob/main/prd/SKILL.md")
    assert blob.subpath == "prd"
    z = parse_source("https://example.com/files/prd.zip#frag")
    assert z.url == "https://example.com/files/prd.zip" and z.location("prd") == z.url + "#prd"
    with pytest.raises(Invalid, match="서명된 링크"):  # a query is often a secret: it would be stored and shown
        parse_source("https://example.com/files/prd.zip?X-Amz-Signature=abc")
    assert parse_source("https://github.com/Acme/Skills").location("") == "https://github.com/acme/skills"
    assert parse_source("https://github.com/a/b/blob/main/prd/fooSKILL.md").subpath == "prd/fooSKILL.md"
    assert parse_source("https://github.com/a/b/blob/main/SKILL.md").subpath == ""


@pytest.mark.parametrize("folder", ["skills/my skill", "skills/a?b", "skills/a#b", "skills/100%25", "스킬/기획"])
def test_odd_folder_names_survive_the_round_trip(folder):
    g = parse_source("https://github.com/acme/skills")
    assert parse_source(g.location(folder)).subpath == folder
    z = parse_source("https://example.com/s.zip")
    loc = z.location(folder)
    from urllib.parse import unquote

    assert parse_source(loc.split("#", 1)[0]).url == z.url and unquote(loc.partition("#")[2]) == folder


@pytest.mark.parametrize(
    "url",
    [
        "http://github.com/a/b",
        "ftp://x/y.zip",
        "https://example.com/page.html",
        "https://github.com/a",
        "https://github.com/a/b/issues/1",
        "https://github.com/a/b/tree/main/../x",
        "https://user:pw@example.com/a.zip",
        "https://github.com/a b/c",
        "",
    ],
)
def test_bad_addresses(url):
    with pytest.raises(Invalid):
        parse_source(url)


# ---------- downloading ----------


async def test_github_is_pinned_to_a_commit():
    seen: list[str] = []
    z = make_zip({"skills/prd/SKILL.md": MD}, top="skills-aaaa/")

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(str(req.url))
        if req.url.host == "api.github.com":
            assert req.headers["accept"] == "application/vnd.github.sha"
            return httpx.Response(200, text=SHA)
        return httpx.Response(200, content=z)

    archive = await fetcher(handler).download(parse_source("https://github.com/acme/skills/tree/main/skills"))
    assert archive.ref == SHA
    assert seen == [
        "https://api.github.com/repos/acme/skills/commits/main",
        f"https://codeload.github.com/acme/skills/zip/{SHA}",
    ]
    assert [f.path for f in archive.files] == ["skills/prd/SKILL.md"]


async def test_github_errors_are_korean():
    for code, words in ((404, "찾을 수 없어요"), (403, "한도"), (500, "확인하지 못했어요")):
        f = fetcher(lambda req, code=code: httpx.Response(code, text="x"))
        with pytest.raises(Invalid, match=words):
            await f.download(parse_source("https://github.com/a/b"))


async def test_private_addresses_are_refused():
    inside = ("127.0.0.1", "10.0.0.5", "192.168.1.2", "169.254.169.254", "::1", "fd00::1", "0.0.0.0")  # noqa: S104
    for addr in inside:
        f = fetcher(lambda req: httpx.Response(200, content=b""), resolver=lambda host, a=addr: [a])
        with pytest.raises(Invalid, match="내부 네트워크"):
            await f.download(parse_source("https://files.example.com/s.zip"))
    f = fetcher(lambda req: httpx.Response(200, content=b""))
    with pytest.raises(Invalid, match="내부 네트워크"):
        await f.download(parse_source("https://127.0.0.1/s.zip"))


async def test_redirects_are_checked_at_every_hop():
    def to(location: str):  # type: ignore[no-untyped-def]
        return lambda req: (
            httpx.Response(302, headers={"location": location})
            if req.url.path == "/s.zip"
            else httpx.Response(200, content=make_zip({"SKILL.md": MD}))
        )

    with pytest.raises(Invalid, match="https"):
        await fetcher(to("http://files.example.com/plain.zip")).download(
            parse_source("https://files.example.com/s.zip")
        )
    resolver = lambda host: ["10.1.1.1"] if host == "inside.example.com" else ["140.82.112.3"]  # noqa: E731
    with pytest.raises(Invalid, match="내부 네트워크"):
        await fetcher(to("https://inside.example.com/x.zip"), resolver).download(
            parse_source("https://files.example.com/s.zip")
        )
    ok = await fetcher(to("https://cdn.example.com/x.zip")).download(parse_source("https://files.example.com/s.zip"))
    assert [f.path for f in ok.files] == ["SKILL.md"]
    loop = fetcher(lambda req: httpx.Response(302, headers={"location": "/again"}))
    with pytest.raises(Invalid, match="여러 번"):
        await loop.download(parse_source("https://files.example.com/s.zip"))


async def test_downloads_are_capped():
    huge = b"x" * (10 * 1024 * 1024 + 1)
    declared = fetcher(lambda req: httpx.Response(200, headers={"content-length": str(len(huge))}, content=b""))
    with pytest.raises(Invalid, match="10MB"):
        await declared.download(parse_source("https://files.example.com/s.zip"))

    async def stream():  # type: ignore[no-untyped-def]
        for _ in range(11):
            yield b"x" * (1024 * 1024)

    streamed = fetcher(lambda req: httpx.Response(200, content=stream()))
    with pytest.raises(Invalid, match="10MB"):
        await streamed.download(parse_source("https://files.example.com/s.zip"))


async def test_zip_ref_is_its_hash_and_connection_errors_are_korean():
    z = make_zip({"SKILL.md": MD})
    archive = await fetcher(lambda req: httpx.Response(200, content=z)).download(
        parse_source("https://files.example.com/s.zip")
    )
    assert len(archive.ref) == 64

    def down(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route")

    with pytest.raises(Invalid, match="연결하지 못했어요"):
        await fetcher(down).download(parse_source("https://files.example.com/s.zip"))


# ---------- review 2 ----------


def test_broken_archives_are_a_korean_error_never_a_crash():
    good = make_zip({"SKILL.md": MD, "notes.md": os.urandom(4000)})
    # flip bytes in the compressed data and in the central directory: zlib errors, odd versions …
    for i in range(0, len(good), 7):
        bad = bytearray(good)
        bad[i] ^= 0xFF
        try:
            unzip_skills(bytes(bad))
        except Invalid:
            pass


def test_odd_names_outside_skill_folders_do_not_matter():
    z = make_zip({"repo/skills/prd/SKILL.md": MD, "repo/docs/win\\path.txt": b"x", "repo/" + "d" * 300: b"y"})
    assert [f.path for f in unzip_skills(z)] == ["skills/prd/SKILL.md"]
    with pytest.raises(Invalid):
        unzip_skills(make_zip({"repo/skills/prd/SKILL.md": MD, "repo/skills/prd/a\\b.md": b"x"}))


async def test_the_host_checked_is_the_host_connected_to():
    asked: list[str] = []

    def resolver(host: str) -> list[str]:
        asked.append(host)
        return ["140.82.112.3"]

    connected: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        connected.append(req.url.raw_host.decode())
        return httpx.Response(200, content=make_zip({"SKILL.md": MD}))

    await fetcher(handler, resolver).download(parse_source("https://faß.de/s.zip"))
    assert asked == connected == ["xn--fa-hia.de"]


async def test_nat64_addresses_are_refused():
    f = fetcher(lambda req: httpx.Response(200, content=b""), resolver=lambda host: ["64:ff9b::a00:1"])
    with pytest.raises(Invalid, match="내부 네트워크"):
        await f.download(parse_source("https://files.example.com/s.zip"))


async def test_compressed_replies_are_refused_and_identity_is_asked():
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.headers.get("accept-encoding", ""))
        return httpx.Response(200, headers={"content-encoding": "gzip"}, content=b"\x1f\x8b")

    with pytest.raises(Invalid, match="압축해서"):
        await fetcher(handler).download(parse_source("https://files.example.com/s.zip"))
    assert seen == ["identity"]


async def test_a_trickling_server_hits_the_total_time_limit():
    import asyncio

    async def slow():  # type: ignore[no-untyped-def]
        while True:
            await asyncio.sleep(0.05)
            yield b"x"

    f = HttpSkillFetcher(
        transport=httpx.MockTransport(lambda req: httpx.Response(200, content=slow())),
        resolver=public,
        total_timeout=0.3,
    )
    with pytest.raises(Invalid, match="너무 오래"):
        await f.download(parse_source("https://files.example.com/s.zip"))
