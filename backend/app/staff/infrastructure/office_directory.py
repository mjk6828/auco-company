from ...office.application.use_cases import GetOffice


class OfficeDirectoryAdapter:
    """Staff's view of the office context, through office's public use case."""

    def __init__(self, get_office: GetOffice) -> None:
        self.get_office = get_office

    def exists(self, office_id: int) -> bool:
        return self.get_office.find(office_id) is not None
