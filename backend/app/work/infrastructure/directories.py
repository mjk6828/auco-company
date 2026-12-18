"""Work's views of the staff and office contexts, through their public use cases."""

from __future__ import annotations

from typing import Optional

from ...office.application.use_cases import GetOffice
from ...staff.application.use_cases import EmployeeView, GetEmployee, ListEmployees
from ..domain.ports import Member, Workplace


def _member(e: EmployeeView) -> Member:
    return Member(
        id=e.id,
        office_id=e.office_id,
        name=e.name,
        role=e.role,
        persona=e.persona,
        model=e.model,
        permission_mode=e.permission_mode,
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
        return Workplace(id=office_id, name=o.name, workdir=o.workdir.path, workdir_exists=o.workdir.exists())
