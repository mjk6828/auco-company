from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application import divisions as division_cases
from ..application.issues import issue_view, note_view
from ..application.publish import publication_view
from ..application.schedules import schedule_view
from ..application.use_cases import ListApprovals, log_view, task_view
from ..application.workflows import run_view, workflow_view
from ..domain.events import (
    ApprovalChanged,
    DivisionIssueChanged,
    DivisionNoted,
    IssueChanged,
    MeetingNoted,
    PublicationAdded,
    ResultEdited,
    RunChanged,
    ScheduleRemoved,
    ScheduleSaved,
    TaskChanged,
    TaskLogged,
    WorkflowRemoved,
    WorkflowSaved,
)


def publish_work_to_live(bus: EventBus, hub: Hub, approvals: ListApprovals) -> None:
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
        await hub.publish({"type": "approval", "approval": asdict(approvals.view(ev.approval))})

    async def issue(ev: IssueChanged) -> None:
        await hub.publish({"type": "issue", "issue": asdict(issue_view(ev.issue))})

    async def noted(ev: MeetingNoted) -> None:
        await hub.publish({"type": "meeting_note", "office_id": ev.office_id, "note": asdict(note_view(ev.note))})

    async def workflow(ev: WorkflowSaved) -> None:
        await hub.publish({"type": "workflow", "workflow": asdict(workflow_view(ev.workflow))})

    async def workflow_removed(ev: WorkflowRemoved) -> None:
        await hub.publish({"type": "workflow_removed", "office_id": ev.office_id, "workflow_id": ev.workflow_id})

    async def run(ev: RunChanged | ResultEdited) -> None:
        await hub.publish({"type": "run", "run": asdict(run_view(ev.run))})

    bus.subscribe(WorkflowSaved, workflow)
    bus.subscribe(WorkflowRemoved, workflow_removed)
    bus.subscribe(RunChanged, run)
    bus.subscribe(ResultEdited, run)  # ✏️ other windows read it again

    async def publication(ev: PublicationAdded) -> None:
        await hub.publish({"type": "publication", "publication": asdict(publication_view(ev.publication))})

    bus.subscribe(PublicationAdded, publication)

    async def schedule(ev: ScheduleSaved) -> None:
        await hub.publish({"type": "schedule", "schedule": asdict(schedule_view(ev.schedule))})

    async def schedule_removed(ev: ScheduleRemoved) -> None:
        await hub.publish(
            {
                "type": "schedule_removed",
                "office_id": ev.office_id,
                "workflow_id": ev.workflow_id,
                "schedule_id": ev.schedule_id,
            }
        )

    async def division_issue(ev: DivisionIssueChanged) -> None:
        # the screen reads the issue again (its parts come from the teams' boards)
        await hub.publish({"type": "division_issue", "division_id": ev.division_id, "issue_id": ev.issue_id})

    async def division_note(ev: DivisionNoted) -> None:
        await hub.publish(
            {
                "type": "division_note",
                "division_id": ev.division_id,
                "note": asdict(division_cases.note_view(ev.note)),
            }
        )

    bus.subscribe(DivisionIssueChanged, division_issue)
    bus.subscribe(DivisionNoted, division_note)
    bus.subscribe(ScheduleSaved, schedule)
    bus.subscribe(ScheduleRemoved, schedule_removed)
    bus.subscribe(IssueChanged, issue)
    bus.subscribe(MeetingNoted, noted)
    bus.subscribe(TaskChanged, changed)
    bus.subscribe(ApprovalChanged, approval)
    bus.subscribe(TaskLogged, logged)
