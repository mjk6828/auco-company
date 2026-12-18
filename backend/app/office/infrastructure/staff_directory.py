from typing import Any

from ...staff.application.use_cases import ListEmployees


class StaffDirectoryAdapter:
    """Office's view of the staff context, through staff's public use case."""

    def __init__(self, list_employees: ListEmployees) -> None:
        self.list_employees = list_employees

    def members(self, office_id: int) -> list[Any]:
        return list(self.list_employees(office_id))

    def working_count(self, office_id: int) -> int:
        return sum(e.status == "working" for e in self.list_employees(office_id))
