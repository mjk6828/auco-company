import pytest

from app.shared.domain import Conflict, Invalid
from app.work.domain.issue import (
    MAX_PLAN_ITEMS,
    MAX_SPEECH,
    Issue,
    IssueStatus,
    MeetingNote,
    NoteKind,
    Plan,
    Priority,
)

TEAM = {2, 3, 5}


def plan(**over):
    raw = {"summary": "요약", "tasks": [{"assignee_id": 2, "prompt": "API", "after": []}]}
    raw.update(over)
    return Plan.parse(raw, TEAM)


def issue():
    return Issue.post(1, "  비밀번호 찾기  ", "로그인 페이지에", Priority.HIGH)


def test_post_trims_and_requires_a_title():
    i = issue()
    assert (i.title, i.status, i.priority) == ("비밀번호 찾기", IssueStatus.OPEN, Priority.HIGH)
    with pytest.raises(Invalid):
        Issue.post(1, "  ", "")
    with pytest.raises(Invalid):
        Issue.post(1, "x" * 101, "")


def test_priority_parse():
    assert Priority.parse("low") is Priority.LOW
    with pytest.raises(Invalid):
        Priority.parse("urgent")


def test_edit_only_while_open():
    i = issue()
    i.edit(title="새 제목", priority=Priority.LOW)
    assert (i.title, i.priority) == ("새 제목", Priority.LOW)
    i.start_meeting(lead_id=9)
    with pytest.raises(Conflict):
        i.edit(title="또")


def test_whole_way_from_posting_to_done():
    i = issue()
    i.start_meeting(lead_id=9, rounds=2)
    assert (i.status, i.lead_id, i.rounds, i.meetings) == (IssueStatus.MEETING, 9, 2, 1)
    i.planned(plan())
    assert i.status is IssueStatus.PLANNED
    i.revise_plan(plan(summary="고친 요약"))
    assert i.plan and i.plan.summary == "고친 요약"
    assert i.approve_plan() is i.plan and i.status is IssueStatus.IN_PROGRESS
    i.start_report()
    i.reported("  다 했어요  ")
    assert (i.status, i.report) == (IssueStatus.REVIEW, "다 했어요")
    i.finish()
    assert i.status is IssueStatus.DONE
    with pytest.raises(Conflict):
        i.close()


def test_steps_out_of_order_conflict():
    i = issue()
    for step in (i.approve_plan, i.start_report, i.finish, lambda: i.planned(plan()), lambda: i.reported("x")):
        with pytest.raises(Conflict):
            step()
    i.start_meeting(lead_id=9)
    with pytest.raises(Conflict):
        i.start_meeting(lead_id=9)  # already being handled


def test_rounds_are_limited():
    with pytest.raises(Invalid):
        issue().start_meeting(lead_id=9, rounds=3)
    with pytest.raises(Invalid):
        issue().start_meeting(lead_id=9, rounds=0)


def test_rethink_keeps_the_memo_and_starts_a_new_meeting():
    i = issue()
    i.start_meeting(lead_id=9)
    i.planned(plan())
    i.rethink(lead_id=9, note="QA도 넣어 주세요")
    assert (i.status, i.notes, i.plan, i.meetings) == (IssueStatus.MEETING, ["QA도 넣어 주세요"], None, 2)
    with pytest.raises(Conflict):
        i.rethink(lead_id=9)  # mid-meeting


def test_failure_and_meeting_again():
    i = issue()
    i.start_meeting(lead_id=9)
    i.fail("팀장이 계획을 못 냈어요")
    assert i.status is IssueStatus.FAILED and i.failure
    i.start_meeting(lead_id=9)
    assert i.status is IssueStatus.MEETING and i.failure is None
    with pytest.raises(Conflict):
        issue().fail("x")  # open: nothing to fail


def test_close_reports_what_was_going_on():
    i = issue()
    i.start_meeting(lead_id=9)
    assert i.close() is IssueStatus.MEETING
    assert i.status is IssueStatus.CLOSED
    with pytest.raises(Conflict):
        i.close()


# ---------- plan: written by an agent, so checked ----------


def test_plan_parse_keeps_order_rules():
    p = Plan.parse(
        {
            "summary": "s",
            "tasks": [
                {"assignee_id": 2, "prompt": " a ", "after": []},
                {"assignee_id": 3, "prompt": "b", "after": [0]},
                {"assignee_id": 5, "prompt": "c", "after": [1, 0, 0]},
            ],
        },
        TEAM,
    )
    assert [(t.assignee_id, t.prompt, t.after) for t in p.items] == [(2, "a", ()), (3, "b", (0,)), (5, "c", (0, 1))]
    assert Plan.parse(p.to_dict(), TEAM) == p


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        {"tasks": []},
        {"tasks": [{"assignee_id": 2, "prompt": "a"}] * (MAX_PLAN_ITEMS + 1)},
        {"tasks": [{"assignee_id": 99, "prompt": "a"}]},  # not in this office
        {"tasks": [{"assignee_id": True, "prompt": "a"}]},
        {"tasks": [{"assignee_id": "2", "prompt": "a"}]},
        {"tasks": [{"assignee_id": 2, "prompt": "  "}]},
        {"tasks": [{"assignee_id": 2, "prompt": "x" * 2001}]},
        {"tasks": [{"assignee_id": 2, "prompt": "a", "after": [0]}]},  # itself
        {"tasks": [{"assignee_id": 2, "prompt": "a"}, {"assignee_id": 3, "prompt": "b", "after": [1]}]},
        {"tasks": [{"assignee_id": 2, "prompt": "a", "after": [-1]}]},
        {"tasks": [{"assignee_id": 2, "prompt": "a", "after": "0"}]},
        {"tasks": ["a"]},
        {"tasks": [{"assignee_id": 2, "prompt": "a"}, {"assignee_id": 3, "prompt": "b", "after": [True]}]},
        {"tasks": [{"assignee_id": 2, "prompt": "a"}, {"assignee_id": 3, "prompt": "b", "after": [0] * 9}]},
        {"summary": None, "tasks": [{"assignee_id": 2, "prompt": "a"}]},
        {"summary": {"x": 1}, "tasks": [{"assignee_id": 2, "prompt": "a"}]},
    ],
)
def test_plan_parse_refuses_bad_plans(raw):
    with pytest.raises(Invalid):
        Plan.parse(raw, TEAM)


def test_meeting_note_is_clipped():
    n = MeetingNote.said(1, 2, NoteKind.OPINION, 1, "  " + "가" * 5000, meeting=1)
    assert len(n.text) == MAX_SPEECH and n.text.startswith("가")


def test_plan_text_loses_control_characters():
    p = plan(summary="요약\x1b[31m", tasks=[{"assignee_id": 2, "prompt": "a\x00b\u202ec\n다음 줄", "after": []}])
    assert p.summary == "요약 [31m" and p.items[0].prompt == "a b c\n다음 줄"


def test_rethink_only_from_a_plan_a_report_or_a_failure():
    i = issue()
    i.start_meeting(1, 1)
    i.planned(plan())
    i.approve_plan()  # in progress
    with pytest.raises(Conflict):
        i.rethink(1, "중간에")


def test_memos_are_limited():
    from app.work.domain.issue import MAX_NOTES

    i = issue()
    i.start_meeting(1, 1)
    for n in range(MAX_NOTES):
        i.planned(plan())
        i.rethink(1, f"메모 {n}")
    i.planned(plan())
    with pytest.raises(Conflict):
        i.rethink(1, "하나 더")
    assert len(i.notes) == MAX_NOTES


def test_a_plan_that_could_not_be_read_is_not_approved():
    i = issue()
    i.start_meeting(1, 1)
    i.planned(plan())
    i.plan = None  # what a corrupt stored plan reads back as
    with pytest.raises(Conflict):
        i.approve_plan()


def test_plan_key_names_the_exact_plan():
    a = Plan.parse({"summary": "s", "tasks": [{"assignee_id": 1, "prompt": "일"}]}, {1, 2})
    same = Plan.parse({"tasks": [{"prompt": "일", "assignee_id": 1, "after": []}], "summary": "s"}, {1, 2})
    other = Plan.parse({"summary": "s", "tasks": [{"assignee_id": 2, "prompt": "일"}]}, {1, 2})
    assert a.key == same.key != other.key
