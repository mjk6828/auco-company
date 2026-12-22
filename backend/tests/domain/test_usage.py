"""💰 reading claude's usage numbers: range-checked, never guessed."""

from __future__ import annotations

import math

import pytest

from app.work.domain.task import TaskKind
from app.work.domain.usage import (
    PartialUsage,
    UsageKind,
    UsageNumbers,
    from_result,
    model_name,
    read_limits,
)


def test_every_task_kind_counts_under_a_usage_kind():
    assert {UsageKind.of_task(k) for k in TaskKind} == set(UsageKind) - {UsageKind.PATH, UsageKind.DRAFT}
    assert UsageKind.of_task(TaskKind.WORKFLOW) is UsageKind.RECIPE
    assert UsageKind.of_task(TaskKind.DIVISION_OPINION) is UsageKind.MEETING
    assert UsageKind.of_task(TaskKind.DIVISION_REPORT) is UsageKind.REPORT


@pytest.mark.parametrize("bad", [-1, math.nan, math.inf, 10**12, "12", True, None, [3]])
def test_broken_numbers_are_dropped(bad):
    n = from_result({"usage": {"input_tokens": bad, "output_tokens": 5}, "total_cost_usd": bad, "num_turns": bad})
    assert n.input_tokens is None and n.cost_usd is None and n.turns is None and n.output_tokens == 5


def test_the_model_is_the_one_that_cost_most_and_only_a_plain_name():
    final = {"modelUsage": {"claude-small": {"costUSD": 0.001}, "claude-big": {"costUSD": 0.3}}}
    assert from_result(final, "haiku").model == "claude-big"
    assert from_result({}, "haiku").model == "haiku"
    assert from_result({"modelUsage": {"<script>": {"costUSD": 9}}}, "sonnet").model == "sonnet"
    assert model_name("a" * 61) is None and model_name("claude 5") is None
    assert model_name("claude-opus-5.5") == "claude-opus-5.5"


def test_partial_usage_counts_each_message_once():
    p = PartialUsage()
    assert p.numbers() is None
    u = {"input_tokens": 2, "output_tokens": 10, "cache_creation_input_tokens": 100}
    for _ in range(3):  # one message repeated per content block
        p.add({"type": "assistant", "message": {"id": "m1", "model": "claude-haiku-5-5", "usage": u}})
    p.add({"type": "assistant", "message": {"id": "m2", "usage": {"input_tokens": 1, "output_tokens": -4}}})
    p.add({"type": "assistant", "message": "not a dict"})
    assert p.numbers(500) == UsageNumbers(
        model="claude-haiku-5-5",
        input_tokens=3,
        output_tokens=10,
        cache_read_tokens=0,
        cache_write_tokens=100,
        duration_ms=500,
        turns=2,
        exact=False,
    )


def test_limits_keep_known_looking_windows_only():
    got = read_limits(
        {
            "rate_limit_info": {
                "unifiedWindows": {
                    "five_hour": {"utilization": 0.25, "resetsAt": 1797958800},
                    "seven_day": {"utilization": 3},  # out of range
                    "Bad Name": {"utilization": 0.1},
                    "weekly_opus": {"utilization": 1.2, "resetsAt": "soon"},  # a bit over: shown as full
                }
            }
        }
    )
    assert got is not None
    assert [(w.name, w.used, w.resets_at is not None) for w in got.windows] == [
        ("five_hour", 0.25, True),
        ("weekly_opus", 1.0, False),
    ]
    assert read_limits({"rate_limit_info": {"unifiedWindows": {}}}) is None
    assert read_limits({"rate_limit_info": "x"}) is None


def test_empty_numbers():
    assert UsageNumbers().empty and UsageNumbers(input_tokens=0).empty
    assert not UsageNumbers(cost_usd=0.0).empty and not UsageNumbers(output_tokens=1).empty
