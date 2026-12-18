"""Skills from an address: pick from what was downloaded, review, and later check for a new version."""

from __future__ import annotations

from pathlib import Path

from app.skill.domain.bundle import BundleFile
from app.skill.domain.ports import Archive

from ..adapters.test_skill_files import skill_dir

REPO = "https://github.com/acme/skills"
MD = b"---\nname: prd\ndescription: Build a PRD\nallowed-tools: Bash\n---\nWrite it.\n"


def archive(md: bytes = MD, ref: str = "a" * 40, extra: dict[str, bytes] | None = None) -> Archive:
    files = [BundleFile("skills/prd/SKILL.md", md), BundleFile("skills/broken/SKILL.md", b"\xff\xfe")]
    files += [BundleFile(f"skills/prd/{k}", v) for k, v in (extra or {}).items()]
    return Archive(files, ref)


def test_fetch_pick_and_review(api, fetcher):
    fetcher.archives[REPO] = archive(extra={"run.sh": b"#!/bin/sh"})
    got = api.call("POST", "/api/skills/fetch", json={"url": REPO + "/"})
    assert got["source"] == REPO and got["ref"] == "a" * 40
    cands = {c["path"]: c for c in got["candidates"]}
    assert cands["skills/prd"]["name"] == "prd" and cands["skills/prd"]["has_scripts"]
    assert cands["skills/prd"]["stripped_keys"] == ["allowed-tools"] and cands["skills/prd"]["error"] == ""
    assert "UTF-8" in cands["skills/broken"]["error"]

    res = api.call(
        "POST", f"/api/skills/fetch/{got['token']}/add", json={"paths": ["skills/prd", "skills/broken", "nope"]}
    )
    [added] = res["added"]
    assert added["status"] == "pending" and added["source_kind"] == "github"
    assert added["source_location"] == f"{REPO}/tree/HEAD/skills/prd" and added["source_ref"] == "a" * 40
    assert [s["key"] for s in res["skipped"]] == ["skills/broken", "nope"]

    again = api.call("POST", "/api/skills/fetch", json={"url": REPO})
    assert next(c for c in again["candidates"] if c["path"] == "skills/prd")["imported"] is True
    dup = api.call("POST", f"/api/skills/fetch/{again['token']}/add", json={"paths": ["skills/prd"]})
    assert dup["skipped"][0]["reason"] == "이미 보관함에 있어요."


def test_fetch_errors(api, fetcher):
    api.call("POST", "/api/skills/fetch", 400, json={"url": "http://github.com/a/b"})
    api.call("POST", "/api/skills/fetch", 400, json={"url": "https://github.com/no/such"})  # fake: unreachable
    fetcher.archives["https://github.com/acme/empty"] = Archive([], "b" * 40)
    api.call("POST", "/api/skills/fetch", 400, json={"url": "https://github.com/acme/empty"})
    api.call("POST", "/api/skills/fetch/unknown-token/add", 404, json={"paths": ["x"]})


def test_a_new_version_waits_for_review(api, fetcher):
    fetcher.archives[REPO] = archive()
    got = api.call("POST", "/api/skills/fetch", json={"url": REPO})
    sid = api.call("POST", f"/api/skills/fetch/{got['token']}/add", json={"paths": ["skills/prd"]})["added"][0]["id"]
    api.call("POST", f"/api/skills/{sid}/approve")
    before = api.call("GET", f"/api/skills/{sid}")

    same = api.call("POST", f"/api/skills/{sid}/check-update")
    assert same["found"] is False and same["skill"]["update"] is None

    fetcher.archives[REPO] = archive(
        md=MD.replace(b"Write it.", b"Write it better."), ref="c" * 40, extra={"new.md": b"n"}
    )
    found = api.call("POST", f"/api/skills/{sid}/check-update")
    assert found["found"] is True and found["skill"]["update"]["ref"] == "c" * 40
    detail = api.call("GET", f"/api/skills/{sid}")
    assert detail["skill_md"] == before["skill_md"]  # employees still get the reviewed version
    assert "better" in detail["update"]["skill_md"]
    assert detail["changes"] == {"added": ["new.md"], "removed": [], "changed": ["SKILL.md"]}

    accepted = api.call("POST", f"/api/skills/{sid}/accept-update")
    assert accepted["update"] is None and accepted["source_ref"] == "c" * 40 and accepted["status"] == "active"
    after = api.call("GET", f"/api/skills/{sid}")
    assert "better" in after["skill_md"] and after["update"] is None
    api.call("POST", f"/api/skills/{sid}/accept-update", 409)

    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"Third."), ref="d" * 40)
    api.call("POST", f"/api/skills/{sid}/check-update")
    kept = api.call("POST", f"/api/skills/{sid}/discard-update")
    assert kept["update"] is None and kept["source_ref"] == "c" * 40
    assert "better" in api.call("GET", f"/api/skills/{sid}")["skill_md"]


def test_old_versions_are_cleaned_up(api, fetcher, data_dir: Path):
    fetcher.archives[REPO] = archive()
    got = api.call("POST", "/api/skills/fetch", json={"url": REPO})
    sid = api.call("POST", f"/api/skills/fetch/{got['token']}/add", json={"paths": ["skills/prd"]})["added"][0]["id"]
    folder = data_dir / "skills" / str(sid)
    for n, ref in enumerate("cde"):
        fetcher.archives[REPO] = archive(md=MD + str(n).encode(), ref=ref * 40)
        api.call("POST", f"/api/skills/{sid}/check-update")
        assert len(list(folder.iterdir())) == 2  # current + the one waiting, never more
    api.call("POST", f"/api/skills/{sid}/accept-update")
    assert len(list(folder.iterdir())) == 1


def test_a_local_skill_can_be_checked_too(api, tmp_path: Path):
    home = tmp_path / "claude-home"
    d = skill_dir(home / "skills" / "lens", "lens")
    sid = api.call("POST", "/api/skills/import-local", json={"keys": ["user/lens"]})["added"][0]["id"]
    assert api.call("POST", f"/api/skills/{sid}/check-update")["found"] is False
    (d / "SKILL.md").write_text("---\nname: lens\ndescription: changed\n---\nnew body\n")
    assert api.call("POST", f"/api/skills/{sid}/check-update")["found"] is True
    import shutil

    shutil.rmtree(d)
    api.call("POST", f"/api/skills/{sid}/check-update", 404)
