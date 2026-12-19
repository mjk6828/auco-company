from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application.roles import card_view
from ..application.use_cases import to_view
from ..domain.events import EmployeeChanged, EmployeeRemoved, RoleCardChanged, RoleCardRemoved
from ..domain.ports import SkillLibrary


def publish_staff_to_live(bus: EventBus, hub: Hub, skills: SkillLibrary) -> None:
    async def changed(ev: EmployeeChanged) -> None:
        await hub.publish({"type": "employee", "employee": asdict(to_view(ev.employee))})

    async def removed(ev: EmployeeRemoved) -> None:
        await hub.publish({"type": "employee_removed", "employee_id": ev.employee_id, "office_id": ev.office_id})

    async def role_changed(ev: RoleCardChanged) -> None:
        view = card_view(ev.card, skills.usable(ev.card.skills))
        await hub.publish({"type": "role", "role": asdict(view)})

    async def role_removed(ev: RoleCardRemoved) -> None:
        await hub.publish({"type": "role_removed", "role_id": ev.card_id})

    bus.subscribe(EmployeeChanged, changed)
    bus.subscribe(EmployeeRemoved, removed)
    bus.subscribe(RoleCardChanged, role_changed)
    bus.subscribe(RoleCardRemoved, role_removed)
