"""HTTP helpers shared by every context's interface layer."""

import asyncio
from collections.abc import Awaitable
from contextlib import suppress
from typing import TypeVar

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ..domain import Conflict, DomainError, Invalid, NotFound, Unavailable

T = TypeVar("T")


async def unless_disconnected(request: Request, work: Awaitable[T], stopped: str) -> T:
    """Run `work` (an ✨ AI draft), but stop it, and so its claude process, when the browser goes away: the draft is
    unwanted then. `stopped` is the Conflict message nobody will see."""
    job = asyncio.ensure_future(work)
    try:
        while True:
            done, _ = await asyncio.wait({job}, timeout=0.1)
            if done:
                return job.result()
            if await request.is_disconnected():
                raise Conflict(stopped)
    finally:
        if not job.done():
            job.cancel()
            with suppress(asyncio.CancelledError):
                await job


_STATUS = {NotFound: 404, Conflict: 409, Invalid: 400, Unavailable: 503}


def register_error_handlers(app: FastAPI) -> None:
    """The single place where domain errors become HTTP responses."""

    @app.exception_handler(DomainError)
    async def _domain_error(_: Request, exc: DomainError) -> JSONResponse:
        status = next((code for cls, code in _STATUS.items() if isinstance(exc, cls)), 400)
        return JSONResponse({"detail": exc.message}, status_code=status)
