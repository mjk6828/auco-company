import os
from pathlib import Path

import pytest

from app.office.infrastructure import folders as folders_module
from app.office.infrastructure.folders import LocalFolderBrowser
from app.shared.domain import Invalid


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    for name in ["beta", "Alpha", ".hidden", "gamma"]:
        (tmp_path / name).mkdir()
    (tmp_path / "file.txt").write_text("x")
    (tmp_path / "dangling").symlink_to(tmp_path / "nowhere")  # broken link
    return tmp_path


def ls(path, hidden=False):  # type: ignore[no-untyped-def]
    return LocalFolderBrowser().list(path, show_hidden=hidden)


def test_lists_only_folders(tree):
    listing = ls(str(tree))
    assert listing.folders == ["Alpha", "beta", "gamma"]  # no files, no hidden, no broken link
    assert (listing.path, listing.parent, listing.truncated) == (str(tree.resolve()), str(tree.resolve().parent), False)


def test_sorts_ignoring_case(tmp_path):
    for name in ["Beta", "alpha", "Charlie"]:
        (tmp_path / name).mkdir()
    assert ls(str(tmp_path)).folders == ["alpha", "Beta", "Charlie"]  # a plain sort would put capitals first


def test_hidden_folders_on_request(tree):
    assert ls(str(tree), hidden=True).folders == [".hidden", "Alpha", "beta", "gamma"]


def test_defaults_to_home_and_expands_tilde():
    home = str(Path.home().resolve())
    assert ls(None).path == home
    assert ls("~").path == home


def test_root_has_no_parent():
    assert ls("/").parent is None


def test_rejects_relative_even_when_it_exists(tree, monkeypatch):
    monkeypatch.chdir(tree)
    with pytest.raises(Invalid):
        ls("beta")


def test_rejects_missing_or_file(tree):
    with pytest.raises(Invalid):
        ls("/definitely/not/here")
    with pytest.raises(Invalid):
        ls(str(tree / "file.txt"))


def test_dotdot_is_normalised(tree):
    assert ls(str(tree / "beta" / "..")).path == str(tree.resolve())


def test_long_listings_are_cut_and_flagged(tree, monkeypatch):
    monkeypatch.setattr(folders_module, "MAX_ENTRIES", 2)
    listing = ls(str(tree))
    assert listing.folders == ["Alpha", "beta"] and listing.truncated


@pytest.mark.skipif(hasattr(os, "geteuid") and os.geteuid() == 0, reason="root can read anything")
def test_unreadable_folder_is_a_friendly_error(tmp_path):
    locked = tmp_path / "locked"
    locked.mkdir()
    locked.chmod(0o000)
    try:
        with pytest.raises(Invalid):
            ls(str(locked))
    finally:
        locked.chmod(0o755)
