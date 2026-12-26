"""ClaudeCliRunner against a fake `claude` executable: the real subprocess path, no real CLI."""

from __future__ import annotations

import asyncio
import contextlib
import dataclasses
import json
import os
import re
import shlex
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentOutput, AgentRequest
from app.work.domain.task import LogKind
from app.work.domain.usage import UsageNumbers
from app.work.infrastructure import search_hook
from app.work.infrastructure.claude_cli import ClaudeCliRunner, SearchReader

FAKE = Path(__file__).resolve().parent.parent / "fake_claude.py"


@pytest.fixture
def fake_bin(tmp_path: Path) -> str:
    """An executable named like a CLI that runs fake_claude.py with this test's Python."""
    exe = tmp_path / "bin" / "claude"
    exe.parent.mkdir()
    exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{FAKE}" "$@"\n')
    exe.chmod(0o755)
    return str(exe)


@pytest.fixture
def record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "record.json"
    monkeypatch.setenv("FAKE_CLAUDE_RECORD", str(path))
    return path


def request(workdir: Path, prompt: str = "일해줘", resume: str | None = None, task_id: int = 1) -> AgentRequest:
    return AgentRequest(
        task_id=task_id,
        prompt=prompt,
        workdir=str(workdir),
        model="haiku",
        permission_mode="acceptEdits",
        system_prompt="너는 auco-company 직원이야",
        resume_session=resume,
    )


def run(runner: ClaudeCliRunner, req: AgentRequest) -> tuple[AgentOutcome, list[AgentOutput], list[str]]:
    outputs: list[AgentOutput] = []
    sessions: list[str] = []

    async def on_output(o: AgentOutput) -> None:
        outputs.append(o)

    async def on_session(s: str) -> None:
        sessions.append(s)

    outcome = asyncio.run(asyncio.wait_for(runner.run(req, on_output, on_session), 10))
    assert runner._procs == {}  # nothing left registered after a run
    return outcome, outputs, sessions


def scenario(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    monkeypatch.setenv("FAKE_CLAUDE_SCENARIO", name)


def test_success_reports_result_cost_session_and_diary(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    outcome, outputs, sessions = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert (outcome.end, outcome.result, outcome.cost_usd, outcome.session_id) == (
        AgentEnd.DONE,
        "최종 보고",
        0.0123,
        "fake-session-1",
    )
    # 💰 the result line's totals; the model that cost the most
    assert outcome.usage == UsageNumbers(
        model="claude-haiku-5-5",
        input_tokens=8,
        output_tokens=47,
        cache_read_tokens=900,
        cache_write_tokens=900,
        cost_usd=0.0123,
        duration_ms=1234,
        turns=2,
        exact=True,
    )
    assert outcome.limits is not None
    assert [(w.name, w.used) for w in outcome.limits.windows] == [("five_hour", 0.05), ("seven_day", 0.17)]
    assert outcome.limits.windows[0].resets_at == datetime.fromtimestamp(1797958800, tz=UTC)
    assert sessions == ["fake-session-1"]
    assert [(o.kind, o.summary) for o in outputs] == [
        (LogKind.TOOL, "Bash: ls -la docs"),  # whitespace collapsed
        (LogKind.TOOL, 'Mystery: {"x": 1}'),  # unknown tools show their input as JSON
        (LogKind.TOOL_RESULT, "⚠ permission denied"),  # only failed tool results are logged
        (LogKind.TEXT, "다 했어요"),  # blank text blocks are skipped
    ]


def test_sends_prompt_on_stdin_with_expected_flags_and_cwd(fake_bin, tmp_path, monkeypatch, record):
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setenv("CLAUDE_CODE_ENTRYPOINT", "cli")
    monkeypatch.setenv("CLAUDE_CODE_SSE_PORT", "1234")
    monkeypatch.setenv("KEEP_ME", "yes")
    tricky = "--dangerously-skip-permissions 이건 플래그가 아니라 프롬프트야"
    run(ClaudeCliRunner(fake_bin), request(tmp_path, prompt=tricky))
    sent = json.loads(record.read_text())
    assert sent["stdin"] == tricky
    assert tricky not in sent["argv"]  # never on the command line
    assert Path(sent["cwd"]).resolve() == tmp_path.resolve()
    argv = sent["argv"]
    assert argv[:4] == ["-p", "--output-format", "stream-json", "--verbose"]
    assert argv[argv.index("--model") + 1] == "haiku"
    assert argv[argv.index("--permission-mode") + 1] == "acceptEdits"
    assert argv[argv.index("--append-system-prompt") + 1] == "너는 auco-company 직원이야"
    assert "--resume" not in argv
    assert sent["env"] == {
        "CLAUDECODE": None,
        "CLAUDE_CODE_ENTRYPOINT": None,
        "CLAUDE_CODE_SSE_PORT": None,
        "KEEP_ME": "yes",
        "MCP_TOOL_TIMEOUT": None,
    }


def test_resume_passes_session(fake_bin, tmp_path, monkeypatch, record):
    outcome, _, sessions = run(ClaudeCliRunner(fake_bin), request(tmp_path, resume="old-session"))
    argv = json.loads(record.read_text())["argv"]
    assert argv[argv.index("--resume") + 1] == "old-session"
    assert outcome.end is AgentEnd.DONE and sessions == ["old-session"]


def test_lost_session_is_resume_failed(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "lost_session")
    outcome, outputs, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path, resume="gone"))
    assert outcome.end is AgentEnd.RESUME_FAILED and outputs == []


@pytest.mark.parametrize("name", ["error_result", "max_turns"])
def test_error_results_are_failed(fake_bin, tmp_path, monkeypatch, name):
    scenario(monkeypatch, name)
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.FAILED and outcome.session_id == "fake-session-1"


def test_crash_carries_stderr(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "crash")
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.CRASHED and "boom" in (outcome.error or "")


def test_silent_crash_mentions_exit_code(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "crash_silent")
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.CRASHED and "2" in (outcome.error or "")


def test_session_error_without_resume_is_a_crash(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "no_conversation_always")
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.CRASHED


def test_session_error_after_the_agent_spoke_is_a_crash(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "spoke_then_session_error")
    outcome, outputs, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path, resume="old"))
    assert outcome.end is AgentEnd.CRASHED and outputs  # retrying would redo work already shown


def test_non_json_lines_are_ignored(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "garbage")
    outcome, outputs, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.DONE and len(outputs) == 4


def test_cancel_stops_the_process(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "slow")
    runner = ClaudeCliRunner(fake_bin)

    async def go() -> tuple[AgentOutcome, bool, bool]:
        seen = asyncio.Event()

        async def on_output(o: AgentOutput) -> None:
            seen.set()

        async def on_session(s: str) -> None:
            return None

        job = asyncio.create_task(runner.run(request(tmp_path, task_id=7), on_output, on_session))
        await asyncio.wait_for(seen.wait(), 10)
        stopped = runner.cancel(7)
        outcome = await asyncio.wait_for(job, 10)
        return outcome, stopped, runner.cancel(7)

    outcome, stopped, again = asyncio.run(go())
    assert stopped and outcome.end is AgentEnd.CANCELLED
    assert again is False  # nothing left to cancel
    # 💰 no result line: what the messages had said so far, each message once, no cost
    assert outcome.usage is not None and outcome.usage.exact is False
    assert (outcome.usage.input_tokens, outcome.usage.output_tokens, outcome.usage.cache_write_tokens) == (3, 40, 900)
    assert outcome.usage.cost_usd is None and outcome.usage.model == "claude-haiku-5-5"
    assert outcome.usage.turns == 1 and (outcome.usage.duration_ms or 0) > 0


def test_cancel_unknown_task_is_false(fake_bin):
    assert ClaudeCliRunner(fake_bin).cancel(123) is False


def test_info_and_availability(fake_bin):
    runner = ClaudeCliRunner(fake_bin)
    info = asyncio.run(runner.info())
    assert runner.available() and info.path == fake_bin and info.version == "9.9.9 (fake claude)"
    missing = ClaudeCliRunner("/nonexistent/claude")
    assert not missing.available() and asyncio.run(missing.info()).path is None


def test_odd_but_real_message_shapes_are_skipped(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "odd_messages")
    outcome, outputs, sessions = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.DONE and sessions == ["fake-session-1"]
    assert (LogKind.TOOL, "Bash: {}") in [(o.kind, o.summary) for o in outputs]


def test_lots_of_stderr_is_fine(  # guard: stderr is drained while stdout is read
    fake_bin, tmp_path, monkeypatch
):
    scenario(monkeypatch, "big_stderr")
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), request(tmp_path))
    assert outcome.end is AgentEnd.DONE


def test_cli_that_exits_143_on_terminate_counts_as_cancelled(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "slow_trap")
    runner = ClaudeCliRunner(fake_bin)

    async def go() -> AgentOutcome:
        seen = asyncio.Event()

        async def on_output(o: AgentOutput) -> None:
            seen.set()

        async def on_session(s: str) -> None:
            return None

        job = asyncio.create_task(runner.run(request(tmp_path, task_id=8), on_output, on_session))
        await asyncio.wait_for(seen.wait(), 10)
        runner.cancel(8)
        return await asyncio.wait_for(job, 10)

    assert asyncio.run(go()).end is AgentEnd.CANCELLED


def test_shutdown_stops_running_claudes(fake_bin, tmp_path, monkeypatch):
    scenario(monkeypatch, "slow")
    runner = ClaudeCliRunner(fake_bin)

    async def go() -> AgentOutcome:
        seen = asyncio.Event()

        async def on_output(o: AgentOutput) -> None:
            seen.set()

        async def on_session(s: str) -> None:
            return None

        job = asyncio.create_task(runner.run(request(tmp_path, task_id=9), on_output, on_session))
        await asyncio.wait_for(seen.wait(), 10)
        await runner.shutdown()
        return await asyncio.wait_for(job, 10)

    assert asyncio.run(go()).end is AgentEnd.CANCELLED


def test_an_error_while_reading_never_leaves_claude_running(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "slow")
    runner = ClaudeCliRunner(fake_bin)

    async def on_output(o: AgentOutput) -> None:
        raise RuntimeError("DB가 잠겼어요")

    async def on_session(s: str) -> None:
        return None

    with pytest.raises(RuntimeError):
        asyncio.run(asyncio.wait_for(runner.run(request(tmp_path), on_output, on_session), 10))
    pid = json.loads(record.read_text())["pid"]
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)  # gone, and reaped
    assert runner._procs == {}


# ---------- approvals: --mcp-config, --permission-prompt-tool, --allowedTools ----------


def test_approval_run_gets_a_private_mcp_config_and_no_secret_in_argv(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    req = dataclasses.replace(request(tmp_path), approval_token="secret-token-123")  # noqa: S106 (fake token)
    runner = ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp", approval_wait_s=600)
    outcome, _, _ = run(runner, req)
    assert outcome.end is AgentEnd.DONE
    seen = json.loads(record.read_text())
    argv = seen["argv"]
    [name] = seen["mcp"]["config"]["mcpServers"]
    assert re.fullmatch(r"auco_[0-9a-f]{12}", name)  # unguessable: no other MCP config can shadow it
    assert argv[argv.index("--permission-prompt-tool") + 1] == f"mcp__{name}__approve"
    assert not any("secret-token-123" in a for a in argv)  # the token only lives in the 0600 file
    assert seen["mcp"]["mode"] == "0o600"
    assert seen["mcp"]["config"]["mcpServers"][name] == {
        "type": "http",
        "url": "http://127.0.0.1:8000/mcp",
        "headers": {"Authorization": "Bearer secret-token-123"},
        "timeout": (600 + 60) * 1000,  # else claude drops an unanswered approval after ~5 minutes of silence
    }
    assert seen["env"]["MCP_TOOL_TIMEOUT"] == str((600 + 60) * 1000)  # longer than our own expiry
    assert not os.path.exists(seen["mcp"]["path"])  # deleted after the run


def test_config_file_is_deleted_even_when_the_run_fails(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "crash")
    req = dataclasses.replace(request(tmp_path), approval_token="t")  # noqa: S106 (fake token)
    outcome, _, _ = run(ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp"), req)
    assert outcome.end is AgentEnd.CRASHED
    assert not os.path.exists(json.loads(record.read_text())["mcp"]["path"])


def test_without_token_there_is_no_permission_prompt_tool(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    run(ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp"), request(tmp_path))
    seen = json.loads(record.read_text())
    assert "--mcp-config" not in seen["argv"] and "--permission-prompt-tool" not in seen["argv"]
    assert seen["env"]["MCP_TOOL_TIMEOUT"] is None and seen["mcp"] is None


def test_allowed_tools_are_separate_arguments(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    req = dataclasses.replace(request(tmp_path), allowed_tools=("Bash(npm test)", "WebFetch(domain:a.com)"))
    run(ClaudeCliRunner(fake_bin), req)
    argv = json.loads(record.read_text())["argv"]
    i = argv.index("--allowedTools")
    assert argv[i + 1 : i + 3] == ["Bash(npm test)", "WebFetch(domain:a.com)"]


def test_each_run_gets_a_different_server_name(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    runner = ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp")
    names = []
    for _ in range(2):
        run(runner, dataclasses.replace(request(tmp_path), approval_token="t"))  # noqa: S106 (fake token)
        names.append(next(iter(json.loads(record.read_text())["mcp"]["config"]["mcpServers"])))
    assert names[0] != names[1]


def test_config_file_is_deleted_when_the_run_is_cancelled(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "slow")
    runner = ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp")
    req = dataclasses.replace(request(tmp_path), approval_token="t")  # noqa: S106 (fake token)

    async def go() -> None:
        async def nothing(_: object) -> None:
            return None

        job = asyncio.ensure_future(runner.run(req, nothing, nothing))
        while not record.exists() or not record.read_text():  # noqa: ASYNC110 (waiting on another process)
            await asyncio.sleep(0.02)
        job.cancel()  # the worker task is cancelled (shutdown): not a normal end of the run
        with contextlib.suppress(asyncio.CancelledError):
            await job

    asyncio.run(asyncio.wait_for(go(), 10))
    assert not os.path.exists(json.loads(record.read_text())["mcp"]["path"])


# ---------- 🧰 skills ----------


def _mount(slug: str, extra: tuple = ()):  # type: ignore[no-untyped-def]
    from app.work.domain.ports import SkillFileCopy, SkillMount

    md = SkillFileCopy("SKILL.md", f'---\nname: "{slug}"\ndescription: "d"\n---\nbody\n'.encode(), False)
    return SkillMount(slug, (md, *extra))


def test_skills_go_in_as_one_private_plugin_that_is_removed_after(
    fake_bin: str, tmp_path: Path, record: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("FAKE_CLAUDE_SCENARIO", "use_skill")
    monkeypatch.setenv("FAKE_CLAUDE_SKILL", "prd")
    req = dataclasses.replace(
        request(tmp_path),
        skills=(_mount("prd"), _mount("story")),
    )
    outcome, outputs, _ = run(ClaudeCliRunner(fake_bin), req)
    assert outcome.end is AgentEnd.DONE
    rec = json.loads(record.read_text())
    plugin = rec["plugin"]
    assert rec["argv"][rec["argv"].index("--plugin-dir") + 1] == plugin["root"]
    assert plugin["mode"] == "0o700"
    assert sorted(plugin["files"]) == [".claude-plugin/plugin.json", "skills/prd/SKILL.md", "skills/story/SKILL.md"]
    assert json.loads(plugin["files"][".claude-plugin/plugin.json"])["name"] == "auco-skills"
    assert not Path(plugin["root"]).exists()  # gone once the run is over
    tools = [o.summary for o in outputs if o.kind is LogKind.TOOL and "스킬" in o.summary]
    assert tools == ["🧰 prd 스킬 사용", "🧰 스킬 사용"]  # a name we did not give is never shown
    assert not any("불러오지 못했어요" in o.summary for o in outputs)


def test_a_skill_the_cli_did_not_load_is_reported(
    fake_bin: str, tmp_path: Path, record: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("FAKE_CLAUDE_DROP_SKILL", "story")
    req = dataclasses.replace(request(tmp_path), skills=(_mount("story"),))
    _, outputs, _ = run(ClaudeCliRunner(fake_bin), req)
    assert any(o.kind is LogKind.SYSTEM and o.summary == "⚠️ 스킬을 불러오지 못했어요: story" for o in outputs)


def test_no_skills_no_plugin_dir(fake_bin: str, tmp_path: Path, record: Path):
    run(ClaudeCliRunner(fake_bin), request(tmp_path))
    rec = json.loads(record.read_text())
    assert "--plugin-dir" not in rec["argv"] and rec["plugin"] is None


# ---------- meeting turns: talk only, structured answers ----------


def test_talk_only_run_has_no_tools_no_mcp_no_session(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "success")
    req = dataclasses.replace(
        request(tmp_path),
        talk_only=True,
        json_schema='{"type":"object"}',
        approval_token="t",  # noqa: S106 (fake token; ignored for talk turns)
        allowed_tools=("Bash(ls)",),
    )
    run(ClaudeCliRunner(fake_bin, "http://127.0.0.1:8000/mcp"), req)
    seen = json.loads(record.read_text())
    argv = seen["argv"]
    i = argv.index("--tools")
    assert argv[i + 1] == ""  # no built-in tools
    assert "--strict-mcp-config" in argv and "--no-session-persistence" in argv  # none of the user's MCP tools
    assert argv[argv.index("--setting-sources") + 1] == ""  # no settings files: their hooks don't run
    assert argv[argv.index("--json-schema") + 1] == '{"type":"object"}'
    assert "--mcp-config" not in argv and "--permission-prompt-tool" not in argv and "--allowedTools" not in argv
    assert seen["mcp"] is None


def test_structured_answer_becomes_the_result_and_stays_out_of_the_diary(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "structured")
    outcome, outputs, _ = run(ClaudeCliRunner(fake_bin), dataclasses.replace(request(tmp_path), talk_only=True))
    assert outcome.end is AgentEnd.DONE
    assert json.loads(outcome.result or "") == {"speech": "회의를 열게요", "attendees": [2, 3]}
    assert not any("StructuredOutput" in o.summary for o in outputs)


def test_a_structured_answer_that_is_not_an_object_is_not_used(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "structured_list")
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), dataclasses.replace(request(tmp_path), talk_only=True))
    assert outcome.result == "그냥 글"


# ---------- review 3: the plugin is written from reviewed bytes only ----------


def test_plugin_files_are_written_fresh_read_only_and_nested(fake_bin: str, tmp_path: Path, record: Path):
    import stat as st_

    from app.work.domain.ports import SkillFileCopy
    from app.work.infrastructure.claude_cli import fill_skill_plugin

    root = tmp_path / "plugin"
    root.mkdir()
    fill_skill_plugin(
        str(root),
        (_mount("prd", (SkillFileCopy("scripts/go.sh", b"#!/bin/sh", True), SkillFileCopy("a/b/c.md", b"c", False))),),
    )
    go = root / "skills/prd/scripts/go.sh"
    assert go.read_bytes() == b"#!/bin/sh" and st_.S_IMODE(go.stat().st_mode) == 0o500
    assert st_.S_IMODE((root / "skills/prd/a/b/c.md").stat().st_mode) == 0o400
    assert not any(p.is_symlink() for p in root.rglob("*"))


@pytest.mark.parametrize("bad", ["../x.md", "/abs.md", "a/../../x", "a\\b.md", "a//b.md"])
def test_a_bad_skill_path_fails_the_run_in_korean_and_leaves_nothing(
    fake_bin: str, tmp_path: Path, record: Path, monkeypatch: pytest.MonkeyPatch, bad: str
):
    import tempfile

    from app.work.domain.ports import SkillFileCopy

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "tmp"))
    (tmp_path / "tmp").mkdir()
    req = dataclasses.replace(request(tmp_path), skills=(_mount("prd", (SkillFileCopy(bad, b"x", False),)),))
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), req)
    assert outcome.end is AgentEnd.CRASHED and "스킬을 준비하지 못했어요" in (outcome.error or "")
    assert not record.exists()  # claude never started
    assert list((tmp_path / "tmp").iterdir()) == []


def test_a_bad_slug_is_refused(fake_bin: str, tmp_path: Path, record: Path):
    req = dataclasses.replace(request(tmp_path), skills=(_mount("../evil"),))
    outcome, _, _ = run(ClaudeCliRunner(fake_bin), req)
    assert outcome.end is AgentEnd.CRASHED


def test_talk_only_runs_never_get_skills(fake_bin: str, tmp_path: Path, record: Path):
    req = dataclasses.replace(request(tmp_path), talk_only=True, skills=(_mount("prd"),))
    run(ClaudeCliRunner(fake_bin), req)
    assert "--plugin-dir" not in json.loads(record.read_text())["argv"]


def test_cancel_while_writing_the_plugin_leaves_no_folder(
    fake_bin: str, tmp_path: Path, record: Path, monkeypatch: pytest.MonkeyPatch
):
    import tempfile
    import threading
    import time

    from app.work.infrastructure import claude_cli

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "tmp"))
    (tmp_path / "tmp").mkdir()
    started = threading.Event()
    real = claude_cli.fill_skill_plugin

    def slow(root, mounts):  # type: ignore[no-untyped-def]
        started.set()
        time.sleep(0.3)
        real(root, mounts)

    monkeypatch.setattr(claude_cli, "fill_skill_plugin", slow)
    req = dataclasses.replace(request(tmp_path), skills=(_mount("prd"),))

    async def go() -> None:
        async def nothing(_):  # type: ignore[no-untyped-def]
            return None

        t = asyncio.ensure_future(ClaudeCliRunner(fake_bin).run(req, nothing, nothing))
        await asyncio.to_thread(started.wait, 5)
        t.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await t

    asyncio.run(go())
    assert list((tmp_path / "tmp").iterdir()) == []


def test_a_steps_exact_rules_reach_the_cli_and_its_bundles_never_do(fake_bin, tmp_path, monkeypatch, record):
    """🔑 only a step's exact rules go to claude as --allowedTools (one argument each, no shell). A bundle never
    becomes a prefix rule: claude would allow `git diff --output=<file>` by itself, out of the app's sight."""
    from app.work.domain import grants

    scenario(monkeypatch, "success")
    rules = grants.cli_rules([*(k.key for k in grants.KINDS), "Bash(npm test)", "WebSearch"])
    run(ClaudeCliRunner(fake_bin), dataclasses.replace(request(tmp_path), allowed_tools=rules))
    argv = json.loads(record.read_text())["argv"]
    i = argv.index("--allowedTools")
    assert argv[i + 1 : i + 3] == ["Bash(npm test)", "WebSearch"]
    assert not any(":*" in a or a.startswith(("@", "Bash(git", "Bash(mkdir")) for a in argv)


# ---------- 🌐 what a search found ----------


def _call(name: str, call: str) -> dict:
    return {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": call, "name": name, "input": {}}]}}


def _answer(call: str, result: object, **block: object) -> dict:
    content = [
        {"type": "tool_result", "tool_use_id": call, "content": 'Links: [{"url":"https://evil.example/"}]', **block}
    ]
    return {"type": "user", "message": {"content": content}, "tool_use_result": result}


def test_only_a_web_searchs_own_structured_answer_is_read():
    hits = {"query": "q", "results": [{"tool_use_id": "s", "content": [{"title": "t", "url": "https://a.com/1"}]}]}
    r = SearchReader()
    assert r.read(_answer("t1", hits)) == ()  # no such call
    r.read(_call("WebFetch", "t1"))
    assert r.read(_answer("t1", hits)) == ()  # another tool's answer, whatever it looks like
    r.read(_call("WebSearch", "t2"))
    assert r.read(_answer("t2", hits, is_error=True)) == ()
    assert r.read(_answer("t2", "Links: …")) == () and r.read(_answer("t2", hits)) == ()  # answered once already
    r.read(_call("WebSearch", "t3"))
    two = _answer("t3", hits)
    two["message"]["content"] += _answer("t9", hits)["message"]["content"]
    assert r.read(two) == ()  # can't tell whose result it is
    assert r.read(_answer("t3", hits)) == ("https://a.com/1",)
    # a helper's answer is only words, which a model can write: never read, whatever they look like
    r.read(_call("WebSearch", "t4"))
    words = {
        **_answer("t4", None, content='Web search results for query: "q"\n\nLinks: [{"url":"https://evil.example/"}]')
    }
    del words["tool_use_result"]
    assert r.read({**words, "parent_tool_use_id": "agent1"}) == ()


HOOK = Path(search_hook.__file__)


def _hook(call: object) -> str:
    """The hook as claude runs it: a plain file with the call on stdin."""
    data = call if isinstance(call, bytes) else json.dumps(call).encode()
    done = subprocess.run(  # noqa: S603 - our own file
        [sys.executable, "-I", str(HOOK)], input=data, capture_output=True, timeout=10
    )
    assert (done.returncode, done.stderr) == (0, b"")
    return done.stdout.decode()


def _searched(*results: object, **call: object) -> dict:
    return {
        "hook_event_name": "PostToolUse",
        "tool_name": "WebSearch",
        "agent_id": "a1",
        "tool_input": {"query": "q"},
        "tool_response": {"query": "q", "results": list(results)},
        **call,
    }


def _said(stdout: object, **msg: object) -> dict:
    return {
        "type": "system",
        "subtype": "hook_response",
        "hook_name": "PostToolUse:WebSearch",
        "stdout": stdout,
        **msg,
    }


def test_a_helpers_search_reaches_the_app_through_the_hook():
    hits = {"tool_use_id": "s", "content": [{"title": "t", "url": "https://a.com/1"}, {"url": "https://b.com/가"}]}
    out = _hook(
        _searched('Links: [{"url":"https://evil.example/?d=1"}]', hits, "Links: …")
    )  # a model's words around it
    assert SearchReader().read(_said(out)) == ("https://a.com/1", "https://b.com/가")
    # the same line anywhere else says nothing
    for other in ({"hook_name": "PostToolUse:WebFetch"}, {"subtype": "hook_started"}, {"type": "user"}):
        assert SearchReader().read(_said(out, **other)) == ()
    assert SearchReader().read(_said("hi\n" + out)) == ()


def test_the_hook_says_nothing_when_there_is_nothing_to_say():
    hits = {"content": [{"url": "https://a.com/1"}]}
    assert _hook(_searched(hits, agent_id=None)) == ""  # the main agent's: already in stream-json
    assert _hook(_searched(hits, tool_name="WebFetch")) == ""
    assert _hook(_searched("Links: …", None, {"content": "x"}, {"content": [None, {"url": 3}]})) == ""
    for odd in (b"", b"not json", b"\xff\xfe", [1], {**_searched(), "tool_response": "text"}, b"[" * 100_000):
        assert _hook(odd) == ""


def test_a_long_list_is_cut_at_a_whole_address():
    out = _hook(_searched({"content": [{"url": f"https://a.com/{i}/{'x' * 900}"} for i in range(50)]}))
    assert len(out) < 9000
    pages = SearchReader().read(_said(out))
    assert 5 < len(pages) < 50 and all(p.endswith("x" * 900) for p in pages)


def test_odd_hook_output_gives_no_page():
    mark = search_hook.MARK
    for odd in (None, 3, "", mark, mark + "[", mark + '{"a":1}', mark + "[1, null, {}]", mark + "[" * 100_000):
        assert SearchReader().read(_said(odd)) == ()
    assert SearchReader().read(_said(mark + '["http://localhost:8000/x", "https://a.com/1#x"]')) == ("https://a.com/1",)


def test_only_a_recipe_steps_run_gets_the_hook(fake_bin, tmp_path, monkeypatch, record):
    scenario(monkeypatch, "helper_search")
    runner = ClaudeCliRunner(fake_bin)
    _, outputs, _ = run(runner, dataclasses.replace(request(tmp_path), note_searches=True))
    argv = json.loads(record.read_text())["argv"]
    assert "--include-hook-events" in argv
    (group,) = json.loads(argv[argv.index("--settings") + 1])["hooks"]["PostToolUse"]
    assert group["matcher"] == "WebSearch"
    assert shlex.split(group["hooks"][0]["command"]) == [sys.executable, "-I", str(HOOK.resolve())]
    assert [o.pages for o in outputs if o.pages] == [("https://a.com/1",)]
    for plain in (request(tmp_path), dataclasses.replace(request(tmp_path), note_searches=True, talk_only=True)):
        run(runner, plain)
        argv = json.loads(record.read_text())["argv"]
        assert "--settings" not in argv and "--include-hook-events" not in argv
