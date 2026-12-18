from ...skill.application.use_cases import UsableSkills


class SkillLibraryAdapter:
    """Staff's view of the skill library, through the skill context's public use case."""

    def __init__(self, usable_skills: UsableSkills) -> None:
        self.usable_skills = usable_skills

    def usable(self, skill_ids: list[int]) -> set[int]:
        return self.usable_skills(skill_ids)
