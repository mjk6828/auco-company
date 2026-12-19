"""🏢 Divisions: a name, an emoji, member offices (one division each) and the team whose lead heads it."""

import pytest

from app.office.domain.division import MAX_NAME, Division
from app.office.domain.office import MAX_BLURB, Office, WorkDir
from app.shared.domain import Invalid


def test_names_and_emoji_are_one_visible_line():
    d = Division.create("  본업\n팀들\u202e ", "")
    assert (d.name, d.emoji, d.head_office_id) == ("본업 팀들", "🏢", None)
    assert Division.create("사이드", "🧪").emoji == "🧪"
    assert Division.create("가족", "👨‍👩‍👧").emoji == "👨‍👩‍👧"  # joiners kept
    for bad in ("", " \n", "가" * (MAX_NAME + 1)):
        with pytest.raises(Invalid):
            Division.create(bad)
    for bad in ("ab", "🏢🏢🏢🏢🏢🏢🏢🏢🏢", "1"):
        with pytest.raises(Invalid):
            Division.create("본업", bad)


def test_the_head_is_one_of_the_member_teams():
    d = Division.create("본업")
    d.choose_head(2, {1, 2})
    assert d.head_office_id == 2
    with pytest.raises(Invalid):
        d.choose_head(3, {1, 2})
    d.office_left(1)
    assert d.head_office_id == 2
    d.office_left(2)
    assert d.head_office_id is None
    d.choose_head(None, set())
    assert d.head_office_id is None


def test_an_office_joins_one_division_and_says_what_it_left():
    o = Office.open("팀", WorkDir("/work/team"))
    assert o.join(1) is None and o.division_id == 1
    assert o.join(1) is None  # staying put is not leaving
    assert o.join(2) == 1 and o.division_id == 2
    assert o.join(None) == 2 and o.division_id is None


def test_a_blurb_is_one_short_line():
    o = Office.open("팀", WorkDir("/work/team"))
    o.describe("  결제·주문을\n맡아요\u202e ")
    assert o.blurb == "결제·주문을 맡아요"
    with pytest.raises(Invalid):
        o.describe("가" * (MAX_BLURB + 1))
