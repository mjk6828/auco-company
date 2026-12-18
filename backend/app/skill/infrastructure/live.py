from dataclasses import asdict

from ...shared.events import EventBus
from ...shared.infrastructure.live import Hub
from ..application.use_cases import to_view
from ..domain.events import SkillChanged, SkillRemoved


def publish_skills_to_live(bus: EventBus, hub: Hub) -> None:
    async def changed(ev: SkillChanged) -> None:
        await hub.publish({"type": "skill", "skill": asdict(to_view(ev.skill))})

    async def removed(ev: SkillRemoved) -> None:
        await hub.publish({"type": "skill_removed", "skill_id": ev.skill_id})

    bus.subscribe(SkillChanged, changed)
    bus.subscribe(SkillRemoved, removed)
