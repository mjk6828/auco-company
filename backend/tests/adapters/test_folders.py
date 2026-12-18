from pathlib import Path

import pytest

from app.office.infrastructure.folders import LocalFolderBrowser
from app.shared.domain import Invalid


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    for name in ["beta", "Alpha", ".hidden", "gamma"]:
        (tmp_path / name).mkdir()
    (tmp_path / "file.txt").write_text("x")
    return tmp_path


def test_lists_only_folders_sorted_case_insensitively(tree):
    listing = LocalFolderBrowser().list(str(tree), show_hidden=False)
    assert listing.folders == ["Alpha", "beta", "gamma"]  # no files, no hidden
    assert (listing.path, listing.parent, listing.truncated) == (str(tree.resolve()), str(tree.resolve().parent), False)


def test_hidden_folders_on_request(tree):
    listing = LocalFolderBrowser().list(str(tree), show_hidden=True)
    assert listing.folders == [".hidden", "Alpha", "beta", "gamma"]


def test_defaults_to_home():
    assert LocalFolderBrowser().list(None, show_hidden=False).path == str(Path.home())


def test_root_has_no_parent():
    assert LocalFolderBrowser().list("/", show_hidden=False).parent is None


@pytest.mark.parametrize("bad", ["relative/dir", "/definitely/not/here"])
def test_rejects_relative_or_missing(bad):
    with pytest.raises(Invalid):
        LocalFolderBrowser().list(bad, show_hidden=False)


def test_rejects_a_file(tree):
    with pytest.raises(Invalid):
        LocalFolderBrowser().list(str(tree / "file.txt"), show_hidden=False)


def test_dotdot_is_normalised(tree):
    assert LocalFolderBrowser().list(str(tree / "beta" / ".."), show_hidden=False).path == str(tree.resolve())
