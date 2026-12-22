"""🔑 단계 허락: saved with a recipe step (only bundles and checked rules), kept by an editor that leaves them out,
dropped for a new employee, never touched by ✨·💬 drafts."""

from __future__ import annotations

from tests.fakes import FakeRunner

from ..conftest import Api
from .test_workflow_draft_flow import current, drawing, revised
from .test_workflow_flow import node, save, setup


def test_grant_kinds_are_listed(api: Api):
    kinds = api.call("GET", "/api/grant-kinds")
    assert [k["key"] for k in kinds] == ["@git-look", "@git-save", "@mkdir"]
    assert kinds[1]["label"] == "📝 git 새 브랜치에 기록" and "Bash(git add:*)" in kinds[1]["rules"]
    assert all(k["about"] for k in kinds)


def test_grants_are_saved_checked_and_kept_when_left_out(api: Api):
    office, people = setup(api, 2)
    a, b = people
    body = {
        "title": "기록",
        "nodes": [node("n1", a, grants=["@git-save", "Bash(npm test)"]), node("n2", b)],
        "edges": [{"source": "n1", "target": "n2"}],
    }
    wf = save(api, office, body)
    assert [n["grants"] for n in wf["nodes"]] == [["@git-save", "Bash(npm test)"], []]
    bad = {**body, "nodes": [node("n1", a, grants=["Bash(git push:*)"]), node("n2", b)]}
    assert "묶음" in save(api, office, bad, 400)["detail"]

    # an editor that leaves grants out keeps them; [] clears
    plain = {**body, "nodes": [node("n1", a), node("n2", b)], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=plain)
    assert wf["nodes"][0]["grants"] == ["@git-save", "Bash(npm test)"]
    cleared = {**plain, "nodes": [node("n1", a, grants=[]), node("n2", b, grants=["@mkdir"])], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=cleared)
    assert [n["grants"] for n in wf["nodes"]] == [[], ["@mkdir"]]
    # a new employee on n2: its grants go
    swapped = {**plain, "nodes": [node("n1", a), node("n2", a)], "version": wf["version"]}
    wf = api.call("PUT", f"/api/workflows/{wf['id']}", json=swapped)
    assert wf["nodes"][1]["grants"] == []
    assert api.call("GET", f"/api/workflows/{wf['id']}")["nodes"][1]["grants"] == []


def test_drafts_never_see_or_set_grants(api: Api, runner: FakeRunner):
    office, people = setup(api, 2)
    drawing(runner, revised(people))
    now = current(people)
    now["nodes"][0]["grants"] = ["@git-save", "Bash(echo SECRET-GRANT)"]
    d = api.call("POST", f"/api/offices/{office['id']}/workflows/draft", json={"ask": "짧게", "current": now})
    assert all("grants" not in n for n in d["nodes"])
    req = runner.requests[-1]
    assert "@git-save" not in req.prompt and "SECRET-GRANT" not in req.prompt and not req.allowed_tools
