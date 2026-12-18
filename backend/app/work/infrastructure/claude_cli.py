"""AgentRunner adapter over the local `claude` CLI (stream-json output)."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from collections.abc import Awaitable, Callable
from typing import Any, Optional

from ..domain.ports import AgentEnd, AgentInfo, AgentOutcome, AgentOutput, AgentRequest
from ..domain.task import LogKind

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


def _tool_summary(name: str, inp: dict[str, Any]) -> str:
    key = _TOOL_KEY.get(name)
    if key and key in inp:
        return f"{name}: {_short(inp[key], 160)}"
    return f"{name}: {_short(json.dumps(inp, ensure_ascii=False), 160)}"


def _outputs(msg: dict[str, Any]) -> list[AgentOutput]:
    """Condense one stream-json message into diary lines. The raw JSON never leaves this module."""
    out: list[AgentOutput] = []
    if msg.get("type") == "assistant":
        for block in msg.get("message", {}).get("content", []) or []:
            if block.get("type") == "text" and str(block.get("text", "")).strip():
                out.append(AgentOutput(LogKind.TEXT, _short(block["text"].strip(), 400)))
            elif block.get("type") == "tool_use":
                out.append(AgentOutput(LogKind.TOOL, _tool_summary(block.get("name", "?"), block.get("input") or {})))
    elif msg.get("type") == "user":
        for block in msg.get("message", {}).get("content", []) or []:
            if isinstance(block, dict) and block.get("type") == "tool_result" and block.get("is_error"):
                content = block.get("content")
                if isinstance(content, list):
                    content = " ".join(c.get("text", "") for c in content if isinstance(c, dict))
                out.append(AgentOutput(LogKind.TOOL_RESULT, "⚠ " + _short(content or "도구 실행 실패", 200)))
    return out


class ClaudeCliRunner:
    def __init__(self, binary: str = "claude") -> None:
        self.binary = binary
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

        proc = await asyncio.create_subprocess_exec(
            *args,
            cwd=request.workdir,
            env={k: v for k, v in os.environ.items() if k not in _STRIP_ENV},
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=16 * 1024 * 1024,
        )
        self._procs[request.task_id] = proc
        try:
            # prompt via stdin: no argv length limit, and a prompt starting with "-" is never read as a flag
            assert proc.stdin and proc.stdout and proc.stderr
            proc.stdin.write(request.prompt.encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()

            final: Optional[dict[str, Any]] = None
            spoke = False
            async for raw in proc.stdout:
                try:
                    msg = json.loads(raw.decode("utf-8", "replace"))
                except json.JSONDecodeError:
                    continue
                if not isinstance(msg, dict):
                    continue
                if msg.get("type") == "system" and msg.get("subtype") == "init" and msg.get("session_id"):
                    await on_session(str(msg["session_id"]))
                elif msg.get("type") == "result":
                    final = msg
                spoke = spoke or msg.get("type") == "assistant"
                for out in _outputs(msg):
                    await on_output(out)
            await proc.wait()
            stderr = (await proc.stderr.read()).decode("utf-8", "replace")
        finally:
            self._procs.pop(request.task_id, None)

        if final is None:
            if proc.returncode in (-15, 143):
                return AgentOutcome(AgentEnd.CANCELLED)
            if (
                request.resume_session
                and not spoke
                and ("No conversation found" in stderr or "session" in stderr.lower())
            ):
                return AgentOutcome(AgentEnd.RESUME_FAILED, error=stderr)
            return AgentOutcome(
                AgentEnd.CRASHED, error=stderr.strip() or f"claude가 코드 {proc.returncode}로 종료됐어요."
            )

        failed = bool(final.get("is_error")) or final.get("subtype", "success") != "success"
        return AgentOutcome(
            AgentEnd.FAILED if failed else AgentEnd.DONE,
            result=final.get("result") or "",
            cost_usd=final.get("total_cost_usd"),
            session_id=final.get("session_id"),
        )
