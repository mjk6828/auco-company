from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application.use_cases import log_view, task_view
from ..domain.events import TaskChanged, TaskLogged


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

    bus.subscribe(TaskChanged, changed)
    bus.subscribe(TaskLogged, logged)
