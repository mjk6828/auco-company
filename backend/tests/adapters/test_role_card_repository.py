import pytest

from app.migrate import upgrade_db
from app.shared.domain import Conflict
from app.shared.infrastructure.db import Database
from app.staff.domain.role_card import RoleCard
from app.staff.infrastructure.repository import SqlRoleCardRepository


@pytest.fixture
def repo(tmp_path):
    db = Database(tmp_path)
    upgrade_db(db.engine)
    return SqlRoleCardRepository(db)


def test_round_trip(repo):
    c = RoleCard.create(name="마케터", emoji="📣", persona="p", routine="r", existing=[])
    c.set_skills([3, 1], usable={1, 3})
    repo.add(c)
    got = repo.get(c.id)
    assert (got.name, got.emoji, got.persona, got.routine, got.skills) == ("마케터", "📣", "p", "r", [3, 1])
    assert got.created_at == c.created_at
    got.edit(routine="새 업무", others=[])
    got.detach_skill(3)
    repo.save(got)
    again = repo.get(c.id)
    assert (again.routine, again.skills, again.updated_at) == ("새 업무", [1], got.updated_at)
    assert [x.name for x in repo.list_all()] == ["마케터"]
    repo.delete(c.id)
    assert repo.get(c.id) is None and repo.list_all() == []


def test_a_name_taken_in_between_is_a_conflict(repo):
    repo.add(RoleCard.create(name="마케터", existing=[]))
    with pytest.raises(Conflict):
        repo.add(RoleCard.create(name="마케터", existing=[]))  # the check saw no cards (a race)
    assert len(repo.list_all()) == 1
