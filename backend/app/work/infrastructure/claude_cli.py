"""AgentRunner adapter over the local `claude` CLI (stream-json output)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import shlex
import shutil
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, Optional

from ..domain.briefing import SKILL_PLUGIN
from ..domain.found_pages import search_pages
from ..domain.ports import AgentEnd, AgentInfo, AgentOutcome, AgentOutput, AgentRequest, SkillMount
from ..domain.task import LogKind
from ..domain.usage import PartialUsage, from_result, money, read_limits
from . import search_hook

log = logging.getLogger(__name__)

# Set when the backend itself runs inside Claude Code; passing them on would make the child think it is nested.
_STRIP_ENV = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT")
_TOOL_KEY = {
    "Bash": "command",
    "Read": "file_path",
    "Edit": "file_path",
    "Write": "file_path",
    "NotebookEdit": "notebook_path",
    "Grep": "pattern",
    "Glob": "pattern",
    "WebFetch": "url",
    "WebSearch": "query",
    "Task": "description",
    "Agent": "description",
}


def _short(text: Any, n: int) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= n else text[: n - 1] + "…"


def _tool_summary(name: str, inp: dict[str, Any], skills: frozenset[str] = frozenset()) -> str:
    if name == "Skill":
        # only a slug we gave this run is shown by name; anything else the agent wrote stays out of the diary
        asked = inp.get("skill")
        slug = asked.removeprefix(f"{SKILL_PLUGIN}:") if isinstance(asked, str) else ""
        if isinstance(asked, str) and asked.startswith(f"{SKILL_PLUGIN}:") and slug in skills:
            return f"🧰 {slug} 스킬 사용"
        return "🧰 스킬 사용"
    key = _TOOL_KEY.get(name)
    if key and key in inp:
        return f"{name}: {_short(inp[key], 160)}"
    return f"{name}: {_short(json.dumps(inp, ensure_ascii=False), 160)}"


def _blocks(msg: dict[str, Any]) -> list[dict[str, Any]]:
    """The content blocks of a message. Agent output is untrusted: anything not shaped as expected is dropped."""
    message = msg.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    return [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []


def _outputs(msg: dict[str, Any], skills: frozenset[str] = frozenset()) -> list[AgentOutput]:
    """Condense one stream-json message into diary lines. The raw JSON never leaves this module."""
    out: list[AgentOutput] = []
    if msg.get("type") == "assistant":
        for block in _blocks(msg):
            if block.get("type") == "text" and str(block.get("text", "")).strip():
                out.append(AgentOutput(LogKind.TEXT, _short(block["text"].strip(), 400)))
            elif block.get("type") == "tool_use" and block.get("name") == "StructuredOutput":
                continue  # the structured answer of a --json-schema run: read from the result, not the diary
            elif block.get("type") == "tool_use":
                inp = block.get("input")
                out.append(
                    AgentOutput(
                        LogKind.TOOL,
                        _tool_summary(str(block.get("name", "?")), inp if isinstance(inp, dict) else {}, skills),
                    )
                )
    elif msg.get("type") == "user":
        for block in _blocks(msg):
            if block.get("type") == "tool_result" and block.get("is_error"):
                content = block.get("content")
                if isinstance(content, list):
                    content = " ".join(c.get("text", "") for c in content if isinstance(c, dict))
                out.append(AgentOutput(LogKind.TOOL_RESULT, "⚠ " + _short(content or "도구 실행 실패", 200)))
    return out


def search_hook_settings() -> str:
    """`--settings` for a run whose helpers' searches we want to know: our own hook after each WebSearch. A fixed
    command made of our own paths; nothing from the owner or an agent is in it."""
    command = shlex.join([sys.executable, "-I", str(Path(search_hook.__file__).resolve())])
    hook = {"type": "command", "command": command, "timeout": 10}
    return json.dumps({"hooks": {"PostToolUse": [{"matcher": "WebSearch", "hooks": [hook]}]}})


def _hook_pages(msg: dict[str, Any]) -> tuple[str, ...]:
    """What our hook said (see `search_hook.py`), checked again like any search result."""
    if msg.get("subtype") != "hook_response" or msg.get("hook_name") != "PostToolUse:WebSearch":
        return ()
    said = msg.get("stdout")
    if not isinstance(said, str) or not said.startswith(search_hook.MARK):
        return ()
    try:
        urls = json.loads(said[len(search_hook.MARK) :])
    except (ValueError, RecursionError):
        return ()
    if not isinstance(urls, list):
        return ()
    return search_pages({"results": [{"content": [{"url": u} for u in urls]}]})


class SearchReader:
    """🌐 The addresses this run's own WebSearch calls found. Only the CLI's structured result of a call named
    WebSearch counts, never words: a page read by WebFetch, or a query the agent wrote, may say "Links: […]".
    A helper's (Agent tool) call has no structured result here; our hook reports it (`_hook_pages`)."""

    def __init__(self) -> None:
        self._calls: set[str] = set()

    def read(self, msg: dict[str, Any]) -> tuple[str, ...]:
        if msg.get("type") == "system":
            return _hook_pages(msg)
        blocks = _blocks(msg)
        if msg.get("type") == "assistant":
            for b in blocks:
                if b.get("type") == "tool_use" and b.get("name") == "WebSearch" and isinstance(b.get("id"), str):
                    self._calls.add(b["id"])
            return ()
        if msg.get("type") != "user":
            return ()
        answers = [b for b in blocks if b.get("type") == "tool_result"]
        # the structured result belongs to the message: only when it answers exactly one call is it clear which
        if len(answers) != 1 or answers[0].get("is_error"):
            return ()
        call = answers[0].get("tool_use_id")
        if not isinstance(call, str) or call not in self._calls:
            return ()
        self._calls.discard(call)
        return search_pages(msg.get("tool_use_result"))


def missing_skills(init: dict[str, Any], mounts: tuple[SkillMount, ...]) -> list[str]:
    """Slugs we gave that the CLI's init message does not list (only when it lists skills at all)."""
    listed = init.get("skills")
    if not isinstance(listed, list):
        if mounts:  # the CLI changed its init message: the check is off, say so in the server log
            log.warning("claude init lists no skills; cannot confirm the auco-skills plugin loaded")
        return []
    names = {s for s in listed if isinstance(s, str)}
    return [m.slug for m in mounts if f"{SKILL_PLUGIN}:{m.slug}" not in names]


_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


def fill_skill_plugin(root: str, mounts: tuple[SkillMount, ...]) -> None:
    """Write a private plugin into the empty folder `root`: plugin.json and skills/<slug>/ with our reviewed bytes.

    Only regular files and folders we create ourselves (no links, no modes copied from anywhere). Nothing else
    goes in: a plugin's hooks, MCP servers or commands would run when loaded (spike 2026-12-19).
    """
    meta = os.path.join(root, ".claude-plugin")
    os.mkdir(meta, 0o700)
    _write(os.path.join(meta, "plugin.json"), json.dumps({"name": SKILL_PLUGIN, "version": "1"}).encode(), False)
    skills_dir = os.path.join(root, "skills")
    os.mkdir(skills_dir, 0o700)
    for m in mounts:
        if not _SLUG.match(m.slug):
            raise ValueError(f"bad skill slug: {m.slug!r}")
        base = os.path.join(skills_dir, m.slug)
        os.mkdir(base, 0o700)
        for f in m.files:
            parts = f.path.split("/")
            if f.path.startswith("/") or "\\" in f.path or any(p in ("", ".", "..") for p in parts):
                raise ValueError(f"bad skill file path: {f.path!r}")
            folder = base
            for p in parts[:-1]:
                folder = os.path.join(folder, p)
                if not os.path.isdir(folder):
                    os.mkdir(folder, 0o700)
            _write(os.path.join(folder, parts[-1]), f.data, f.executable)


def _write(path: str, data: bytes, executable: bool) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o500 if executable else 0o400)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)


def approval_server_name() -> str:
    """A fresh MCP server name per run, so no server in the user's or the project's own MCP config (same name)
    can stand in for ours as the permission prompt tool."""
    return f"auco_{secrets.token_hex(6)}"


def mcp_config(server_name: str, url: str, token: str, timeout_ms: int) -> str:
    """The --mcp-config file content. Holds the run token, so it goes in a private file, never in argv.

    `timeout` is the server's own limit for a silent call. Without it claude drops a call that sends nothing for
    ~5 minutes ("sent no response or progress"), whatever MCP_TOOL_TIMEOUT says, and an approval the owner has not
    answered yet is exactly such a call."""
    server = {"type": "http", "url": url, "headers": {"Authorization": f"Bearer {token}"}, "timeout": timeout_ms}
    return json.dumps({"mcpServers": {server_name: server}})


class ClaudeCliRunner:
    def __init__(self, binary: str = "claude", mcp_url: str = "", approval_wait_s: float = 7200.0) -> None:
        self.binary, self.mcp_url = binary, mcp_url
        # claude gives up on an MCP call after ~60s by default; wait longer than our own expiry so the
        # backend always answers first (with a clear refusal) instead of the CLI timing out and retrying
        self.mcp_timeout_ms = int((approval_wait_s + 60) * 1000)
        self._procs: dict[int, asyncio.subprocess.Process] = {}

    def _path(self) -> Optional[str]:
        return shutil.which(self.binary)

    def available(self) -> bool:
        return self._path() is not None

    async def info(self) -> AgentInfo:
        path, version = self._path(), None
        if path:
            proc = await asyncio.create_subprocess_exec(
                path, "--version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
            )
            out, _ = await proc.communicate()
            version = out.decode().strip() or None
        return AgentInfo(bin=self.binary, path=path, version=version)

    def cancel(self, task_id: int) -> bool:
        proc = self._procs.get(task_id)
        if proc is None or proc.returncode is not None:
            return False
        proc.terminate()
        return True

    async def shutdown(self) -> None:
        for proc in list(self._procs.values()):
            if proc.returncode is None:
                proc.terminate()

    async def run(
        self,
        request: AgentRequest,
        on_output: Callable[[AgentOutput], Awaitable[None]],
        on_session: Callable[[str], Awaitable[None]],
    ) -> AgentOutcome:
        args = [
            self._path() or self.binary,
            "-p",
            "--output-format", "stream-json",
            "--verbose",
            "--model", request.model,
            "--permission-mode", request.permission_mode,
            "--append-system-prompt", request.system_prompt,
        ]  # fmt: skip
        if request.resume_session:
            args += ["--resume", request.resume_session]
        if request.talk_only:
            # a meeting turn: no built-in tools, none of the user's MCP servers, nothing kept, and no settings
            # files (their hooks would run shell commands; login is not a setting and still works)
            args += ["--tools", "", "--strict-mcp-config", "--no-session-persistence", "--setting-sources", ""]
        if not request.talk_only and not request.persist_session:
            args += ["--no-session-persistence"]
        if request.disallowed_tools and not request.talk_only:
            args += ["--disallowedTools", *request.disallowed_tools]
        if request.json_schema:
            args += ["--json-schema", request.json_schema]
        if request.note_searches and not request.talk_only:
            args += ["--include-hook-events", "--settings", search_hook_settings()]
        env = {k: v for k, v in os.environ.items() if k not in _STRIP_ENV}
        config_path: Optional[str] = None
        if request.approval_token and self.mcp_url and not request.talk_only:
            name = approval_server_name()
            fd, config_path = tempfile.mkstemp(prefix="auco-mcp-", suffix=".json")  # 0600, only this user
            with os.fdopen(fd, "w") as f:
                f.write(mcp_config(name, self.mcp_url, request.approval_token, self.mcp_timeout_ms))
            args += ["--mcp-config", config_path, "--permission-prompt-tool", f"mcp__{name}__approve"]
            env["MCP_TOOL_TIMEOUT"] = str(self.mcp_timeout_ms)
        if request.allowed_tools and not request.talk_only:
            args += ["--allowedTools", *request.allowed_tools]
        plugin_dir: Optional[str] = None
        try:
            if request.skills and not request.talk_only:  # a meeting turn only talks
                plugin_dir = tempfile.mkdtemp(prefix="auco-skills-")  # 0700; known before any await, so always removed
                build = asyncio.ensure_future(asyncio.to_thread(fill_skill_plugin, plugin_dir, request.skills))
                try:
                    await asyncio.shield(build)  # a cancel waits for the writing thread, then cleans up
                except asyncio.CancelledError:
                    await asyncio.wait([build])
                    raise
                except (OSError, ValueError) as e:
                    log.warning("could not prepare skills: %s", e)
                    return AgentOutcome(AgentEnd.CRASHED, error="스킬을 준비하지 못했어요. 임시 폴더를 확인해 주세요.")
                args += ["--plugin-dir", plugin_dir]
            return await self._spawn_and_read(args, env, request, on_output, on_session)
        finally:
            if config_path:
                with contextlib.suppress(OSError):
                    os.unlink(config_path)
            if plugin_dir:
                shutil.rmtree(plugin_dir, ignore_errors=True)

    async def _spawn_and_read(
        self,
        args: list[str],
        env: dict[str, str],
        request: AgentRequest,
        on_output: Callable[[AgentOutput], Awaitable[None]],
        on_session: Callable[[str], Awaitable[None]],
    ) -> AgentOutcome:
        proc = await asyncio.create_subprocess_exec(
            *args,
            cwd=request.workdir,
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=16 * 1024 * 1024,
        )
        self._procs[request.task_id] = proc
        assert proc.stdin and proc.stdout and proc.stderr
        # read stderr alongside stdout. asyncio buffers it anyway (up to 2×limit), but this keeps a very chatty
        # CLI from ever stalling on a full stderr pipe while we wait for stdout
        stderr_reader = asyncio.ensure_future(proc.stderr.read())
        try:
            # prompt via stdin: no argv length limit, and a prompt starting with "-" is never read as a flag
            proc.stdin.write(request.prompt.encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()

            final: Optional[dict[str, Any]] = None
            spoke = False
            partial, limits, started = PartialUsage(), None, time.monotonic()  # 💰
            skill_slugs = frozenset(m.slug for m in request.skills)
            searches = SearchReader()
            async for raw in proc.stdout:
                try:
                    msg = json.loads(raw.decode("utf-8", "replace"))
                except json.JSONDecodeError:
                    continue
                if not isinstance(msg, dict):
                    continue
                if msg.get("type") == "system" and msg.get("subtype") == "init":
                    if msg.get("session_id"):
                        await on_session(str(msg["session_id"]))
                    missing = missing_skills(msg, request.skills)
                    if missing:
                        await on_output(
                            AgentOutput(LogKind.SYSTEM, f"⚠️ 스킬을 불러오지 못했어요: {', '.join(missing)}")
                        )
                elif msg.get("type") == "result":
                    final = msg
                elif msg.get("type") == "rate_limit_event":
                    limits = read_limits(msg) or limits
                if msg.get("type") == "assistant":
                    partial.add(msg)
                spoke = spoke or msg.get("type") == "assistant"
                for out in _outputs(msg, skill_slugs):
                    await on_output(out)
                pages = searches.read(msg)
                if pages:
                    await on_output(AgentOutput(LogKind.SYSTEM, "", pages))
            await proc.wait()
            stderr = (await stderr_reader).decode("utf-8", "replace")
        finally:
            self._procs.pop(request.task_id, None)
            # an error or cancellation above must not leave claude running where nothing can stop it any more
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
            if not stderr_reader.done():
                stderr_reader.cancel()

        if final is None:
            # 💰 stopped before its result line: what its messages had reported so far
            used = partial.numbers(int((time.monotonic() - started) * 1000))
            if proc.returncode in (-15, 143):
                return AgentOutcome(AgentEnd.CANCELLED, usage=used, limits=limits)
            if (
                request.resume_session
                and not spoke
                and ("No conversation found" in stderr or "session" in stderr.lower())
            ):
                return AgentOutcome(AgentEnd.RESUME_FAILED, error=stderr, usage=used, limits=limits)
            return AgentOutcome(
                AgentEnd.CRASHED,
                error=stderr.strip() or f"claude가 코드 {proc.returncode}로 종료됐어요.",
                usage=used,
                limits=limits,
            )

        failed = bool(final.get("is_error")) or final.get("subtype", "success") != "success"
        structured = final.get("structured_output")
        # with --json-schema the answer is the structured object; hand it on as JSON text (read and checked by
        # the work domain, never trusted)
        result = json.dumps(structured, ensure_ascii=False) if isinstance(structured, dict) else final.get("result")
        return AgentOutcome(
            AgentEnd.FAILED if failed else AgentEnd.DONE,
            result=result or "",
            cost_usd=money(final.get("total_cost_usd")),
            session_id=final.get("session_id"),
            usage=from_result(final, partial.model or request.model),
            limits=limits,
        )
