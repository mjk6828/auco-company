"""Settings read from the environment: the approval wait."""

from __future__ import annotations

import pytest

from app.settings import DEFAULT_APPROVAL_WAIT_S, Settings


def test_an_approval_waits_two_hours_by_default(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("AUTOCO_APPROVAL_WAIT_S", raising=False)
    assert Settings().approval_wait_s == Settings.from_env().approval_wait_s == DEFAULT_APPROVAL_WAIT_S == 7200


@pytest.mark.parametrize(("raw", "seconds"), [("900", 900.0), ("60", 60.0), ("86400", 86400.0)])
def test_the_wait_can_be_set(monkeypatch: pytest.MonkeyPatch, raw: str, seconds: float):
    monkeypatch.setenv("AUTOCO_APPROVAL_WAIT_S", raw)
    assert Settings.from_env().approval_wait_s == seconds


@pytest.mark.parametrize("raw", ["", "abc", "10", "100000", "-5", "nan", "inf"])
def test_an_odd_wait_means_the_default(monkeypatch: pytest.MonkeyPatch, raw: str):
    monkeypatch.setenv("AUTOCO_APPROVAL_WAIT_S", raw)
    assert Settings.from_env().approval_wait_s == DEFAULT_APPROVAL_WAIT_S
