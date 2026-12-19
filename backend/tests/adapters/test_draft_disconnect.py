"""The draft endpoint stops the claude run when the browser goes away (`unless_disconnected`)."""

import asyncio

import pytest

from app.shared.domain import Conflict, Invalid
from app.shared.interface.http import unless_disconnected


class _Request:
    def __init__(self) -> None:
        self.gone = False

    async def is_disconnected(self) -> bool:
        return self.gone


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.mark.anyio
async def test_disconnect_cancels_the_work(anyio_backend):
    req, started, stopped = _Request(), asyncio.Event(), asyncio.Event()

    async def work() -> str:
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            stopped.set()
        return "never"

    call = asyncio.ensure_future(unless_disconnected(req, work(), "멈춤"))  # type: ignore[arg-type]
    await started.wait()
    req.gone = True
    with pytest.raises(Conflict):
        await call
    assert stopped.is_set()


@pytest.mark.anyio
async def test_results_and_errors_pass_through(anyio_backend):
    async def ok() -> str:
        return "draft"

    async def bad() -> str:
        raise Invalid("직무 이름을 입력해 주세요.")

    assert await unless_disconnected(_Request(), ok(), "멈춤") == "draft"  # type: ignore[arg-type]
    with pytest.raises(Invalid):
        await unless_disconnected(_Request(), bad(), "멈춤")  # type: ignore[arg-type]
