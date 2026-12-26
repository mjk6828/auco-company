"""💰 사용량: recording what each claude process used (`docs/specs/2026-12-22-usage.md`)."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any, Optional

from ...shared.domain import Invalid, iso, utcnow
from ..domain.ports import (
    AgentOutcome,
    MemberDirectory,
    RunRepository,
    TaskRepository,
    UsageAlertStore,
    UsageLog,
    WorkflowRepository,
    WorkplaceDirectory,
)
from ..domain.task import TaskKind
from ..domain.usage import (
    MAX_COST_USD,
    SubscriptionLimits,
    UsageKind,
    UsageNumbers,
    UsageRecord,
    UsageTag,
    money,
)
from ..domain.workflow_run import RunStatus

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


# ---------- reading ----------

MAX_DAYS = 90
TZ_RANGE = (-12 * 60, 14 * 60)  # minutes east of UTC, as the browser says (-getTimezoneOffset())
AVG_RUNS = 5  # a recipe's "한 번에 약": the mean of its last finished runs
LEFT = "(나간 직원)"
GONE_RECIPE = "(지운 레시피)"
GONE_OFFICE = "(닫은 사무실)"
NO_OFFICE = "사무실 밖(직무·꾸러미 초안)"
KIND_LABEL = {
    UsageKind.ORDER: "📝 지시",
    UsageKind.ROUTINE: "🔁 기본 업무",
    UsageKind.MEETING: "💬 회의",
    UsageKind.ISSUE: "📌 이슈 업무",
    UsageKind.REPORT: "📥 보고",
    UsageKind.RECIPE: "📋 레시피 단계",
    UsageKind.PATH: "🔀 길 고르기",
    UsageKind.DRAFT: "✨ AI 초안",
}
BAD_DAYS = f"기간은 1–{MAX_DAYS}일로 골라 주세요."
BAD_TZ = "시간대가 이상해요."
BAD_ALERT = "알림 금액은 $0.01–$1,000 사이로 적어 주세요(끄려면 비워 두세요)."


@dataclass
class Totals:
    """`tokens`: input + output + cache writes, the big number next to the estimate (cache reads are cheap and
    many: only in the details). `inexact`: records of stopped processes ("at least"); `no_cost`: records
    without an estimate (stopped ones, or a runner that knew no cost)."""

    cost_usd: float = 0.0
    tokens: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    count: int = 0
    inexact: int = 0
    no_cost: int = 0

    def add(self, n: UsageNumbers) -> None:
        self.cost_usd += n.cost_usd or 0.0
        self.input_tokens += n.input_tokens or 0
        self.output_tokens += n.output_tokens or 0
        self.cache_read_tokens += n.cache_read_tokens or 0
        self.cache_write_tokens += n.cache_write_tokens or 0
        self.tokens = self.input_tokens + self.output_tokens + self.cache_write_tokens
        self.count += 1
        self.inexact += 0 if n.exact else 1
        self.no_cost += 1 if n.cost_usd is None else 0

    def tidy(self) -> Totals:
        """Float sums rounded for the screen (no 0.30000000000000004)."""
        self.cost_usd = round(self.cost_usd, 6)
        return self


@dataclass
class UsageRow:
    key: str
    label: str
    totals: Totals = field(default_factory=Totals)


@dataclass
class DayRow:
    date: str  # local YYYY-MM-DD
    totals: Totals = field(default_factory=Totals)
    by_kind: dict[str, float] = field(default_factory=dict)  # kind → estimate


@dataclass
class TopItem:
    kind: str
    label: str
    detail: str
    office_id: Optional[int]
    employee_id: Optional[int]
    task_id: Optional[int]
    run_id: Optional[int]
    workflow_id: Optional[int]
    at: str
    totals: Totals = field(default_factory=Totals)


@dataclass
class AlertView:
    daily_usd: Optional[float]
    today_cost_usd: float  # every office, today (local)
    over: bool


@dataclass
class LimitView:
    name: str
    used: float
    resets_at: Optional[str]


@dataclass
class UsageSummary:
    since: str  # local date of the first day
    days: list[DayRow]
    total: Totals
    employees: list[UsageRow]
    kinds: list[UsageRow]
    recipes: list[UsageRow]
    offices: list[UsageRow]  # only for every office (office_id None)
    top: list[TopItem]
    limits: list[LimitView]
    limits_seen_at: Optional[str]
    alert: AlertView


def _check(days: int, tz: int) -> None:
    if not 1 <= days <= MAX_DAYS:
        raise Invalid(BAD_DAYS)
    if not TZ_RANGE[0] <= tz <= TZ_RANGE[1]:
        raise Invalid(BAD_TZ)


def _local_day(at: datetime, tz: int) -> date:
    aware = at if at.tzinfo else at.replace(tzinfo=UTC)
    return (aware.astimezone(UTC) + timedelta(minutes=tz)).date()


def _day_start(d: date, tz: int) -> datetime:
    """The UTC moment local day `d` starts."""
    return datetime(d.year, d.month, d.day, tzinfo=UTC) - timedelta(minutes=tz)


def _ranked(rows: dict[str, UsageRow]) -> list[UsageRow]:
    return sorted(rows.values(), key=lambda r: (-r.totals.cost_usd, -r.totals.tokens, r.label))


class SummarizeUsage:
    """💰 창 and the lobby: what was used over the last `days` local days (today included)."""

    def __init__(
        self,
        log: UsageLog,
        members: MemberDirectory,
        workplaces: WorkplaceDirectory,
        workflows: WorkflowRepository,
        tasks: TaskRepository,
        alert: UsageAlertStore,
        record: RecordUsage,
        now: Callable[[], datetime] = utcnow,
    ) -> None:
        self.log, self.members, self.workplaces, self.workflows = log, members, workplaces, workflows
        self.tasks, self.alert, self.record, self.now = tasks, alert, record, now

    def __call__(self, office_id: Optional[int], days: int = 7, tz: int = 0) -> UsageSummary:
        _check(days, tz)
        today = _local_day(self.now(), tz)
        first = today - timedelta(days=days - 1)
        start, end = _day_start(first, tz), _day_start(today + timedelta(days=1), tz)
        records = self.log.between(start, end, office_id)

        dates = [(first + timedelta(days=i)).isoformat() for i in range(days)]
        day_rows = {d: DayRow(d) for d in dates}
        total = Totals()
        employees: dict[str, UsageRow] = {}
        kinds: dict[str, UsageRow] = {}
        recipes: dict[str, UsageRow] = {}
        offices: dict[str, UsageRow] = {}
        tops: dict[tuple[str, int], TopItem] = {}
        for rec in records:
            t, n = rec.tag, rec.numbers
            total.add(n)
            day = day_rows.get(_local_day(rec.at, tz).isoformat())
            if day is not None:
                day.totals.add(n)
                day.by_kind[t.kind.value] = day.by_kind.get(t.kind.value, 0.0) + (n.cost_usd or 0.0)
            self._row(kinds, t.kind.value, KIND_LABEL.get, t.kind).totals.add(n)
            if t.employee_id is not None:
                self._row(employees, str(t.employee_id), self._employee, t.employee_id).totals.add(n)
            if t.workflow_id is not None:
                self._row(recipes, str(t.workflow_id), self._recipe, t.workflow_id).totals.add(n)
            if office_id is None:
                key = str(t.office_id) if t.office_id is not None else "none"
                self._row(offices, key, self._office, t.office_id).totals.add(n)
            self._top(tops, rec).totals.add(n)

        for d in day_rows.values():
            d.totals.tidy()
            d.by_kind = {k: round(v, 6) for k, v in d.by_kind.items()}
        for rows in (employees, kinds, recipes, offices, tops):
            for row in rows.values():
                row.totals.tidy()
        total.tidy()
        top = sorted(tops.values(), key=lambda x: (-x.totals.cost_usd, -x.totals.tokens))[:5]
        for item in top:
            self._label(item)
        limits = self.record.limits
        return UsageSummary(
            since=first.isoformat(),
            days=list(day_rows.values()),
            total=total,
            employees=_ranked(employees),
            kinds=_ranked(kinds),
            recipes=_ranked(recipes),
            offices=_ranked(offices),
            top=top,
            limits=[
                LimitView(w.name, w.used, iso(w.resets_at) if w.resets_at else None)
                for w in (limits.windows if limits else ())
            ],
            limits_seen_at=iso(limits.seen_at) if limits else None,
            alert=self._alert(today, tz),
        )

    @staticmethod
    def check_tz(tz: int) -> None:
        _check(1, tz)

    def alert_view(self, tz: int = 0) -> AlertView:
        _check(1, tz)
        return self._alert(_local_day(self.now(), tz), tz)

    def _alert(self, today: date, tz: int) -> AlertView:
        every_today = Totals()  # every office: the alert is app-wide
        for rec in self.log.between(_day_start(today, tz), _day_start(today + timedelta(days=1), tz)):
            every_today.add(rec.numbers)
        limit = self.alert.get()
        spent = round(every_today.cost_usd, 6)
        return AlertView(limit, spent, limit is not None and spent >= limit)

    @staticmethod
    def _row(rows: dict[str, UsageRow], key: str, label: Callable[[Any], Optional[str]], of: Any) -> UsageRow:
        """The row of `key`, made on first sight with `label(of)` (looked up once per row)."""
        if key not in rows:
            rows[key] = UsageRow(key, label(of) or key)
        return rows[key]

    def _employee(self, employee_id: Optional[int]) -> str:
        m = self.members.find(employee_id) if employee_id is not None else None
        return m.name if m else LEFT

    def _recipe(self, workflow_id: Optional[int]) -> str:
        w = self.workflows.get(workflow_id) if workflow_id is not None else None
        return w.title if w else GONE_RECIPE

    def _office(self, office_id: Optional[int]) -> str:
        if office_id is None:
            return NO_OFFICE
        place = self.workplaces.find(office_id)
        return place.name if place else GONE_OFFICE

    @staticmethod
    def _top(tops: dict[tuple[str, int], TopItem], rec: UsageRecord) -> TopItem:
        """One recipe run (its steps, path picks and report) is one item; so is one task; else the record."""
        t = rec.tag
        if t.run_id is not None:
            key = ("run", t.run_id)
        elif t.task_id is not None:
            key = ("task", t.task_id)
        else:
            key = ("one", rec.id or 0)
        if key not in tops:
            kind = UsageKind.RECIPE if t.run_id is not None else t.kind
            tops[key] = TopItem(
                kind.value, "", "", t.office_id, t.employee_id, t.task_id, t.run_id, t.workflow_id, iso(rec.at)
            )
        item = tops[key]
        item.at = max(item.at, iso(rec.at))
        return item

    def _label(self, item: TopItem) -> None:
        if item.run_id is not None:
            item.label, item.detail = f"📋 {self._recipe(item.workflow_id)}", f"실행 #{item.run_id}"
            item.task_id = item.employee_id = None
            return
        kind = KIND_LABEL[UsageKind(item.kind)]
        item.label = f"{kind} · {self._employee(item.employee_id)}" if item.employee_id else kind
        task = self.tasks.get(item.task_id) if item.task_id is not None else None
        # only words the owner wrote (an order, a 🔁 routine); plans, reports and meeting turns carry agents' text
        if task is not None and task.kind in (TaskKind.ORDER, TaskKind.ROUTINE):
            first = task.prompt.strip().split("\n", 1)[0]
            item.detail = first if len(first) <= 40 else f"{first[:40]}…"


@dataclass
class RunUsage:
    run_id: int
    totals: Totals
    by_kind: dict[str, int]  # kind → how many claude processes


class GetRunUsage:
    """📋 the run screen: what one recipe run used (its steps, 🔀 path picks and the final report)."""

    def __init__(self, log: UsageLog) -> None:
        self.log = log

    def __call__(self, run_id: int) -> RunUsage:
        totals, by_kind = Totals(), dict[str, int]()
        for rec in self.log.for_runs([run_id]):
            totals.add(rec.numbers)
            by_kind[rec.tag.kind.value] = by_kind.get(rec.tag.kind.value, 0) + 1
        return RunUsage(run_id, totals.tidy(), by_kind)


@dataclass
class RecipeUsage:
    workflow_id: int
    runs: int  # finished runs averaged (at most AVG_RUNS)
    avg_cost_usd: float
    avg_tokens: int


class ListRecipeUsage:
    """📋 레시피 카드 and ⏰ 예약: each recipe's mean over its last finished (✅ done) runs that left records."""

    def __init__(self, log: UsageLog, workflows: WorkflowRepository, runs: RunRepository) -> None:
        self.log, self.workflows, self.runs = log, workflows, runs

    def __call__(self, office_id: int) -> list[RecipeUsage]:
        out: list[RecipeUsage] = []
        for wf in self.workflows.list_by_office(office_id):
            recent = self.runs.list_by_workflow(wf.id or 0, AVG_RUNS * 4, whole=True)
            done = [r.id for r in recent if r.status is RunStatus.DONE]
            per_run: dict[int, Totals] = {}
            for rec in self.log.for_runs([i for i in done if i is not None]):
                per_run.setdefault(rec.tag.run_id or 0, Totals()).add(rec.numbers)
            last = [per_run[i] for i in done if i in per_run][:AVG_RUNS]
            if last:
                out.append(
                    RecipeUsage(
                        wf.id or 0,
                        len(last),
                        round(sum(t.cost_usd for t in last) / len(last), 6),
                        round(sum(t.tokens for t in last) / len(last)),
                    )
                )
        return out


class SetUsageAlert:
    def __init__(self, store: UsageAlertStore) -> None:
        self.store = store

    def __call__(self, daily_usd: Optional[float]) -> Optional[float]:
        if daily_usd is not None and (isinstance(daily_usd, bool) or not 0.01 <= daily_usd <= MAX_COST_USD):
            raise Invalid(BAD_ALERT)  # NaN fails the range too
        value = round(daily_usd, 2) if daily_usd is not None else None
        self.store.set(value)
        return value
