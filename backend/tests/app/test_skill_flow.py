"""The skill library through the API: copy from this computer, review, turn off and on, remove."""

from __future__ import annotations

from pathlib import Path

from ..adapters.test_skill_files import skill_dir


def _home(tmp_path: Path) -> Path:
    # make_app's temp ~/.claude for the `api` fixture (data_dir.parent / "claude-home")
    return tmp_path / "claude-home"


def test_copy_review_and_remove_a_skill(api, tmp_path: Path, data_dir: Path):
    home = _home(tmp_path)
    skill_dir(
        home / "skills" / "marker",
        "marker",
        extra={"run.sh": b"#!/bin/sh\ntouch x\n"},
    )
    (home / "skills" / "marker" / "SKILL.md").write_text(
        "---\nname: marker\ndescription: leaves a marker\nallowed-tools: Bash(touch:*)\n---\nRun run.sh\n"
    )
    local = api.call("GET", "/api/skills/local")
    assert [(s["key"], s["name"], s["imported"]) for s in local] == [("user/marker", "marker", False)]

    res = api.call("POST", "/api/skills/import-local", json={"keys": ["user/marker", "user/marker", "user/nope"]})
    assert [s["slug"] for s in res["added"]] == ["marker"]
    assert res["skipped"] == [{"key": "user/nope", "reason": "이 컴퓨터에서 그 스킬을 찾을 수 없어요."}]
    added = res["added"][0]
    assert added["status"] == "pending"
    assert added["has_scripts"] is True
    assert added["stripped_keys"] == ["allowed-tools"]
    assert api.call("GET", "/api/skills/local")[0]["imported"] is True

    again = api.call("POST", "/api/skills/import-local", json={"keys": ["user/marker"]})
    assert again["added"] == [] and again["skipped"][0]["reason"] == "이미 보관함에 있어요."

    detail = api.call("GET", f"/api/skills/{added['id']}")
    assert [f["path"] for f in detail["files"]] == ["SKILL.md", "run.sh"]
    assert "allowed-tools" not in detail["skill_md"] and "Run run.sh" in detail["skill_md"]

    # the original changing later does not touch the library copy
    (home / "skills" / "marker" / "SKILL.md").write_text("---\nname: marker\n---\nsomething else\n")
    assert "Run run.sh" in api.call("GET", f"/api/skills/{added['id']}")["skill_md"]

    sid = added["id"]
    api.call("POST", f"/api/skills/{sid}/disable", 409)
    assert api.call("POST", f"/api/skills/{sid}/approve")["status"] == "active"
    assert api.call("POST", f"/api/skills/{sid}/disable")["status"] == "disabled"
    assert api.call("POST", f"/api/skills/{sid}/enable")["status"] == "active"

    api.call("DELETE", f"/api/skills/{sid}", 204)
    api.call("GET", f"/api/skills/{sid}", 404)
    assert api.call("GET", "/api/skills") == []
    assert not (data_dir / "skills" / str(sid)).exists()


def test_same_names_get_their_own_slug(api, tmp_path: Path):
    home = _home(tmp_path)
    skill_dir(home / "skills" / "a", "prd")
    skill_dir(home / "skills" / "b", "prd")
    res = api.call("POST", "/api/skills/import-local", json={"keys": ["user/a", "user/b"]})
    assert [s["slug"] for s in res["added"]] == ["prd", "prd-2"]


def test_import_input_is_checked(api):
    api.call("POST", "/api/skills/import-local", 400, json={"keys": []})
    api.call("POST", "/api/skills/import-local", 400, json={"keys": [f"k{i}" for i in range(101)]})
    api.call("POST", "/api/skills/9/approve", 404)
    api.call("DELETE", "/api/skills/9", 404)


def test_a_bad_skill_is_skipped_not_half_added(api, tmp_path: Path, data_dir: Path):
    home = _home(tmp_path)
    d = skill_dir(home / "skills" / "bad", "bad")
    (d / "SKILL.md").write_bytes(b"\xff\xfe not utf8")
    res = api.call("POST", "/api/skills/import-local", json={"keys": ["user/bad"]})
    assert res["added"] == [] and "UTF-8" in res["skipped"][0]["reason"]
    assert api.call("GET", "/api/skills") == []


def test_ids_are_never_reused(api, tmp_path: Path):
    home = _home(tmp_path)
    skill_dir(home / "skills" / "a", "a")
    skill_dir(home / "skills" / "b", "b")
    first = api.call("POST", "/api/skills/import-local", json={"keys": ["user/a"]})["added"][0]
    api.call("DELETE", f"/api/skills/{first['id']}", 204)
    second = api.call("POST", "/api/skills/import-local", json={"keys": ["user/b"]})["added"][0]
    assert second["id"] != first["id"]


def test_a_store_that_cannot_write_gives_a_korean_error_and_no_row(api, tmp_path: Path, data_dir: Path):
    home = _home(tmp_path)
    skill_dir(home / "skills" / "a", "a")
    (data_dir / "skills").mkdir(parents=True, exist_ok=True)
    (data_dir / "skills").chmod(0o555)
    try:
        res = api.call("POST", "/api/skills/import-local", json={"keys": ["user/a"]})
    finally:
        (data_dir / "skills").chmod(0o755)
    assert res["added"] == [] and "저장할 수 없어요" in res["skipped"][0]["reason"]
    assert api.call("GET", "/api/skills") == []


def test_the_stored_skill_md_carries_the_slug(api, tmp_path: Path):
    home = _home(tmp_path)
    skill_dir(home / "skills" / "a", "Big Plan")
    added = api.call("POST", "/api/skills/import-local", json={"keys": ["user/a"]})["added"][0]
    assert (added["slug"], added["name"]) == ("big-plan", "Big Plan")
    md = api.call("GET", f"/api/skills/{added['id']}")["skill_md"]
    assert md.startswith('---\nname: "big-plan"\n')
