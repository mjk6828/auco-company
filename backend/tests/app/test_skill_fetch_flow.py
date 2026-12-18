"""Skills from an address: pick from what was downloaded, review, and later check for a new version."""

from __future__ import annotations

import os
import shutil
import threading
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


# ---------- an update check waits on the internet: nothing done meanwhile may be lost ----------


def _added(api, fetcher) -> int:
    fetcher.archives[REPO] = archive()
    got = api.call("POST", "/api/skills/fetch", json={"url": REPO})
    sid = api.call("POST", f"/api/skills/fetch/{got['token']}/add", json={"paths": ["skills/prd"]})["added"][0]["id"]
    api.call("POST", f"/api/skills/{sid}/approve")
    return sid


def _slow_check(api, fetcher, sid: int, expect: int = 200) -> tuple[threading.Thread, dict]:
    fetcher.gate = threading.Event()
    seen = len(fetcher.calls)
    out: dict = {}
    t = _in_background(lambda: out.update(r=api.call("POST", f"/api/skills/{sid}/check-update", expect)))
    api.wait(lambda: len(fetcher.calls) > seen, "the check is downloading")
    return t, out


def _in_background(fn) -> threading.Thread:  # type: ignore[no-untyped-def]
    errors: list[BaseException] = []

    def run() -> None:
        try:
            fn()
        except BaseException as e:  # noqa: BLE001 (re-raised by join_ok)
            errors.append(e)

    t = threading.Thread(target=run)
    t.errors = errors  # type: ignore[attr-defined]
    t.start()
    return t


def join_ok(*threads: threading.Thread) -> None:
    for t in threads:
        t.join(5)
        assert not t.is_alive()
        if t.errors:  # type: ignore[attr-defined]
            raise t.errors[0]  # type: ignore[attr-defined]


def _versions(data_dir: Path, sid: int) -> int:
    return len([p for p in (data_dir / "skills" / str(sid)).iterdir() if not p.name.startswith(".")])


def test_turning_off_during_a_check_stays_off(api, fetcher):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    t, out = _slow_check(api, fetcher, sid)
    assert api.call("POST", f"/api/skills/{sid}/disable")["status"] == "disabled"
    fetcher.gate.set()
    join_ok(t)
    assert out["r"]["found"] is True
    assert api.call("GET", f"/api/skills/{sid}")["skill"]["status"] == "disabled"


def test_accepting_during_a_check_keeps_the_skill_whole(api, fetcher, data_dir: Path):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    api.call("POST", f"/api/skills/{sid}/check-update")
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v3"), ref="d" * 40)
    t, out = _slow_check(api, fetcher, sid)
    accept = _in_background(lambda: api.call("POST", f"/api/skills/{sid}/accept-update"))  # waits for the check
    fetcher.gate.set()
    join_ok(t, accept)
    detail = api.call("GET", f"/api/skills/{sid}")  # 200: the skill still points at files that exist
    assert "v3" in detail["skill_md"] and detail["update"] is None
    assert _versions(data_dir, sid) == 1


def test_two_checks_leave_current_and_one_waiting(api, fetcher, data_dir: Path):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    t, _ = _slow_check(api, fetcher, sid)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v3"), ref="d" * 40)
    t2 = _in_background(lambda: api.call("POST", f"/api/skills/{sid}/check-update"))
    fetcher.gate.set()
    join_ok(t, t2)
    detail = api.call("GET", f"/api/skills/{sid}")
    assert detail["skill"]["update"]["ref"] == "d" * 40 and "v3" in detail["update"]["skill_md"]
    assert _versions(data_dir, sid) == 2


def test_removing_during_a_check_leaves_no_files(api, fetcher, data_dir: Path):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    t, _ = _slow_check(api, fetcher, sid)  # the removal waits for the check, then takes every version
    rm = _in_background(lambda: api.call("DELETE", f"/api/skills/{sid}", 204))
    fetcher.gate.set()
    join_ok(t, rm)
    assert not (data_dir / "skills" / str(sid)).exists()
    api.call("GET", f"/api/skills/{sid}", 404)


def test_same_version_drops_the_waiting_one_and_tampered_waiting_files_are_refused(api, fetcher, data_dir: Path):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    pending = api.call("POST", f"/api/skills/{sid}/check-update")["skill"]["update"]
    f = data_dir / "skills" / str(sid) / pending["content_hash"][:12] / "SKILL.md"
    os.chmod(f, 0o644)
    f.write_text("tampered")
    api.call("POST", f"/api/skills/{sid}/accept-update", 400)
    fetcher.archives[REPO] = archive()  # the source went back to what is in use
    assert api.call("POST", f"/api/skills/{sid}/check-update")["skill"]["update"] is None
    assert _versions(data_dir, sid) == 1


def test_a_missing_waiting_version_does_not_hide_the_skill(api, fetcher, data_dir: Path):
    sid = _added(api, fetcher)
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    pending = api.call("POST", f"/api/skills/{sid}/check-update")["skill"]["update"]
    folder = data_dir / "skills" / str(sid) / pending["content_hash"][:12]
    for p in folder.rglob("*"):
        os.chmod(p, 0o644)
    shutil.rmtree(folder)
    detail = api.call("GET", f"/api/skills/{sid}")
    assert detail["update"] is None and "Write it." in detail["skill_md"]


def test_approve_and_accept_only_what_was_read(api, fetcher):
    fetcher.archives[REPO] = archive()
    got = api.call("POST", "/api/skills/fetch", json={"url": REPO})
    s = api.call("POST", f"/api/skills/fetch/{got['token']}/add", json={"paths": ["skills/prd"]})["added"][0]
    api.call("POST", f"/api/skills/{s['id']}/approve", 409, json={"content_hash": "other"})
    api.call("POST", f"/api/skills/{s['id']}/approve", json={"content_hash": s["content_hash"]})
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v2"), ref="c" * 40)
    b = api.call("POST", f"/api/skills/{s['id']}/check-update")["skill"]["update"]
    fetcher.archives[REPO] = archive(md=MD.replace(b"Write it.", b"v3"), ref="d" * 40)
    api.call("POST", f"/api/skills/{s['id']}/check-update")  # replaced while the owner read v2
    api.call("POST", f"/api/skills/{s['id']}/accept-update", 409, json={"content_hash": b["content_hash"]})
    c = api.call("GET", f"/api/skills/{s['id']}")["skill"]["update"]
    assert (
        api.call("POST", f"/api/skills/{s['id']}/accept-update", json={"content_hash": c["content_hash"]})["update"]
        is None
    )
