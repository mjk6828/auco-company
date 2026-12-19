"""HTTP helpers shared by every context's interface layer."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ..domain import Conflict, DomainError, Invalid, NotFound, Unavailable

_STATUS = {NotFound: 404, Conflict: 409, Invalid: 400, Unavailable: 503}


def register_error_handlers(app: FastAPI) -> None:
    """The single place where domain errors become HTTP responses."""

    @app.exception_handler(DomainError)
    async def _domain_error(_: Request, exc: DomainError) -> JSONResponse:
        status = next((code for cls, code in _STATUS.items() if isinstance(exc, cls)), 400)
        return JSONResponse({"detail": exc.message}, status_code=status)
