"""Work's view of the skill library: the reviewed skill folders an employee brings to a run."""

from __future__ import annotations

from ...skill.application.use_cases import PrepareSkills
from ..domain.ports import SkillFileCopy, SkillKit, SkillMount


class SkillShelfAdapter:
    def __init__(self, prepare: PrepareSkills) -> None:
        self.prepare_skills = prepare

    def prepare(self, skill_ids: tuple[int, ...]) -> SkillKit:
        ready = self.prepare_skills(list(skill_ids))
        mounts = tuple(
            SkillMount(m.slug, tuple(SkillFileCopy(f.path, f.data, f.executable) for f in m.files))
            for m in ready.mounts
        )
        return SkillKit(mounts, tuple(ready.notes))
