from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from typing import Optional, Protocol

from .approval import ApprovalRequest
from .division_issue import DivisionIssue, DivisionNote, DivisionStatus
from .github import TrackerIssue
from .issue import Issue, IssueStatus, MeetingNote
from .publication import Publication
from .result_edit import ResultEdit
from .schedule import Schedule
from .task import LogEntry, LogKind, Task, TaskStatus
from .usage import SubscriptionLimits, UsageNumbers, UsageRecord, UsageTag
from .workflow import Workflow
from .workflow_run import RunStatus, WorkflowRun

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
    allowed_tools: tuple[str, ...] = ()
    skills: tuple[int, ...] = ()  # 🧰 skill library ids
    is_lead: bool = False


@dataclass(frozen=True)
class Workplace:
    id: int
    name: str
    workdir: str
    workdir_exists: bool
    brief: str = ""  # 📋 일 메모: the owner's standing rules for this team's work (owner's words)


class MemberDirectory(Protocol):
    def find(self, employee_id: int) -> Optional[Member]: ...
    def members_of(self, office_id: int) -> list[Member]: ...


class FolderGuard(Protocol):
    """📂 whether paths, links followed, stay inside the office folder."""

    def inside(self, workdir: str, paths: tuple[str, ...]) -> bool: ...


class GitGuard(Protocol):
    """🔑 whether the office folder's own git would run a program (hooks, config keys naming one)."""

    def runs_code(self, workdir: str) -> bool: ...


class WorkplaceDirectory(Protocol):
    def find(self, office_id: int) -> Optional[Workplace]: ...


@dataclass(frozen=True)
class Team:
    """🏢 an office in a division, as the work context sees it."""

    office_id: int
    name: str
    blurb: str


@dataclass(frozen=True)
class DivisionInfo:
    id: int
    name: str
    emoji: str
    head_office_id: Optional[int]
    teams: tuple[Team, ...]


class DivisionDirectory(Protocol):
    def find(self, division_id: int) -> Optional[DivisionInfo]: ...


@dataclass(frozen=True)
class SkillFileCopy:
    path: str  # relative path inside the skill folder
    data: bytes
    executable: bool


@dataclass(frozen=True)
class SkillMount:
    slug: str  # claude knows it as auco-skills:<slug>
    files: tuple[SkillFileCopy, ...]  # the reviewed bytes, written into a fresh folder for each run


@dataclass(frozen=True)
class SkillKit:
    mounts: tuple[SkillMount, ...] = ()
    notes: tuple[str, ...] = ()  # skills left out, for the diary


class SkillShelf(Protocol):
    def prepare(self, skill_ids: tuple[int, ...]) -> SkillKit: ...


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
    def list_by_issue(self, issue_id: int) -> list[Task]: ...
    def list_by_run(self, run_id: int) -> list[Task]: ...
    def results_of_runs(self, run_ids: list[int]) -> dict[tuple[int, str], str]:
        """(run, node) → the result of the node's latest task ("" when it has none)."""
        ...

    def list_by_division_issue(self, division_issue_id: int) -> list[Task]: ...
    def delete_division_work(self, division_issue_ids: list[int]) -> None: ...
    def list_reports(self, office_id: int, limit: int) -> list[Task]:
        """Newest first: the office's `REPORT_KINDS` tasks in `REPORTED_STATUSES`."""
        ...

    def append_log(self, task_id: int, kind: LogKind, summary: str) -> LogEntry:
        """Add one diary line without touching the task itself (safe while another holder runs it)."""
        ...

    def delete_by_employee(self, employee_id: int) -> None:
        """Their own work (issue and workflow work stays with the issue or run)."""
        ...

    def delete_run_work(self, office_id: int) -> None: ...

    def delete_issue_work(self, office_id: int) -> None: ...


class IssueRepository(Protocol):
    def add(self, issue: Issue) -> Issue: ...
    def get(self, issue_id: int) -> Optional[Issue]: ...
    def save(self, issue: Issue, expect: Optional[IssueStatus] = None) -> bool:
        """Store it. With `expect`, only if the stored status is still that one (False: someone moved it, e.g.
        the owner closed it while a turn was being written up)."""
        ...

    def list_by_office(self, office_id: int, status: Optional[IssueStatus] = None) -> list[Issue]: ...
    def list_by_status(self, status: IssueStatus) -> list[Issue]: ...
    def github_numbers(self, office_id: int, repo: str) -> dict[int, int]:
        """🐙 GitHub issue number → board issue id, for what the office already imported from `repo`."""
        ...

    def list_by_parent(self, parent_id: int) -> list[Issue]:
        """🏢 the team issues made from this division issue's parts."""
        ...

    def detach_parts(self, parent_ids: list[int]) -> None:
        """🏢 their division issues were deleted: the team issues become ordinary ones (no parent, no handoff)."""
        ...

    def add_note(self, note: MeetingNote) -> MeetingNote: ...
    def notes(self, issue_id: int, meeting: Optional[int] = None) -> list[MeetingNote]: ...
    def delete_by_office(self, office_id: int) -> None: ...


class DivisionIssueRepository(Protocol):
    def add(self, issue: DivisionIssue) -> DivisionIssue: ...
    def get(self, issue_id: int) -> Optional[DivisionIssue]: ...
    def save(self, issue: DivisionIssue, expect: Optional[DivisionStatus] = None) -> bool:
        """Store it. With `expect`, only if the stored status is still that one."""
        ...

    def list_by_division(self, division_id: int) -> list[DivisionIssue]: ...
    def list_by_status(self, status: DivisionStatus) -> list[DivisionIssue]: ...
    def add_note(self, note: DivisionNote) -> DivisionNote: ...
    def notes(self, issue_id: int, meeting: Optional[int] = None) -> list[DivisionNote]: ...
    def delete_by_division(self, division_id: int) -> list[int]:
        """Deletes them and their notes; returns their ids."""
        ...


class WorkflowRepository(Protocol):
    def add(self, workflow: Workflow) -> Workflow: ...
    def get(self, workflow_id: int) -> Optional[Workflow]: ...
    def save(self, workflow: Workflow, expect: Optional[int] = None) -> bool:
        """Store it. With `expect`, only if the stored version is still that one (False: changed in between)."""
        ...

    def list_by_office(self, office_id: int) -> list[Workflow]: ...
    def delete(self, workflow_id: int) -> None: ...
    def delete_by_office(self, office_id: int) -> None: ...


class RunRepository(Protocol):
    def add(self, run: WorkflowRun) -> WorkflowRun: ...
    def get(self, run_id: int) -> Optional[WorkflowRun]: ...
    def save(self, run: WorkflowRun, expect: Optional[int] = None) -> bool:
        """Store it. With `expect`, only if the stored version is still that one: False if someone moved it in
        between (the owner cancelled it while a node was being wrapped up)."""
        ...

    def list_by_office(self, office_id: int, limit: int) -> list[WorkflowRun]: ...
    def list_by_workflow(self, workflow_id: int, limit: int, whole: bool = False) -> list[WorkflowRun]:
        """Newest first. `whole`: without 🙋 다른 후보로 또 하기 runs, which skipped the first steps."""
        ...

    def list_done(self, office_id: int, before: Optional[int], limit: int) -> list[WorkflowRun]:
        """Newest first: the office's finished runs, only those older than `before`."""
        ...

    def list_by_status(self, *status: RunStatus) -> list[WorkflowRun]: ...
    def list_again(self, run_id: int) -> list[WorkflowRun]:
        """🙋 다른 후보로 또 하기: the runs that went on from this one's research."""
        ...

    def forget_workflow(self, workflow_id: int) -> None:
        """The workflow was deleted: its runs stay, without the link."""
        ...

    def delete_by_office(self, office_id: int) -> None: ...
    def list_unfinished(self, workflow_id: int) -> list[WorkflowRun]:
        """The runs `unfinished` means (a row that can't be read is left out)."""
        ...

    def count_unfinished(self, workflow_id: int) -> int:
        """… and how many there are, unreadable ones too."""
        ...

    def unfinished(self, workflow_id: int) -> bool:
        """A run of this workflow is running, waiting for the owner, or failed and not dealt with yet."""
        ...


class ScheduleRepository(Protocol):
    def add(self, schedule: Schedule) -> Schedule: ...
    def get(self, schedule_id: int) -> Optional[Schedule]: ...
    def save(self, schedule: Schedule, expect: Optional[int] = None) -> bool:
        """Store it. With `expect`, only if the stored version is still that one (False: someone changed it, or
        another tick already moved it on)."""
        ...

    def list_by_office(self, office_id: int) -> list[Schedule]: ...
    def list_by_workflow(self, workflow_id: int) -> list[Schedule]: ...
    def list_due(self, now: datetime) -> list[Schedule]:
        """Turned on, with `next_at <= now`."""
        ...

    def delete(self, schedule_id: int) -> None: ...
    def delete_by_workflow(self, workflow_id: int) -> None: ...
    def delete_by_office(self, office_id: int) -> None: ...


class ApprovalRepository(Protocol):
    def add(self, approval: ApprovalRequest) -> ApprovalRequest: ...
    def get(self, approval_id: int) -> Optional[ApprovalRequest]: ...
    def close(self, approval: ApprovalRequest) -> bool:
        """Store a decided/expired/cancelled request, only if it is still pending in storage. False if not."""
        ...

    def list_pending(self, office_id: Optional[int] = None) -> list[ApprovalRequest]: ...
    def list_pending_for_task(self, task_id: int) -> list[ApprovalRequest]: ...
    def count_for_task(self, task_id: int) -> int: ...
    def refused_since(self, task_id: int, fingerprint: str, since: datetime) -> bool:
        """Was the same request (by fingerprint) denied or left to expire in this task since then?"""
        ...

    def list_for_runs(self, run_ids: list[int]) -> list[ApprovalRequest]:
        """🧪 every request asked by these workflow runs' steps, oldest first."""
        ...

    def delete_by_employee(self, employee_id: int) -> None: ...


class ApprovalWaiter(Protocol):
    """Lets the caller asking for approval sleep until the owner decides (in memory, one process)."""

    def open(self, approval_id: int) -> None:
        """Start waiting on a request. Several callers may wait on the same one: each opens and discards once."""
        ...

    async def wait(self, approval_id: int, timeout_s: float) -> bool:
        """True when woken by a decision, False on timeout."""
        ...

    def wake(self, approval_id: int) -> None: ...
    def discard(self, approval_id: int) -> int:
        """This caller stopped waiting; returns how many still wait. At 0 nothing stays behind for the request."""
        ...


class ToolAllowlist(Protocol):
    """What work needs from staff: remember an "always allow" rule for an employee."""

    def ensure_room(self, employee_id: int, rule: str) -> None:
        """Raise Conflict/Invalid if this rule could not be added (list full, bad rule)."""
        ...

    async def allow(self, employee_id: int, rule: str) -> None: ...


class RunTokens(Protocol):
    """One secret per running task, so only that claude process can ask approvals in that task's name."""

    def issue(self, task_id: int) -> str: ...
    def task_of(self, token: str) -> Optional[int]: ...
    def revoke(self, token: str) -> None: ...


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
    allowed_tools: tuple[str, ...] = ()  # "항상 허용" rules (--allowedTools)
    approval_token: Optional[str] = None  # set: unknown permissions are asked to the owner with this one-time token
    skills: tuple[SkillMount, ...] = ()  # given to claude as one plugin (--plugin-dir), built per run
    disallowed_tools: tuple[str, ...] = ()  # never available, whatever the permission mode
    persist_session: bool = True  # False: --no-session-persistence (nothing of this run is kept)
    talk_only: bool = False  # a meeting turn: no tools, no MCP servers, no session saved
    json_schema: Optional[str] = None  # ask for a structured answer (the outcome's result is then that JSON)
    note_searches: bool = False  # 🌐 a recipe step: also report the addresses its helpers' searches found


@dataclass(frozen=True)
class AgentOutput:
    kind: LogKind
    summary: str
    pages: tuple[str, ...] = ()  # 🌐 addresses a WebSearch call found (then nothing for the diary: `summary` is "")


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
    usage: Optional[UsageNumbers] = None  # 💰 what the process used (also when cancelled: then "at least")
    limits: Optional[SubscriptionLimits] = None  # 💰 the subscription's windows, if claude reported them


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


@dataclass(frozen=True)
class TrackerStatus:
    """Can the office read GitHub issues now? `reason` (Korean) says why not."""

    ok: bool
    reason: str = ""


class IssueTracker(Protocol):
    """🐙 GitHub issues through the owner's own `gh` login. Reads, and two writes the owner presses each time
    (comment, close). Errors are Unavailable (Korean)."""

    async def repo_of(self, workdir: str) -> Optional[str]:
        """`owner/name` of the folder's github.com `origin`, None if it has none."""
        ...

    async def status(self) -> TrackerStatus: ...
    async def list_open(self, repo: str, search: str, limit: int) -> list[TrackerIssue]: ...
    async def get(self, repo: str, number: int) -> Optional[TrackerIssue]:
        """None when the repository has no such issue (or it is a pull request)."""
        ...

    async def comment(self, repo: str, number: int, body: str) -> Optional[str]:
        """🐙 writes: post `body` as a comment (only when the owner pressed 올리기); the comment's URL if known."""
        ...

    async def close(self, repo: str, number: int) -> None:
        """🐙 writes: close the issue as completed (only when the owner asked)."""
        ...


class PublicationRepository(Protocol):
    """📤 the record of every try at publishing a run (rows are only added)."""

    def add(self, publication: Publication) -> Publication: ...
    def list_by_run(self, run_id: int) -> list[Publication]: ...
    def list_by_workflow(self, workflow_id: int, limit: int) -> list[Publication]:
        """Newest first."""
        ...

    def delete_by_office(self, office_id: int) -> None: ...


class ResultEditRepository(Protocol):
    """✏️ the owner's version of a finished run's 결과물, at most one per run."""

    def get(self, run_id: int) -> Optional[ResultEdit]: ...
    def of_runs(self, run_ids: list[int]) -> dict[int, ResultEdit]: ...
    def save(self, edit: ResultEdit) -> None: ...
    def delete(self, run_id: int) -> None: ...
    def delete_by_office(self, office_id: int) -> None: ...


class PullRequests(Protocol):
    """📤 GitHub pull requests through the owner's own `git` and `gh`. Errors are Unavailable (Korean);
    PublishUnsure when a write took too long and may have happened."""

    async def has_branch(self, workdir: str, branch: str) -> bool: ...
    async def default_branch(self, repo: str) -> str: ...
    async def open_pull_request(self, workdir: str, repo: str, branch: str, title: str, body: str) -> str:
        """Push the branch (never forced) and open a pull request into the default branch: its URL."""
        ...


class UsageLog(Protocol):
    """💰 one record per claude process."""

    def add(self, record: UsageRecord) -> UsageRecord: ...
    def between(self, start: datetime, end: datetime, office_id: Optional[int] = None) -> list[UsageRecord]: ...
    def for_runs(self, run_ids: list[int]) -> list[UsageRecord]: ...
    def delete_by_office(self, office_id: int) -> None: ...


class UsageAlertStore(Protocol):
    """💰 the app-wide daily alert (an estimate in USD), None when off."""

    def get(self) -> Optional[float]: ...
    def set(self, daily_usd: Optional[float]) -> None: ...


class Ask(Protocol):
    """AskOnce: (system, prompt, json schema) → the answer's JSON text; talk-only, no tools, an empty temporary
    folder. `tag`: what its 💰 usage counts under."""

    async def __call__(self, system: str, prompt: str, schema: str, tag: Optional[UsageTag] = None) -> str: ...
