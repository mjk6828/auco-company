"""Composition root: builds every context, wires cross-context reactions, mounts the routers.

`create_app(settings)` builds one independent app (own database, live hub, queue and runner), so tests
can make as many as they like. `app` is the one uvicorn serves, configured from the environment."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Optional, cast

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .kit.application import use_cases as kit_cases
from .kit.infrastructure.adapters import OfficesAdapter, RecipesAdapter, StaffAdapter
from .kit.infrastructure.catalog import FileKitCatalog
from .kit.interface.router import build_router as kit_router
from .migrate import upgrade_db
from .office.application import use_cases as office
from .office.domain.events import DivisionRemoved, OfficeClosed
from .office.infrastructure.folders import LocalFolderBrowser
from .office.infrastructure.repository import SqlDivisionRepository, SqlOfficeRepository
from .office.infrastructure.staff_directory import StaffDirectoryAdapter
from .office.interface.router import build_router as office_router
from .settings import Settings
from .shared.domain import utcnow
from .shared.events import EventBus
from .shared.infrastructure.db import Database
from .shared.infrastructure.live import Hub
from .shared.interface.http import register_error_handlers
from .shared.interface.live import build_router as live_router
from .skill.application import use_cases as skill
from .skill.domain.events import SkillRemoved
from .skill.domain.ports import SkillFetcher
from .skill.infrastructure.fetcher import HttpSkillFetcher
from .skill.infrastructure.files import FileSkillStore
from .skill.infrastructure.live import publish_skills_to_live
from .skill.infrastructure.local_catalog import ClaudeHomeSkillCatalog
from .skill.infrastructure.repository import SqlSkillRepository
from .skill.interface.router import SkillUses
from .skill.interface.router import build_router as skill_router
from .staff.application import roles as staff_roles
from .staff.application import use_cases as staff
from .staff.domain.events import EmployeeRemoved
from .staff.infrastructure.live import publish_staff_to_live
from .staff.infrastructure.office_directory import OfficeDirectoryAdapter
from .staff.infrastructure.repository import SqlEmployeeRepository, SqlRoleCardRepository
from .staff.infrastructure.role_writer import ClaudeRoleWriter
from .staff.infrastructure.skill_library import SkillLibraryAdapter
from .staff.interface.router import build_roles_router
from .staff.interface.router import build_router as staff_router
from .work.application import divisions as division_cases
from .work.application import github as github_cases
from .work.application import issues as issue_cases
from .work.application import publish as publish_cases
from .work.application import run_paths
from .work.application import schedules as schedule_cases
from .work.application import usage as usage_cases
from .work.application import use_cases as work
from .work.application import workflows as workflow_cases
from .work.application.ask_once import AskOnce
from .work.application.result_edits import EditResult
from .work.application.step_grants import CheckReadiness
from .work.application.usage import RecordUsage
from .work.application.workflow_draft import DRAFT_TIMEOUT_S as WORKFLOW_DRAFT_TIMEOUT_S
from .work.application.workflow_draft import QUESTIONS_TIMEOUT_S, DraftWorkflow
from .work.domain import path_choice
from .work.domain.events import AgentSessionSeen, IssueChanged, RunChanged, TaskChanged, TaskFinished, TaskStarted
from .work.domain.found_pages import FoundPages
from .work.domain.ports import AgentRunner, IssueTracker, PullRequests
from .work.domain.task import TaskStatus
from .work.domain.usage import UsageKind
from .work.infrastructure.approvals import AsyncioApprovalWaiter, SqlApprovalRepository
from .work.infrastructure.claude_cli import ClaudeCliRunner
from .work.infrastructure.directories import (
    DivisionDirectoryAdapter,
    MemberDirectoryAdapter,
    ToolAllowlistAdapter,
    WorkplaceDirectoryAdapter,
)
from .work.infrastructure.division_issues import SqlDivisionIssueRepository
from .work.infrastructure.folder_guard import RealFolderGuard
from .work.infrastructure.git_guard import FileGitGuard
from .work.infrastructure.github_cli import GitHubCliTracker
from .work.infrastructure.issues import SqlIssueRepository
from .work.infrastructure.live import publish_work_to_live
from .work.infrastructure.publications import SqlPublicationRepository
from .work.infrastructure.queue import AsyncioTaskQueue
from .work.infrastructure.repository import SqlTaskRepository
from .work.infrastructure.result_edits import SqlResultEditRepository
from .work.infrastructure.scheduler import Ticker
from .work.infrastructure.skill_shelf import SkillShelfAdapter
from .work.infrastructure.tokens import InMemoryRunTokens
from .work.infrastructure.usage import FileUsageAlert, SqlUsageLog
from .work.infrastructure.workflows import SqlRunRepository, SqlScheduleRepository, SqlWorkflowRepository
from .work.interface.divisions import DivisionRoutes
from .work.interface.divisions import build_router as divisions_router
from .work.interface.github import build_router as github_router
from .work.interface.issues import build_router as issues_router
from .work.interface.mcp import PATH as MCP_PATH
from .work.interface.mcp import build_mcp
from .work.interface.publish import build_router as publish_router
from .work.interface.result_edits import build_router as result_edits_router
from .work.interface.router import build_router as work_router
from .work.interface.schedules import build_router as schedules_router
from .work.interface.usage import build_router as usage_router
from .work.interface.workflows import build_router as workflows_router


def create_app(
    settings: Optional[Settings] = None,
    runner: Optional[AgentRunner] = None,
    skill_fetcher: Optional[SkillFetcher] = None,
    tracker: Optional[IssueTracker] = None,
) -> FastAPI:
    """`runner` replaces the claude CLI, `skill_fetcher` the internet and `tracker` the gh CLI (tests never use the
    real ones)."""
    settings = settings or Settings.from_env()
    bus, hub, db = EventBus(), Hub(), Database(settings.data_dir)

    # ---------- repositories and adapters ----------
    office_repo, employee_repo, task_repo = SqlOfficeRepository(db), SqlEmployeeRepository(db), SqlTaskRepository(db)
    runner = (
        runner
        if runner is not None
        else ClaudeCliRunner(settings.claude_bin, settings.mcp_url, settings.approval_wait_s)
    )
    usage_log = SqlUsageLog(db)  # 💰 one record per claude process
    record_usage = RecordUsage(usage_log)

    # ---------- skill ----------
    skill_repo, skill_store = SqlSkillRepository(db), FileSkillStore(settings.data_dir / "skills")
    local_skills = ClaudeHomeSkillCatalog(settings.claude_home)
    fetcher = skill_fetcher if skill_fetcher is not None else HttpSkillFetcher()
    add_bundle, fetched = skill.AddBundle(skill_repo, skill_store, bus), skill.FetchedArchives()
    skill_locks = skill.SkillLocks()
    skill_uses = SkillUses(
        list_skills=skill.ListSkills(skill_repo),
        get_skill=skill.GetSkill(skill_repo, skill_store),
        list_local=skill.ListLocalSkills(skill_repo, local_skills),
        import_local=skill.ImportLocalSkills(skill_repo, local_skills, add_bundle),
        fetch=skill.FetchSkills(skill_repo, fetcher, fetched),
        add_fetched=skill.AddFetchedSkills(skill_repo, fetched, add_bundle),
        check_update=skill.CheckSkillUpdate(skill_repo, skill_store, fetcher, local_skills, bus, skill_locks),
        accept_update=skill.AcceptSkillUpdate(skill_repo, skill_store, bus, skill_locks),
        discard_update=skill.DiscardSkillUpdate(skill_repo, skill_store, bus, skill_locks),
        approve=skill.ApproveSkill(skill_repo, bus),
        disable=skill.DisableSkill(skill_repo, bus),
        enable=skill.EnableSkill(skill_repo, bus),
        remove=skill.RemoveSkill(skill_repo, skill_store, bus, skill_locks),
    )
    skill_library = SkillLibraryAdapter(skill.UsableSkills(skill_repo))
    skill_shelf = SkillShelfAdapter(skill.PrepareSkills(skill_repo, skill_store))

    # ---------- staff ----------
    get_office = office.GetOffice(office_repo)
    list_employees = staff.ListEmployees(employee_repo)
    get_employee = staff.GetEmployee(employee_repo)
    hire = staff.HireEmployee(employee_repo, OfficeDirectoryAdapter(get_office), skill_library, bus)
    update_employee = staff.UpdateEmployee(employee_repo, skill_library, bus)
    detach_skill = staff.DetachSkill(employee_repo, bus)
    role_repo = SqlRoleCardRepository(db)
    list_roles = staff_roles.ListRoles(role_repo, skill_library)
    create_role = staff_roles.CreateRole(role_repo, skill_library, bus)
    update_role = staff_roles.UpdateRole(role_repo, skill_library, bus)
    delete_role = staff_roles.DeleteRole(role_repo, bus)
    detach_skill_from_roles = staff_roles.DetachSkillFromRoles(role_repo, bus)
    role_ask = AskOnce(runner, settings.draft_model, record_usage=record_usage)
    draft_role = staff_roles.DraftRole(ClaudeRoleWriter(role_ask), skill_library)
    fire = staff.FireEmployee(employee_repo, bus)
    allow_tool = staff.AllowTool(employee_repo, bus)
    appoint_lead = staff.AppointLead(employee_repo, bus)
    track_work = staff.TrackWork(employee_repo, bus)
    dismiss_office_staff = staff.DismissOfficeStaff(fire, employee_repo)
    reset_staff = staff.ResetStaffAfterRestart(employee_repo)

    # ---------- office ----------
    staff_directory = StaffDirectoryAdapter(list_employees)
    open_office = office.OpenOffice(office_repo)
    list_offices = office.ListOffices(office_repo, staff_directory)
    update_office = office.UpdateOffice(office_repo)
    division_repo = SqlDivisionRepository(db)
    close_office = office.CloseOffice(office_repo, staff_directory, bus, division_repo)
    list_divisions = office.ListDivisions(division_repo, office_repo)
    create_division = office.CreateDivision(division_repo)
    update_division = office.UpdateDivision(division_repo, office_repo)
    delete_division = office.DeleteDivision(division_repo, bus)
    get_division = office.GetDivision(division_repo, office_repo)
    move_office = office.MoveOffice(office_repo, division_repo)
    browse_folders = office.BrowseFolders(LocalFolderBrowser())

    # ---------- work ----------
    members, workplaces = MemberDirectoryAdapter(get_employee, list_employees), WorkplaceDirectoryAdapter(get_office)
    tokens = InMemoryRunTokens()
    workflow_repo, run_repo, schedule_repo = SqlWorkflowRepository(db), SqlRunRepository(db), SqlScheduleRepository(db)
    found_pages = FoundPages()  # 🌐 the addresses each recipe run's searches found (in memory only)
    run_task = work.RunTask(
        task_repo,
        members,
        workplaces,
        runner,
        bus,
        tokens,
        skill_shelf,
        run_repo,
        record_usage=record_usage,
        found=found_pages,
    )
    queue = AsyncioTaskQueue(run_task)
    assign = work.AssignTask(task_repo, members, queue, bus)
    assign_routine = work.AssignRoutine(task_repo, members, queue, bus)
    start_office_routines = work.StartOfficeRoutines(task_repo, members, workplaces, queue, bus)
    cancel = work.CancelTask(task_repo, runner, bus)
    list_tasks, list_reports, list_logs, check_agent = (
        work.ListTasks(task_repo),
        work.ListReports(task_repo),
        work.ListTaskLogs(task_repo),
        work.CheckAgent(runner),
    )
    approval_repo, waiter = SqlApprovalRepository(db), AsyncioApprovalWaiter()
    look_at = work.LookAt(found_pages, approval_repo, run_repo, workplaces, RealFolderGuard(), members)
    request_approval = work.RequestApproval(
        approval_repo,
        task_repo,
        waiter,
        bus,
        timedelta(seconds=settings.approval_wait_s),
        members,
        workplaces,
        run_repo,
        FileGitGuard(),  # 🔑 a bundle's git command only while the folder's git runs nothing of its own
        look_at,
    )
    decide_approval = work.DecideApproval(
        approval_repo, task_repo, ToolAllowlistAdapter(allow_tool), waiter, bus, workflow_repo, run_repo, look_at
    )
    list_approvals = work.ListApprovals(approval_repo, look_at)
    close_task_approvals = work.CloseTaskApprovals(approval_repo, waiter, bus)
    mcp_server, mcp_app = build_mcp(request_approval, tokens)
    issue_repo = SqlIssueRepository(db)
    post_issue = issue_cases.PostIssue(issue_repo, workplaces, bus)
    tracker = tracker if tracker is not None else GitHubCliTracker(settings.gh_bin)
    github_status = github_cases.GetGitHubStatus(workplaces, tracker)
    list_github = github_cases.ListGitHubIssues(issue_repo, workplaces, tracker)
    import_github = github_cases.ImportGitHubIssues(issue_repo, workplaces, tracker, bus)
    refresh_github = github_cases.RefreshGitHubIssue(issue_repo, tracker, bus)
    github_writes = github_cases.OneWrite()  # one GitHub write per issue at a time (no double comments)
    post_github_report = github_cases.PostGitHubReport(issue_repo, tracker, bus, github_writes)
    close_github = github_cases.CloseGitHubIssue(issue_repo, tracker, bus, github_writes)
    edit_issue = issue_cases.EditIssue(issue_repo, bus)
    list_issues, get_issue = issue_cases.ListIssues(issue_repo), issue_cases.GetIssue(issue_repo, task_repo, members)
    close_issue = issue_cases.CloseIssue(issue_repo, task_repo, cancel, bus)
    clear_office_issues = issue_cases.ClearOfficeIssues(issue_repo, task_repo)
    meeting_deps = (issue_repo, task_repo, members, queue, bus)
    start_issue, rethink_issue = issue_cases.StartIssue(*meeting_deps), issue_cases.RethinkIssue(*meeting_deps)
    advance_issue = issue_cases.AdvanceIssue(*meeting_deps)
    revise_plan, approve_plan = issue_cases.RevisePlan(*meeting_deps), issue_cases.ApprovePlan(*meeting_deps)
    finish_issue = issue_cases.FinishIssue(issue_repo, bus)
    # 🏢 division issues: each team's share is a normal issue, started with the team's StartIssue
    division_issue_repo = SqlDivisionIssueRepository(db)
    division_directory = DivisionDirectoryAdapter(get_division, get_office)
    division_reader = division_cases.Reader(issue_repo, workplaces)
    division_deps = (
        division_issue_repo,
        issue_repo,
        task_repo,
        members,
        workplaces,
        division_directory,
        queue,
        bus,
        start_issue,
    )
    division_routes = DivisionRoutes(
        post=division_cases.PostDivisionIssue(division_issue_repo, division_directory, division_reader, bus),
        list_issues=division_cases.ListDivisionIssues(division_issue_repo, division_directory, division_reader),
        get=division_cases.GetDivisionIssue(division_issue_repo, division_reader),
        start=division_cases.StartDivisionIssue(*division_deps),
        revise=division_cases.ReviseSplit(*division_deps),
        approve=division_cases.ApproveSplit(*division_deps),
        decide=division_cases.DecidePart(*division_deps),
        recollect=division_cases.Recollect(*division_deps),
        finish=division_cases.FinishDivisionIssue(*division_deps),
        close=division_cases.CloseDivisionIssue(*division_deps, cancel=cancel, close_team_issue=close_issue),
    )
    advance_division = division_cases.AdvanceDivision(*division_deps)
    clear_division_issues = division_cases.ClearDivisionIssues(division_issue_repo, issue_repo, task_repo, cancel)
    create_workflow = workflow_cases.CreateWorkflow(workflow_repo, members, bus, workplaces)
    # its own AskOnce and lock: a role draft and a workflow draft may run at once (two talk-only claude runs at most)
    # 💬 고치기 sends the whole recipe: a bit more time than a role draft
    draft_workflow = DraftWorkflow(
        AskOnce(runner, settings.draft_model, timeout_s=WORKFLOW_DRAFT_TIMEOUT_S, record_usage=record_usage),
        members,
        workplaces,
        run_repo,
        task_repo,
        AskOnce(runner, settings.draft_model, timeout_s=QUESTIONS_TIMEOUT_S, record_usage=record_usage),
    )
    update_workflow = workflow_cases.UpdateWorkflow(workflow_repo, members, bus)
    delete_workflow = workflow_cases.DeleteWorkflow(workflow_repo, run_repo, schedule_repo, bus)
    list_workflows, get_workflow = (
        workflow_cases.ListWorkflows(workflow_repo),
        workflow_cases.GetWorkflow(workflow_repo),
    )
    forget_leaver = workflow_cases.ForgetLeaver(workflow_repo, bus)
    run_deps = (run_repo, task_repo, members, queue, bus)
    start_run, advance_run = workflow_cases.StartRun(*run_deps, workflow_repo), workflow_cases.AdvanceRun(*run_deps)
    hand_off_node, retry_run = workflow_cases.HandOffNode(*run_deps), workflow_cases.RetryRun(*run_deps)
    pick_again = workflow_cases.PickAgain(*run_deps, workflow_repo, found_pages)
    cancel_run = workflow_cases.CancelRun(run_repo, task_repo, cancel, bus)
    rate_run = workflow_cases.RateRun(run_repo, bus)
    pick_path = run_paths.PickPath(*run_deps)
    # 🔀 its own AskOnce: a talk-only pick among the paths the owner drew (no tools), in the background
    choose_paths = run_paths.ChoosePaths(
        *run_deps,
        AskOnce(
            runner,
            settings.draft_model,
            timeout_s=path_choice.CHOOSE_TIMEOUT_S,
            kind=UsageKind.PATH,
            record_usage=record_usage,
        ),
    )
    edit_repo = SqlResultEditRepository(db)  # ✏️
    list_runs, get_run = workflow_cases.ListRuns(run_repo), workflow_cases.GetRun(run_repo, task_repo, edit_repo)
    check_readiness = CheckReadiness(workflow_repo, run_repo, approval_repo, members, look_at)  # 🧪 무인 준비
    # ---------- 💰 사용량 ----------
    usage_alert = FileUsageAlert(settings.data_dir)
    summarize_usage = usage_cases.SummarizeUsage(
        usage_log, members, workplaces, workflow_repo, task_repo, usage_alert, record_usage
    )
    run_usage = usage_cases.GetRunUsage(usage_log)
    recipe_usage = usage_cases.ListRecipeUsage(usage_log, workflow_repo, run_repo)
    set_usage_alert = usage_cases.SetUsageAlert(usage_alert)
    clear_office_workflows = workflow_cases.ClearOfficeWorkflows(workflow_repo, run_repo, task_repo, schedule_repo)
    # ---------- 📤 발행 ----------
    publication_repo = SqlPublicationRepository(db)
    publish_deps = (
        run_repo,
        workflow_repo,
        task_repo,
        workplaces,
        tracker,
        cast(PullRequests, tracker),
        publication_repo,
    )
    preview_publish = publish_cases.PreviewPublish(*publish_deps)
    publish_run = publish_cases.PublishRun(*publish_deps, bus=bus)
    list_publications = publish_cases.ListPublications(workflow_repo, run_repo, publication_repo)
    turn_auto = publish_cases.TurnAutoPublishing(workflow_repo, run_repo, publication_repo, bus)
    react_to_runs = publish_cases.ReactToRuns(publish_run, preview_publish, workflow_repo, bus)
    schedule_deps = (schedule_repo, workflow_repo, bus, utcnow)
    create_schedule, update_schedule = (
        schedule_cases.CreateSchedule(*schedule_deps),
        schedule_cases.UpdateSchedule(*schedule_deps),
    )
    delete_schedule, list_schedules = (
        schedule_cases.DeleteSchedule(schedule_repo, bus),
        schedule_cases.ListSchedules(schedule_repo),
    )
    fire_schedules = schedule_cases.FireSchedules(schedule_repo, run_repo, start_run, bus)
    ticker = Ticker(fire_schedules.tick, utcnow, settings.schedule_tick_s)
    recover_work = work.RecoverWork(task_repo, queue, approval_repo)
    clear_employee_work = work.ClearEmployeeWork(task_repo, queue, approval_repo)

    # ---------- cross-context reactions ----------
    async def _office_closed(ev: OfficeClosed) -> None:
        clear_office_issues(ev.office_id)  # first: cancellations while the staff leaves must not move issues on
        clear_office_workflows(ev.office_id)  # (nor workflow runs)
        publication_repo.delete_by_office(ev.office_id)
        usage_log.delete_by_office(ev.office_id)  # 💰
        edit_repo.delete_by_office(ev.office_id)  # ✏️
        await dismiss_office_staff(ev.office_id)
        await advance_division.offices_changed()  # 🏢 a team issue of a running division issue may be gone

    async def _division_removed(ev: DivisionRemoved) -> None:
        await clear_division_issues(ev.division_id)

    async def _issue_changed(ev: IssueChanged) -> None:
        await advance_division.issue_changed(ev.issue)  # 🏢 a team's share moved: a later team may start

    async def _employee_removed(ev: EmployeeRemoved) -> None:
        await clear_employee_work(ev.employee_id)
        await advance_issue.after_leaving(ev.office_id)  # an issue waiting on their (now deleted) queue goes on
        await advance_run.after_leaving(ev.office_id, ev.employee_id)  # their unfinished nodes fail
        await forget_leaver(ev.office_id, ev.employee_id)  # their nodes in saved workflows wait for someone else
        await advance_division.after_leaving()  # 🏢 a division meeting waiting on their turn stops

    async def _task_started(ev: TaskStarted) -> None:
        await track_work.started(ev.employee_id)

    async def _task_finished(ev: TaskFinished) -> None:
        await close_task_approvals(ev.task_id)
        await track_work.finished(ev.employee_id, succeeded=ev.status is not TaskStatus.FAILED)

    async def _skill_removed(ev: SkillRemoved) -> None:
        await detach_skill(ev.skill_id)
        await detach_skill_from_roles(ev.skill_id)

    async def _session_seen(ev: AgentSessionSeen) -> None:
        await track_work.session_seen(ev.employee_id, ev.session_id)

    async def _task_changed(ev: TaskChanged) -> None:
        await advance_issue(ev.task)
        await advance_run(ev.task)
        await advance_division.task_changed(ev.task)

    bus.subscribe(OfficeClosed, _office_closed)
    bus.subscribe(DivisionRemoved, _division_removed)
    bus.subscribe(IssueChanged, _issue_changed)
    bus.subscribe(TaskChanged, _task_changed)
    bus.subscribe(EmployeeRemoved, _employee_removed)
    bus.subscribe(TaskStarted, _task_started)
    bus.subscribe(TaskFinished, _task_finished)
    bus.subscribe(AgentSessionSeen, _session_seen)
    bus.subscribe(SkillRemoved, _skill_removed)
    bus.subscribe(RunChanged, react_to_runs)  # 📤 🤖 automatic publishing, and 👎 turning it off
    bus.subscribe(RunChanged, choose_paths)  # 🔀 a done 갈림길 step: the app picks its path
    publish_staff_to_live(bus, hub, skill_library)
    publish_work_to_live(bus, hub, list_approvals)
    publish_skills_to_live(bus, hub)

    # ---------- app ----------
    @asynccontextmanager
    async def lifespan(_: FastAPI):  # type: ignore[no-untyped-def]
        try:
            upgrade_db(db.engine)
            recover_work()  # before the staff reset, so recovery does not flag anyone as failed
            for t in advance_issue.after_restart():  # after recovery: a turn or task that was running is gone now
                queue.submit(t.employee_id, t.id)  # type: ignore[arg-type]
            for t in advance_run.after_restart():  # likewise: a node that ended unheard moves its run on
                queue.submit(t.employee_id, t.id)  # type: ignore[arg-type]
            await advance_division.after_restart()  # 🏢 likewise; running ones start parts whose turn came
            reset_staff()
            async with mcp_server.session_manager.run():
                ticker.start()  # ⏰ after recovery: a time missed while off is found late and only noted
                yield
                try:
                    await ticker.stop()
                    await close_task_approvals.all()  # release callers still waiting before /mcp stops
                    await queue.shutdown()
                finally:
                    await runner.shutdown()  # never leave claude processes behind
        finally:
            db.dispose()

    app = FastAPI(title="auco-company", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=settings.cors_regex,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(app)
    app.include_router(
        office_router(
            open_office,
            get_office,
            list_offices,
            update_office,
            close_office,
            browse_folders,
            list_divisions,
            create_division,
            update_division,
            delete_division,
            move_office,
        )
    )
    app.include_router(staff_router(hire, update_employee, fire, list_employees, appoint_lead))
    app.include_router(build_roles_router(list_roles, create_role, update_role, delete_role, draft_role))
    # ---------- 🎁 kit ----------
    kit_root = (settings.work_root or settings.data_dir / "offices").resolve()  # offices store resolved paths
    kit_offices = OfficesAdapter(open_office, list_offices, close_office)
    kit_catalog, kit_staff = FileKitCatalog(), StaffAdapter(hire, staff.ListAccess())
    app.include_router(
        kit_router(
            kit_cases.ListKits(kit_catalog, kit_offices, kit_staff, kit_root),
            kit_cases.InstallKit(kit_catalog, kit_offices, kit_staff, RecipesAdapter(create_workflow), kit_root),
            kit_cases.DraftKit(
                AskOnce(runner, settings.draft_model, timeout_s=kit_cases.DRAFT_TIMEOUT_S, record_usage=record_usage),
                kit_catalog,
                kit_offices,
                kit_staff,
                kit_root,
            ),
        )
    )
    app.include_router(
        work_router(
            assign,
            assign_routine,
            start_office_routines,
            cancel,
            list_tasks,
            list_reports,
            list_logs,
            check_agent,
            list_approvals,
            decide_approval,
        )
    )
    app.include_router(skill_router(skill_uses))
    app.include_router(
        issues_router(
            post_issue,
            edit_issue,
            list_issues,
            get_issue,
            close_issue,
            start_issue,
            rethink_issue,
            revise_plan,
            approve_plan,
            finish_issue,
        )
    )
    app.include_router(divisions_router(division_routes))
    app.include_router(
        github_router(github_status, list_github, import_github, refresh_github, post_github_report, close_github)
    )
    app.include_router(
        workflows_router(
            draft_workflow,
            create_workflow,
            update_workflow,
            delete_workflow,
            list_workflows,
            get_workflow,
            start_run,
            list_runs,
            workflow_cases.ListResults(run_repo, task_repo, edit_repo),
            get_run,
            hand_off_node,
            pick_again,
            retry_run,
            cancel_run,
            rate_run,
            pick_path,
            check_readiness,
        )
    )
    app.include_router(schedules_router(create_schedule, update_schedule, delete_schedule, list_schedules))
    app.include_router(usage_router(summarize_usage, run_usage, recipe_usage, set_usage_alert))
    app.include_router(publish_router(preview_publish, publish_run, list_publications, turn_auto))
    app.include_router(result_edits_router(EditResult(run_repo, task_repo, edit_repo, bus)))
    app.include_router(live_router(hub))
    app.router.add_route(MCP_PATH, mcp_app, methods=["GET", "POST", "DELETE"], include_in_schema=False)
    app.state.request_approval = request_approval  # tests ask approvals directly through this
    app.state.fire_schedules = fire_schedules  # and tick the schedules at a time of their choosing
    app.state.auto_publish = react_to_runs  # and wait for 🤖 automatic publishing (`idle()`)
    app.state.choose_paths = choose_paths  # and for 🔀 path picks (`idle()`)
    return app


app = create_app()
