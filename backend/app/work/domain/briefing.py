"""Domain service: what an employee is told about themselves before every task."""

from .ports import Member, Workplace

SKILL_PLUGIN = "auco-skills"  # the plugin name every run's skills live under


def system_prompt(member: Member, workplace: Workplace, skills: tuple[str, ...] = ()) -> str:
    parts = [
        f"You are {member.name}, working as '{member.role}' in the '{workplace.name}' team "
        "of a company called auco-company.",
        "You receive work orders from the company owner. Do the work for real in the current working directory, "
        "then finish with a short report of what you did (in the same language as the order).",
    ]
    if member.persona.strip():
        parts.append(member.persona.strip())
    if workplace.brief.strip():  # the owner wrote it in the office settings: an order, like the persona
        parts.append(
            f"The owner's standing rules for this team's work (always follow them):\n{workplace.brief.strip()}"
        )
    if skills:  # slugs are ours (made from the library), never text from the skill itself
        names = ", ".join(f"{SKILL_PLUGIN}:{s}" for s in skills)
        parts.append(f"Your skills: {names}. When a task fits one of them, use that skill first.")
    return "\n".join(parts)
