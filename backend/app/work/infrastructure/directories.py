"""Work's views of the staff and office contexts, through their public use cases."""

from __future__ import annotations

from typing import Optional

from ...office.application.use_cases import GetDivision, GetOffice
from ...staff.application.use_cases import AllowTool, EmployeeView, GetEmployee, ListEmployees
from ..domain.ports import DivisionInfo, Member, Team, Workplace


def _member(e: EmployeeView) -> Member:
    return Member(
        id=e.id,
        office_id=e.office_id,
        name=e.name,
        role=e.role,
        persona=e.persona,
        model=e.model,
        permission_mode=e.permission_mode,
        allowed_tools=tuple(e.allowed_tools),
        skills=tuple(e.skills),
        is_lead=e.is_lead,
        session_id=e.session_id,
        routine=e.routine,
    )


class MemberDirectoryAdapter:
    def __init__(self, get_employee: GetEmployee, list_employees: ListEmployees) -> None:
        self.get_employee, self.list_employees = get_employee, list_employees

    def find(self, employee_id: int) -> Optional[Member]:
        e = self.get_employee.find(employee_id)
        return _member(e) if e else None

    def members_of(self, office_id: int) -> list[Member]:
        return [_member(e) for e in self.list_employees(office_id)]


class WorkplaceDirectoryAdapter:
    def __init__(self, get_office: GetOffice) -> None:
        self.get_office = get_office

    def find(self, office_id: int) -> Optional[Workplace]:
        o = self.get_office.find(office_id)
        if o is None:
            return None
        return Workplace(
            id=office_id, name=o.name, workdir=o.workdir.path, workdir_exists=o.workdir.exists(), brief=o.brief
        )


class ToolAllowlistAdapter:
    """ "항상 허용" goes to the staff context through its public use case."""

    def __init__(self, allow_tool: AllowTool) -> None:
        self.allow_tool = allow_tool

    def ensure_room(self, employee_id: int, rule: str) -> None:
        self.allow_tool.check(employee_id, rule)

    async def allow(self, employee_id: int, rule: str) -> None:
        await self.allow_tool(employee_id, rule)


class DivisionDirectoryAdapter:
    """🏢 a division and its teams (name and the owner's blurb), through the office context's use cases."""

    def __init__(self, get_division: GetDivision, get_office: GetOffice) -> None:
        self.get_division, self.get_office = get_division, get_office

    def find(self, division_id: int) -> Optional[DivisionInfo]:
        view = self.get_division.find(division_id)
        if view is None or view.division.id is None:
            return None
        teams = []
        for office_id in view.office_ids:
            o = self.get_office.find(office_id)
            if o is not None:
                teams.append(Team(office_id, o.name, o.blurb))
        d = view.division
        return DivisionInfo(d.id, d.name, d.emoji, d.head_office_id, tuple(teams))
