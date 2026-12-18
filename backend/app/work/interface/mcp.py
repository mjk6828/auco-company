"""The /mcp endpoint: an MCP server with one tool, `approve`, that employee claude processes call through
`--permission-prompt-tool mcp__<per-run server name>__approve` when they need permission.

Every request must carry `Authorization: Bearer <run token>`; the token says which task is asking. What the agent
sends (tool name, input) is untrusted data: it is only described to the owner, never executed here."""

from __future__ import annotations

import json
import logging
from typing import Any, Optional

from mcp.server.mcpserver import Context, MCPServer
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from ..application.use_cases import RequestApproval
from ..domain.ports import RunTokens

SERVER_NAME = "auco"  # claude knows the server by the per-run name in its --mcp-config, not by this
TOOL_NAME = "approve"
PATH = "/mcp"
log = logging.getLogger(__name__)


def bearer(headers: Any) -> Optional[str]:
    value = headers.get("authorization") or ""
    scheme, _, token = value.partition(" ")
    return token.strip() or None if scheme.lower() == "bearer" else None


def answer(allow: bool, tool_input: dict[str, Any], message: str = "") -> str:
    """The permission-prompt result claude expects, as one JSON text block (see the approval design doc)."""
    if allow:
        return json.dumps({"behavior": "allow", "updatedInput": tool_input}, ensure_ascii=False)
    return json.dumps({"behavior": "deny", "message": message}, ensure_ascii=False)


class _RequireRunToken:
    """Refuses anything without a live run token before the MCP machinery sees it."""

    def __init__(self, app: ASGIApp, tokens: RunTokens) -> None:
        self.app, self.tokens = app, tokens

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
            token = bearer(headers)
            if token is None or self.tokens.task_of(token) is None:
                # never log the token; a refusal here usually means AUTOCO_MCP_URL points at another backend
                log.warning("/mcp refused a request without a live run token (check AUTOCO_MCP_URL)")
                await JSONResponse({"detail": "인증되지 않은 요청이에요."}, status_code=401)(scope, receive, send)
                return
        await self.app(scope, receive, send)


def build_mcp(request_approval: RequestApproval, tokens: RunTokens) -> tuple[MCPServer, ASGIApp]:
    """Returns the server (its session manager must run in the app lifespan) and the ASGI app to route at PATH."""
    server = MCPServer(SERVER_NAME)

    # structured_output=False: claude rejects a result that also carries structuredContent ("invalid result")
    @server.tool(name=TOOL_NAME, description="auco-company: ask the owner for permission.", structured_output=False)
    async def approve(tool_name: str, input: dict[str, Any], ctx: Context, tool_use_id: Optional[str] = None) -> str:  # noqa: A002 (the CLI names it `input`)
        request = ctx.request_context.request
        token = bearer(request.headers) if request is not None else None
        task_id = tokens.task_of(token) if token else None
        if task_id is None:  # revoked between the HTTP check and here: the run is over
            return answer(False, input, "업무가 끝나 승인할 수 없어요.")
        verdict = await request_approval(task_id, str(tool_name), input if isinstance(input, dict) else {})
        return answer(verdict.allow, input, verdict.message)

    # host 127.0.0.1 keeps the SDK's DNS-rebinding protection on (only localhost Host/Origin headers pass)
    app = server.streamable_http_app(streamable_http_path=PATH, json_response=True, stateless_http=True)
    return server, _RequireRunToken(app, tokens)
