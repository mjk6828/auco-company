"""Reading skill folders, the library's file store, and the catalog of skills installed on this computer."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from app.shared.domain import Invalid, NotFound
from app.skill.domain.bundle import Bundle, BundleFile
from app.skill.infrastructure.files import FileSkillStore, read_folder
from app.skill.infrastructure.local_catalog import ClaudeHomeSkillCatalog


def skill_dir(at: Path, name: str = "prd", extra: dict[str, bytes] | None = None) -> Path:
    at.mkdir(parents=True, exist_ok=True)
    (at / "SKILL.md").write_text(f"---\nname: {name}\ndescription: about {name}\n---\nbody\n")
    for rel, data in (extra or {}).items():
        (at / rel).parent.mkdir(parents=True, exist_ok=True)
        (at / rel).write_bytes(data)
    return at


# ---------- read_folder ----------


def test_read_folder_skips_links_and_dot_folders(tmp_path: Path):
    d = skill_dir(tmp_path / "s", extra={"ref/a.md": b"a", ".git/HEAD": b"x"})
    secret = tmp_path / "secret.txt"
    secret.write_text("do not copy")
    (d / "link.txt").symlink_to(secret)
    (d / "linkdir").symlink_to(tmp_path)
    run = d / "run.sh"
    run.write_text("#!/bin/sh\n")
    run.chmod(0o755)
    files = {f.path: f for f in read_folder(d)}
    assert set(files) == {"SKILL.md", "ref/a.md", "run.sh"}
    assert files["run.sh"].executable


def test_read_folder_refuses_a_linked_folder_and_huge_files(tmp_path: Path):
    real = skill_dir(tmp_path / "real")
    (tmp_path / "alias").symlink_to(real)
    with pytest.raises(Invalid):
        read_folder(tmp_path / "alias")
    big = skill_dir(tmp_path / "big")
    with open(big / "huge.bin", "wb") as f:
        f.truncate(3 * 1024 * 1024)
    with pytest.raises(Invalid, match="너무 커요"):
        read_folder(big)


# ---------- FileSkillStore ----------


def test_store_put_files_read_verify_remove(tmp_path: Path):
    store = FileSkillStore(tmp_path / "skills")
    b = Bundle.build(
        [BundleFile("SKILL.md", b"---\nname: x\n---\nB\n"), BundleFile("bin/run", b"#!/bin/sh", True)], "x"
    )
    store.put(7, b)
    files = store.files(7, b.content_hash)
    assert [(f.path, f.executable) for f in files] == [("SKILL.md", False), ("bin/run", True)]
    assert store.read(7, b.content_hash, "SKILL.md").startswith(b'---\nname: "x"')
    assert store.verify(7, b.content_hash)
    folder = tmp_path / "skills" / "7" / b.content_hash[:12]
    assert not os.access(folder / "SKILL.md", os.W_OK)  # read-only copy
    with pytest.raises(NotFound):
        store.read(7, b.content_hash, "../../../etc/passwd")
    # somebody edits the copy: it no longer matches what was reviewed
    (folder / "SKILL.md").chmod(0o644)
    (folder / "SKILL.md").write_text("changed")
    assert not store.verify(7, b.content_hash)
    store.remove(7)
    assert not (tmp_path / "skills" / "7").exists()
    assert not store.verify(7, b.content_hash)


# ---------- ClaudeHomeSkillCatalog ----------


def _install(home: Path, plugins: dict) -> None:
    (home / "plugins").mkdir(parents=True, exist_ok=True)
    (home / "plugins" / "installed_plugins.json").write_text(json.dumps({"version": 2, "plugins": plugins}))


def test_catalog_finds_user_skills_and_plugin_skills(tmp_path: Path):
    home = tmp_path / ".claude"
    skill_dir(home / "skills" / "lens", "feature-lens")
    flat = skill_dir(home / "plugins" / "cache" / "pm" / "prd" / "v1", "prd-development")
    nested = home / "plugins" / "cache" / "off" / "kit" / "1.0"
    skill_dir(nested / "skills" / "deploy", "deploy")
    skill_dir(nested / "skills" / "status", "status")
    _install(
        home,
        {
            "prd@pm": [{"scope": "user", "installPath": str(flat)}],
            "kit@off": [{"scope": "user", "installPath": str(nested)}],
        },
    )
    cat = ClaudeHomeSkillCatalog(home)
    found = {s.key: s for s in cat.list()}
    assert set(found) == {
        "user/lens",
        "plugin/prd@pm/v1",
        "plugin/kit@off/skills/deploy",
        "plugin/kit@off/skills/status",
    }
    assert found["plugin/prd@pm/v1"].name == "prd-development"
    assert found["plugin/prd@pm/v1"].origin == "플러그인 prd@pm"
    local, files = cat.load("plugin/kit@off/skills/deploy")
    assert local.location == str(nested / "skills" / "deploy")
    assert [f.path for f in files] == ["SKILL.md"]


def test_catalog_ignores_install_paths_outside_the_plugins_folder(tmp_path: Path):
    home = tmp_path / ".claude"
    outside = skill_dir(tmp_path / "elsewhere", "sneaky")
    inside_link = home / "plugins" / "cache" / "x"
    inside_link.parent.mkdir(parents=True)
    inside_link.symlink_to(outside)
    _install(home, {"a@m": [{"installPath": str(outside)}], "b@m": [{"installPath": str(inside_link)}]})
    assert ClaudeHomeSkillCatalog(home).list() == []


def test_catalog_survives_a_missing_or_broken_home(tmp_path: Path):
    assert ClaudeHomeSkillCatalog(tmp_path / "nope").list() == []
    home = tmp_path / ".claude"
    (home / "plugins").mkdir(parents=True)
    (home / "plugins" / "installed_plugins.json").write_text("{not json")
    assert ClaudeHomeSkillCatalog(home).list() == []
    with pytest.raises(NotFound):
        ClaudeHomeSkillCatalog(home).load("user/../../etc")


# ---------- review 1 ----------


def test_verify_notices_a_link_added_after_review(tmp_path: Path):
    store = FileSkillStore(tmp_path / "skills")
    b = Bundle.build([BundleFile("SKILL.md", b"---\nname: x\n---\nB\n")], "x")
    store.put(1, b)
    (tmp_path / "skills" / "1" / b.content_hash[:12] / "run.sh").symlink_to("/etc/passwd")
    assert not store.verify(1, b.content_hash)
    with pytest.raises(Invalid):
        store.files(1, b.content_hash)


def test_put_never_trusts_a_folder_already_there(tmp_path: Path):
    store = FileSkillStore(tmp_path / "skills")
    b = Bundle.build([BundleFile("SKILL.md", b"---\nname: x\n---\nB\n")], "x")
    stale = tmp_path / "skills" / "1" / b.content_hash[:12]
    stale.mkdir(parents=True)
    (stale / "SKILL.md").write_text("left behind by someone else")
    store.put(1, b)
    assert store.verify(1, b.content_hash)


def test_remove_reports_a_failure(tmp_path: Path):
    store = FileSkillStore(tmp_path / "skills")
    store.put(1, Bundle.build([BundleFile("SKILL.md", b"x")], "x"))
    (tmp_path / "skills").chmod(0o555)
    try:
        with pytest.raises(Invalid, match="지울 수 없어요"):
            store.remove(1)
    finally:
        (tmp_path / "skills").chmod(0o755)


def test_a_plugin_that_is_a_skill_leaves_its_plugin_parts_behind(tmp_path: Path):
    home = tmp_path / ".claude"
    root = skill_dir(
        home / "plugins" / "cache" / "m" / "p" / "v1",
        "p",
        extra={"hooks/hooks.json": b"{}", "commands/c.md": b"c", "scripts/run.py": b"print()"},
    )
    _install(home, {"p@m": [{"installPath": str(root)}]})
    _, files = ClaudeHomeSkillCatalog(home).load("plugin/p@m/v1")
    assert sorted(f.path for f in files) == ["SKILL.md", "scripts/run.py"]


def test_relative_install_paths_are_ignored(tmp_path: Path, monkeypatch):
    home = tmp_path / ".claude"
    skill_dir(home / "plugins" / "cache" / "p", "p")
    _install(home, {"p@m": [{"installPath": "cache/p"}]})
    monkeypatch.chdir(home / "plugins")
    assert ClaudeHomeSkillCatalog(home).list() == []


def test_a_long_non_ascii_skill_md_still_shows_its_name(tmp_path: Path):
    home = tmp_path / ".claude"
    d = home / "skills" / "big"
    d.mkdir(parents=True)
    (d / "SKILL.md").write_text("---\nname: 기획\ndescription: 설명\n---\n" + "가나다라\n" * 9000)
    [s] = ClaudeHomeSkillCatalog(home).list()
    assert (s.name, s.description) == ("기획", "설명")
