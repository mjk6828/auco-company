from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application.use_cases import to_view
from ..domain.events import EmployeeChanged, EmployeeRemoved


def publish_staff_to_live(bus: EventBus, hub: Hub) -> None:
    async def changed(ev: EmployeeChanged) -> None:
        await hub.publish({"type": "employee", "employee": asdict(to_view(ev.employee))})

    async def removed(ev: EmployeeRemoved) -> None:
        await hub.publish({"type": "employee_removed", "employee_id": ev.employee_id, "office_id": ev.office_id})

    bus.subscribe(EmployeeChanged, changed)
    bus.subscribe(EmployeeRemoved, removed)
