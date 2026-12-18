"""ClaudeCliRunner against a fake `claude` executable: the real subprocess path, no real CLI."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

import pytest

from app.work.domain.ports import AgentEnd, AgentOutcome, AgentOutput, AgentRequest
from app.work.domain.task import LogKind
from app.work.infrastructure.claude_cli import ClaudeCliRunner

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
    assert outcome == AgentOutcome(AgentEnd.DONE, result="최종 보고", cost_usd=0.0123, session_id="fake-session-1")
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
