"""The kit context reaches the office, staff and work contexts only through their public use cases."""

from __future__ import annotations

from ...office.application.use_cases import CloseOffice, ListOffices, OpenOffice
from ...staff.application.use_cases import HireEmployee, ListAccess, Profile
from ...work.application.workflows import CreateWorkflow, EdgeIn, LookIn, NodeIn
from ..domain.kit import KitRecipe, KitRole


class OfficesAdapter:
    def __init__(self, open_office: OpenOffice, list_offices: ListOffices, close_office: CloseOffice) -> None:
        self.open_office, self.list_offices, self.close_office = open_office, list_offices, close_office

    def folders_in_use(self) -> set[str]:
        return {s.office.workdir.path for s in self.list_offices()}

    def open(self, name: str, workdir: str, theme: str, icon: str, brief: str) -> int:
        return self.open_office(name, workdir, theme, icon, brief).id or 0

    async def close(self, office_id: int) -> None:
        await self.close_office(office_id)


class StaffAdapter:
    def __init__(self, hire: HireEmployee, list_access: ListAccess) -> None:
        self._hire, self._list_access = hire, list_access

    def access_labels(self) -> dict[str, str]:
        return {a.key: a.label for a in self._list_access()}

    async def hire(self, office_id: int, role: KitRole) -> int:
        skin, hair, hair_style, shirt = role.look
        view = await self._hire(
            office_id,
            Profile(
                name=role.name,
                role=role.role,
                persona=role.persona,
                model=role.model,
                skin=skin,
                hair=hair,
                hair_style=hair_style,
                shirt=shirt,
                role_emoji=role.emoji,
                access=role.access,
            ),
        )
        return view.id


class RecipesAdapter:
    def __init__(self, create: CreateWorkflow) -> None:
        self._create = create

    async def create(self, office_id: int, recipe: KitRecipe, employees: dict[str, int]) -> int:
        nodes = [NodeIn(n.id, employees[n.role], n.prompt, n.confirm, n.x, n.y) for n in recipe.nodes]
        edges = [EdgeIn(s, t) for s, t in recipe.edges]
        look = LookIn(
            recipe.about,
            dict(recipe.fields),
            recipe.deliverable,
            recipe.publish_stage,
            recipe.publish_to,
            recipe.result_format,
        )
        return (await self._create(office_id, recipe.title, nodes, edges, look)).id
