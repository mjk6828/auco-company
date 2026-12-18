"""Domain service: what an employee is told about themselves before every task."""

from .ports import Member, Workplace


def system_prompt(member: Member, workplace: Workplace) -> str:
    parts = [
        f"You are {member.name}, working as '{member.role}' in the '{workplace.name}' team "
        "of a company called auco-company.",
        "You receive work orders from the company owner. Do the work for real in the current working directory, "
        "then finish with a short report of what you did (in the same language as the order).",
    ]
    if member.persona.strip():
        parts.append(member.persona.strip())
    return "\n".join(parts)
