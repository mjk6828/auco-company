import pytest

from app.office.domain.office import Office, WorkDir
from app.shared.domain import Conflict, Invalid


def test_workdir_must_be_absolute_and_exist(tmp_path):
    assert WorkDir.of(str(tmp_path)).exists()
    with pytest.raises(Invalid):
        WorkDir.of("relative/path")
    with pytest.raises(Invalid):
        WorkDir.of(str(tmp_path / "missing"))


def test_workdir_rejects_a_file(tmp_path):
    f = tmp_path / "a.txt"
    f.write_text("x")
    with pytest.raises(Invalid):
        WorkDir.of(str(f))


def test_open_rename_repaint(tmp_path):
    o = Office.open("팀", WorkDir.of(str(tmp_path)))
    with pytest.raises(Invalid):
        o.rename("  ")
    with pytest.raises(Invalid):
        o.repaint("neon")
    o.repaint("mint")


def test_office_with_workers_cannot_close(tmp_path):
    o = Office.open("팀", WorkDir.of(str(tmp_path)))
    o.ensure_closable(0)
    with pytest.raises(Conflict):
        o.ensure_closable(1)
