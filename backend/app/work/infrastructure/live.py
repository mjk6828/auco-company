from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application.issues import issue_view, note_view
from ..application.relays import relay_view
from ..application.use_cases import approval_view, log_view, task_view
from ..domain.events import ApprovalChanged, IssueChanged, MeetingNoted, RelayChanged, TaskChanged, TaskLogged


def publish_work_to_live(bus: EventBus, hub: Hub) -> None:
    async def changed(ev: TaskChanged) -> None:
        await hub.publish({"type": "task", "task": asdict(task_view(ev.task))})

    async def logged(ev: TaskLogged) -> None:
        await hub.publish(
            {
                "type": "task_event",
                "office_id": ev.office_id,
                "employee_id": ev.employee_id,
                "event": asdict(log_view(ev.entry)),
            }
        )

    async def approval(ev: ApprovalChanged) -> None:
        await hub.publish({"type": "approval", "approval": asdict(approval_view(ev.approval))})

    async def issue(ev: IssueChanged) -> None:
        await hub.publish({"type": "issue", "issue": asdict(issue_view(ev.issue))})

    async def noted(ev: MeetingNoted) -> None:
        await hub.publish({"type": "meeting_note", "office_id": ev.office_id, "note": asdict(note_view(ev.note))})

    async def relay(ev: RelayChanged) -> None:
        await hub.publish({"type": "relay", "relay": asdict(relay_view(ev.relay))})

    bus.subscribe(RelayChanged, relay)
    bus.subscribe(IssueChanged, issue)
    bus.subscribe(MeetingNoted, noted)
    bus.subscribe(TaskChanged, changed)
    bus.subscribe(ApprovalChanged, approval)
    bus.subscribe(TaskLogged, logged)
