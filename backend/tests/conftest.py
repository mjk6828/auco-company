from __future__ import annotations

import atexit
import os
import shutil
import tempfile
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

# Importing app.main also builds the uvicorn `app` from the environment. Point it at a throwaway folder and a
# claude (and gh) that do not exist, so tests can never touch backend/data or start the real CLIs.
_IMPORT_DATA_DIR = tempfile.mkdtemp(prefix="auco-test-")
atexit.register(shutil.rmtree, _IMPORT_DATA_DIR, ignore_errors=True)
NO_CLAUDE = "/nonexistent/claude"
os.environ["AUTOCO_DATA_DIR"] = _IMPORT_DATA_DIR
os.environ["AUTOCO_CLAUDE_BIN"] = NO_CLAUDE
os.environ["AUTOCO_CLAUDE_HOME"] = os.path.join(_IMPORT_DATA_DIR, "no-claude-home")
os.environ["AUTOCO_GH_BIN"] = "/nonexistent/gh"  # 🐙 never the real GitHub

from fastapi.testclient import TestClient  # noqa: E402

from app.main import create_app  # noqa: E402
from app.settings import Settings  # noqa: E402

from .fakes import FakeFetcher, FakeRunner, FakeTracker  # noqa: E402


def make_app(data_dir: Path, runner: FakeRunner, claude_home: Path | None = None, fetcher=None, tracker=None):  # type: ignore[no-untyped-def]
    """The only way tests build an app: always a temp data folder, always a fake runner, never a real claude,
    never the real ~/.claude (skills are copied from `claude_home`, a temp folder), never the internet and never
    the real GitHub (`tracker`)."""
    home = claude_home or data_dir.parent / "claude-home"
    settings = Settings(data_dir=data_dir, claude_bin=NO_CLAUDE, claude_home=home, schedule_tick_s=0)
    return create_app(
        settings, runner=runner, skill_fetcher=fetcher or FakeFetcher(), tracker=tracker or FakeTracker(repo=None)
    )


def wait_until(check: Callable[[], bool], what: str, timeout: float = 5.0) -> None:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.02)
    raise AssertionError(f"timed out waiting for: {what}")


class Api:
    """Thin helper over TestClient: JSON in, JSON out, and waiting for background work."""

    def __init__(self, client: TestClient, runner: FakeRunner, workdir: Path) -> None:
        self.c, self.runner, self.workdir = client, runner, workdir

    def call(self, method: str, path: str, expect: int = 200, **kw: Any) -> Any:
        r = self.c.request(method, path, **kw)
        assert r.status_code == expect, (r.status_code, r.text)
        return r.json() if r.content else None

    def office(self, name: str = "팀") -> dict:
        return self.call("POST", "/api/offices", 201, json={"name": name, "workdir": str(self.workdir)})

    def hire(self, office_id: int, name: str = "토리", **kw: Any) -> dict:
        body = {"name": name, "role": "개발자", "model": "haiku", **kw}
        return self.call("POST", f"/api/offices/{office_id}/employees", 201, json=body)

    def order(self, employee_id: int, prompt: str = "일해줘", **kw: Any) -> dict:
        return self.call("POST", f"/api/employees/{employee_id}/tasks", 201, json={"prompt": prompt, **kw})

    def task(self, employee_id: int, task_id: int) -> dict:
        return next(t for t in self.call("GET", f"/api/employees/{employee_id}/tasks") if t["id"] == task_id)

    def employee(self, office_id: int, employee_id: int) -> dict:
        return next(e for e in self.call("GET", f"/api/offices/{office_id}/employees") if e["id"] == employee_id)

    def logs(self, task_id: int) -> list[str]:
        return [e["summary"] for e in self.call("GET", f"/api/tasks/{task_id}/events")]

    def wait(self, check: Callable[[], bool], what: str, timeout: float = 5.0) -> None:
        wait_until(check, what, timeout)

    def wait_status(self, employee_id: int, task_id: int, status: str) -> dict:
        self.wait(lambda: self.task(employee_id, task_id)["status"] == status, f"task {task_id} → {status}")
        return self.task(employee_id, task_id)

    def release(self, task_id: int) -> None:
        """Let a held fake run finish. asyncio.Event is not thread-safe: set it on the app's event loop."""
        portal = self.c.portal
        assert portal is not None
        portal.call(self.runner.release, task_id)

    def wait_running(self, task_id: int) -> None:
        self.wait(lambda: task_id in self.runner.running(), f"task {task_id} running in the fake")


@pytest.fixture
def workdir(tmp_path: Path) -> Path:
    d = tmp_path / "work"
    d.mkdir()
    return d


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    return tmp_path / "data"


@pytest.fixture
def runner() -> FakeRunner:
    return FakeRunner()


@pytest.fixture
def fetcher() -> FakeFetcher:
    return FakeFetcher()


@pytest.fixture
def tracker() -> FakeTracker:
    return FakeTracker()


@pytest.fixture
def api(data_dir: Path, workdir: Path, runner: FakeRunner, fetcher: FakeFetcher, tracker: FakeTracker) -> Iterator[Api]:
    with TestClient(
        make_app(data_dir, runner, fetcher=fetcher, tracker=tracker)
    ) as client:  # runs the lifespan: migrations, recovery, queue
        yield Api(client, runner, workdir)
