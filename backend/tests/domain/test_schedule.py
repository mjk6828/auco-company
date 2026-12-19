from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.shared.domain import Invalid
from app.work.domain.schedule import MISSED, Schedule, days_label, next_after

SEOUL = ZoneInfo("Asia/Seoul")
NY = ZoneInfo("America/New_York")


def kst(y: int, mo: int, d: int, h: int, mi: int = 0) -> datetime:
    return datetime(y, mo, d, h, mi, tzinfo=SEOUL).astimezone(UTC)


def make(days=(0, 1, 2, 3, 4), at="09:00", now=None, **kw) -> Schedule:  # type: ignore[no-untyped-def]
    return Schedule.create(
        1,
        7,
        days,
        at,
        kw.pop("inputs", {}),
        kw.pop("blanks", []),
        kw.pop("enabled", True),
        now or kst(2026, 12, 21, 8),
        SEOUL,
    )


def test_the_next_time_is_the_next_chosen_weekday_in_local_time():
    # 2026-12-19 is a Saturday
    sat_noon = kst(2026, 12, 19, 12)
    assert next_after(frozenset(range(5)), "09:00", sat_noon, SEOUL) == kst(2026, 12, 21, 9)  # Monday
    assert next_after(frozenset({5}), "13:00", sat_noon, SEOUL) == kst(2026, 12, 19, 13)  # later today
    assert next_after(frozenset({5}), "12:00", sat_noon, SEOUL) == kst(2026, 12, 26, 12)  # strictly after now
    assert next_after(frozenset(range(7)), "00:00", sat_noon, SEOUL) == kst(2026, 12, 20, 0)


def test_a_time_that_does_not_exist_that_day_is_skipped():
    # New York jumps from 02:00 to 03:00 on Sunday 2026-03-08
    sat = datetime(2026, 3, 7, 12, tzinfo=NY).astimezone(UTC)
    got = next_after(frozenset({6}), "02:30", sat, NY)
    assert got == datetime(2026, 3, 15, 2, 30, tzinfo=NY).astimezone(UTC)


def test_days_time_and_blank_values_are_checked():
    with pytest.raises(Invalid):
        make(days=())
    with pytest.raises(Invalid):
        make(days=(7,))
    with pytest.raises(Invalid):
        make(at="24:00")
    with pytest.raises(Invalid):
        make(at="09:03")  # 5-minute steps
    with pytest.raises(Invalid):
        make(at="0٥:٠٠")  # ASCII digits only
    with pytest.raises(Invalid):
        make(days=(True,))
    with pytest.raises(Invalid, match="물어볼 사람이 없어요"):
        make(blanks=["주제"])
    s = make(blanks=["주제"], inputs={"주제": " 날씨\u202e ", "남는것": "x"})
    assert s.inputs == {"주제": "날씨"}  # cleaned, only the picture's blanks
    assert make(blanks=["주제"], enabled=False).inputs == {}  # a turned-off one may wait for its values
    assert make(at=" 07:05 ").at == "07:05"


def test_labels():
    assert days_label(frozenset(range(7))) == "매일"
    assert days_label(frozenset(range(5))) == "평일"
    assert days_label(frozenset({5, 6})) == "주말"
    assert days_label(frozenset({3, 0})) == "월·목"
    assert make(days=(0, 3), at="18:00").label == "월·목 18:00"


def test_coming_round_moves_on_first_and_knows_a_missed_time():
    s = make(now=kst(2026, 12, 21, 8))  # Monday 08:00
    assert s.next_at == kst(2026, 12, 21, 9) and not s.due(kst(2026, 12, 21, 8, 59))
    now = kst(2026, 12, 21, 9, 0) + timedelta(seconds=30)
    assert s.due(now)
    slot, missed = s.came_round(now, SEOUL)
    assert (slot, missed, s.next_at, s.last_at, s.version) == (
        kst(2026, 12, 21, 9),
        False,
        kst(2026, 12, 22, 9),
        slot,
        2,
    )
    s.ran(12)
    assert (s.last_run_id, s.last_note) == (12, None)
    late = kst(2026, 12, 22, 9) + timedelta(hours=3)  # the app was off at 09:00
    slot, missed = s.came_round(late, SEOUL)
    assert missed and s.last_note == MISSED and s.last_run_id is None and s.next_at == kst(2026, 12, 23, 9)
    s.skipped("  앞 실행이\n안 끝났어요 " + "가" * 300)
    assert s.last_note.startswith("앞 실행이 안 끝났어요") and len(s.last_note) == 200


def test_turned_off_has_no_next_time_and_is_never_due():
    s = make(enabled=False)
    assert s.next_at is None and not s.due(kst(2030, 1, 1, 0))
    s.change((5,), "10:00", {}, [], True, kst(2026, 12, 19, 12), SEOUL)
    assert s.next_at == kst(2026, 12, 26, 10) and s.version == 2
