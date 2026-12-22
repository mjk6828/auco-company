"""💰 사용량: recording what each claude process used (`docs/specs/2026-12-22-usage.md`)."""

from __future__ import annotations

import logging
from typing import Optional

from ..domain.ports import AgentOutcome, UsageLog
from ..domain.usage import SubscriptionLimits, UsageNumbers, UsageRecord, UsageTag, money

log = logging.getLogger(__name__)


class RecordUsage:
    """Called once per claude process, whatever ran it and however it ended. Keeps the latest subscription
    limits claude reported (in memory: unknown again after a restart until the next run)."""

    def __init__(self, usage: UsageLog) -> None:
        self.usage = usage
        self.limits: Optional[SubscriptionLimits] = None

    def __call__(self, tag: UsageTag, outcome: AgentOutcome) -> None:
        if outcome.limits is not None and (self.limits is None or outcome.limits.seen_at >= self.limits.seen_at):
            self.limits = outcome.limits
        numbers = outcome.usage
        if numbers is None and outcome.cost_usd is not None:  # a runner that only knows the cost
            numbers = UsageNumbers(cost_usd=money(outcome.cost_usd))
        if numbers is None or numbers.empty:
            return
        try:
            self.usage.add(UsageRecord(tag, numbers))
        except Exception:  # counting must never break the work it counts
            log.exception("could not record usage of %s", tag)
