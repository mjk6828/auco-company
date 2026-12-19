from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from ...shared.domain import NotFound, iso
from ...shared.events import EventBus
from ..domain.access import ACCESS, Access, access
from ..domain.employee import AvatarLook, Employee, PermissionMode, Status
from ..domain.events import EmployeeChanged, EmployeeRemoved
from ..domain.ports import EmployeeRepository, OfficeDirectory, SkillLibrary


@dataclass(frozen=True)
class EmployeeView:
    """Public read model of an employee (also what other contexts and live clients get)."""

    id: int
    office_id: int
    name: str
    role: str
    persona: str
    model: str
    permission_mode: str
    skin: str
    hair: str
    hair_style: int
    shirt: str
    desk: int
    routine: str
    role_emoji: str
    allowed_tools: list[str]
    skills: list[int]
    is_lead: bool
    status: str
    session_id: Optional[str]
    created_at: Optional[str]


def to_view(e: Employee) -> EmployeeView:
    return EmployeeView(
        id=e.id or 0,
        office_id=e.office_id,
        name=e.name,
        role=e.role,
        persona=e.persona,
        model=e.model,
        permission_mode=e.permission_mode.value,
        skin=e.look.skin,
        hair=e.look.hair,
        hair_style=e.look.hair_style,
        shirt=e.look.shirt,
        desk=e.desk,
        routine=e.routine,
        role_emoji=e.role_emoji,
        allowed_tools=list(e.allowed_tools),
        skills=list(e.skills),
        is_lead=e.is_lead,
        status=e.status.value,
        session_id=e.session_id,
        created_at=iso(e.created_at),
    )


@dataclass(frozen=True)
class Profile:
    name: str
    role: str
    persona: str = ""
    model: str = "sonnet"
    permission_mode: str = "acceptEdits"
    skin: str = "#FFD9B8"
    hair: str = "#5B3A29"
    hair_style: int = 0
    shirt: str = "#7CC6FE"
    routine: str = ""
    skills: tuple[int, ...] = ()
    role_emoji: str = ""
    access: str = ""  # 📋 권한 묶음: when given, it sets the permission mode and the allow list


@dataclass(frozen=True)
class ProfilePatch:
    name: Optional[str] = None
    role: Optional[str] = None
    persona: Optional[str] = None
    model: Optional[str] = None
    permission_mode: Optional[str] = None
    skin: Optional[str] = None
    hair: Optional[str] = None
    hair_style: Optional[int] = None
    shirt: Optional[str] = None
    desk: Optional[int] = None
    routine: Optional[str] = None
    allowed_tools: Optional[list[str]] = None
    skills: Optional[list[int]] = None
    role_emoji: Optional[str] = None


def _load(repo: EmployeeRepository, employee_id: int) -> Employee:
    e = repo.get(employee_id)
    if e is None:
        raise NotFound("직원을 찾을 수 없어요.")
    return e


class HireEmployee:
    def __init__(self, repo: EmployeeRepository, offices: OfficeDirectory, skills: SkillLibrary, bus: EventBus) -> None:
        self.repo, self.offices, self.skills, self.bus = repo, offices, skills, bus

    async def __call__(self, office_id: int, p: Profile) -> EmployeeView:
        if not self.offices.exists(office_id):
            raise NotFound("사무실을 찾을 수 없어요.")
        taken = {e.desk for e in self.repo.list_by_office(office_id)}
        kit = access(p.access) if p.access else None
        emp = Employee.hire(
            office_id,
            taken,
            name=p.name,
            role=p.role,
            persona=p.persona,
            model=p.model,
            permission_mode=kit.permission_mode if kit else PermissionMode.parse(p.permission_mode),
            look=AvatarLook(p.skin, p.hair, p.hair_style, p.shirt),
            routine=p.routine,
            emoji=p.role_emoji,
        )
        if kit:
            for rule in kit.allowed_tools:
                emp.allow_tool(rule)
        if p.skills:
            emp.set_skills(list(p.skills), self.skills.usable(list(p.skills)))
        self.repo.add(emp)
        await self.bus.publish(EmployeeChanged(employee=emp))
        return to_view(emp)


class UpdateEmployee:
    def __init__(self, repo: EmployeeRepository, skills: SkillLibrary, bus: EventBus) -> None:
        self.repo, self.skills, self.bus = repo, skills, bus

    async def __call__(self, employee_id: int, p: ProfilePatch) -> EmployeeView:
        emp = _load(self.repo, employee_id)
        look = None
        if any(v is not None for v in (p.skin, p.hair, p.hair_style, p.shirt)):
            cur = emp.look
            look = AvatarLook(
                p.skin if p.skin is not None else cur.skin,
                p.hair if p.hair is not None else cur.hair,
                p.hair_style if p.hair_style is not None else cur.hair_style,
                p.shirt if p.shirt is not None else cur.shirt,
            )
        emp.update_profile(
            name=p.name,
            role=p.role,
            emoji=p.role_emoji,
            persona=p.persona,
            model=p.model,
            permission_mode=PermissionMode.parse(p.permission_mode) if p.permission_mode is not None else None,
            look=look,
            routine=p.routine,
            allowed_tools=p.allowed_tools,
        )
        if p.skills is not None:
            emp.set_skills(p.skills, self.skills.usable(p.skills))
        if p.desk is not None and p.desk != emp.desk:
            others = {e.desk for e in self.repo.list_by_office(emp.office_id) if e.id != emp.id}
            emp.move_to_desk(p.desk, others)
        self.repo.save(emp)
        await self.bus.publish(EmployeeChanged(employee=emp))
        return to_view(emp)


class AllowTool:
    """ "이 명령은 항상 허용": the work context calls this when the owner approves with remember."""

    def __init__(self, repo: EmployeeRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    def check(self, employee_id: int, rule: str) -> None:
        """Would `rule` be accepted? Raises the same errors as the call, changes nothing."""
        emp = _load(self.repo, employee_id)
        emp.allow_tool(rule)

    async def __call__(self, employee_id: int, rule: str) -> None:
        emp = _load(self.repo, employee_id)
        emp.allow_tool(rule)
        self.repo.save(emp)
        await self.bus.publish(EmployeeChanged(employee=emp))


class AppointLead:
    """👑 팀장 표시를 켜고 끈다. 켜면 같은 사무실의 기존 팀장은 내려온다(사무실당 한 명)."""

    def __init__(self, repo: EmployeeRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def __call__(self, employee_id: int, lead: bool = True) -> EmployeeView:
        emp = _load(self.repo, employee_id)
        changed: list[Employee] = []
        if lead:
            for other in self.repo.list_by_office(emp.office_id):
                if other.is_lead and other.id != emp.id:
                    other.step_down()
                    changed.append(other)
            emp.appoint_lead()
        else:
            emp.step_down()
        changed.append(emp)
        for e in changed:
            self.repo.save(e)
        for e in changed:
            await self.bus.publish(EmployeeChanged(employee=e))
        return to_view(emp)


class FireEmployee:
    """The work context reacts to EmployeeRemoved and clears that employee's tasks."""

    def __init__(self, repo: EmployeeRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def __call__(self, employee_id: int) -> None:
        emp = _load(self.repo, employee_id)
        emp.ensure_can_leave()
        self.repo.delete(employee_id)
        await self.bus.publish(EmployeeRemoved(employee_id=employee_id, office_id=emp.office_id))


class ListEmployees:
    def __init__(self, repo: EmployeeRepository) -> None:
        self.repo = repo

    def __call__(self, office_id: int) -> list[EmployeeView]:
        return [to_view(e) for e in self.repo.list_by_office(office_id)]


class GetEmployee:
    def __init__(self, repo: EmployeeRepository) -> None:
        self.repo = repo

    def find(self, employee_id: int) -> Optional[EmployeeView]:
        e = self.repo.get(employee_id)
        return to_view(e) if e else None


# ---------- reactions to other contexts (wired in main.py) ----------


class TrackWork:
    """Keeps an employee's status and claude session in step with their tasks."""

    def __init__(self, repo: EmployeeRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def _change(self, employee_id: int, apply) -> None:  # type: ignore[no-untyped-def]
        emp = self.repo.get(employee_id)
        if emp is None:
            return
        apply(emp)
        self.repo.save(emp)
        await self.bus.publish(EmployeeChanged(employee=emp))

    async def started(self, employee_id: int) -> None:
        await self._change(employee_id, lambda e: e.start_working())

    async def finished(self, employee_id: int, succeeded: bool) -> None:
        await self._change(employee_id, lambda e: e.finish_working(succeeded))

    async def session_seen(self, employee_id: int, session_id: Optional[str]) -> None:
        await self._change(employee_id, lambda e: e.remember_session(session_id))


class DetachSkill:
    """A skill left the library: no employee keeps it."""

    def __init__(self, repo: EmployeeRepository, bus: EventBus) -> None:
        self.repo, self.bus = repo, bus

    async def __call__(self, skill_id: int) -> None:
        changed = []
        for emp in self.repo.list_all():  # no await until every row is written: nothing read here goes stale
            if emp.detach_skill(skill_id):
                self.repo.save(emp)
                changed.append(emp)
        for emp in changed:
            await self.bus.publish(EmployeeChanged(employee=emp))


class DismissOfficeStaff:
    """When an office closes, everyone in it leaves."""

    def __init__(self, fire: FireEmployee, repo: EmployeeRepository) -> None:
        self.fire, self.repo = fire, repo

    async def __call__(self, office_id: int) -> None:
        for e in self.repo.list_by_office(office_id):
            await self.fire(e.id)  # type: ignore[arg-type]


class ResetStaffAfterRestart:
    """Nothing runs after a restart: everyone is idle again."""

    def __init__(self, repo: EmployeeRepository) -> None:
        self.repo = repo

    def __call__(self) -> None:
        for e in self.repo.list_all():
            if e.status is not Status.IDLE:
                e.reset_after_restart()
                self.repo.save(e)


class ListAccess:
    """📋 권한 묶음 the hire form (and a kit's preview) offers."""

    def __call__(self) -> list[Access]:
        return list(ACCESS.values())
