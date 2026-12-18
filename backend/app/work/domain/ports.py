from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from enum import Enum
from typing import Optional, Protocol

from .task import LogEntry, LogKind, Task, TaskStatus

# ---------- what work needs to know about other contexts ----------


@dataclass(frozen=True)
class Member:
    """An employee, as the work context sees them."""

    id: int
    office_id: int
    name: str
    role: str
    persona: str
    model: str
    permission_mode: str
    session_id: Optional[str]
    routine: str = ""


@dataclass(frozen=True)
class Workplace:
    id: int
    name: str
    workdir: str
    workdir_exists: bool


class MemberDirectory(Protocol):
    def find(self, employee_id: int) -> Optional[Member]: ...
    def members_of(self, office_id: int) -> list[Member]: ...


class WorkplaceDirectory(Protocol):
    def find(self, office_id: int) -> Optional[Workplace]: ...


# ---------- persistence and scheduling ----------


class TaskRepository(Protocol):
    def get(self, task_id: int) -> Optional[Task]: ...
    def add(self, task: Task) -> Task: ...
    def save(self, task: Task) -> list[LogEntry]:
        """Store the task and its new log entries; returns those entries with ids."""
        ...

    def list_by_employee(self, employee_id: int, limit: int) -> list[Task]: ...
    def list_by_status(self, status: TaskStatus) -> list[Task]: ...
    def list_active(self, employee_id: int) -> list[Task]:
        """Queued or running tasks of one employee."""
        ...

    def logs(self, task_id: int) -> list[LogEntry]: ...
    def delete_by_employee(self, employee_id: int) -> None: ...


class TaskQueue(Protocol):
    """Per-employee FIFO: one employee works on one task at a time."""

    def submit(self, employee_id: int, task_id: int, fresh_session: bool = False) -> None: ...
    def forget(self, employee_id: int) -> None: ...


# ---------- the agent that does the work ----------


@dataclass(frozen=True)
class AgentRequest:
    task_id: int
    prompt: str
    workdir: str
    model: str
    permission_mode: str
    system_prompt: str
    resume_session: Optional[str]


@dataclass(frozen=True)
class AgentOutput:
    kind: LogKind
    summary: str


class AgentEnd(str, Enum):
    DONE = "done"
    FAILED = "failed"  # the agent reported an error result
    CRASHED = "crashed"  # the process ended without a result
    CANCELLED = "cancelled"
    RESUME_FAILED = "resume_failed"  # the session to resume does not exist


@dataclass(frozen=True)
class AgentOutcome:
    end: AgentEnd
    result: Optional[str] = None
    cost_usd: Optional[float] = None
    session_id: Optional[str] = None
    error: Optional[str] = None


@dataclass(frozen=True)
class AgentInfo:
    bin: str
    path: Optional[str]
    version: Optional[str]


class AgentRunner(Protocol):
    def available(self) -> bool: ...
    async def info(self) -> AgentInfo: ...
    async def run(
        self,
        request: AgentRequest,
        on_output: Callable[[AgentOutput], Awaitable[None]],
        on_session: Callable[[str], Awaitable[None]],
    ) -> AgentOutcome: ...
    def cancel(self, task_id: int) -> bool:
        """Stop a running task. False when it is not running."""
        ...

    async def shutdown(self) -> None: ...
