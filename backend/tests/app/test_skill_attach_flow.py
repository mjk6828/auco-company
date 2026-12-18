"""Skills on employees: only reviewed ones attach, runs get exactly the reviewed files, removal detaches."""

from __future__ import annotations

import os
from pathlib import Path

from ..adapters.test_skill_files import skill_dir


def _library(api, tmp_path: Path, *names: str, approve: bool = True) -> dict[str, int]:
    home = tmp_path / "claude-home"
    for n in names:
        skill_dir(home / "skills" / n, n)
    added = api.call("POST", "/api/skills/import-local", json={"keys": [f"user/{n}" for n in names]})["added"]
    ids = {s["slug"]: s["id"] for s in added}
    if approve:
        for i in ids.values():
            api.call("POST", f"/api/skills/{i}/approve")
    return ids


def test_only_reviewed_skills_attach(api, tmp_path: Path):
    ids = _library(api, tmp_path, "prd")
    waiting = _library(api, tmp_path, "draft", approve=False)
    o = api.office()
    e = api.hire(o["id"], skills=[ids["prd"]])
    assert e["skills"] == [ids["prd"]]
    api.call("PATCH", f"/api/employees/{e['id']}", 400, json={"skills": [waiting["draft"]]})
    api.call("PATCH", f"/api/employees/{e['id']}", 400, json={"skills": [999]})
    api.call(
        "POST", f"/api/offices/{o['id']}/employees", 400, json={"name": "x", "role": "QA", "skills": [waiting["draft"]]}
    )
    many = _library(api, tmp_path, *(f"s{i}" for i in range(9)))
    api.call("PATCH", f"/api/employees/{e['id']}", 400, json={"skills": list(many.values())})
    # turning a skill off keeps it attached (it is simply left out of runs)
    api.call("POST", f"/api/skills/{ids['prd']}/disable")
    assert api.call("PATCH", f"/api/employees/{e['id']}", json={"skills": [ids["prd"]], "name": "토리2"})["skills"] == [
        ids["prd"]
    ]


def test_a_run_gets_the_reviewed_skills(api, runner, tmp_path: Path):
    ids = _library(api, tmp_path, "prd", "story")
    o = api.office()
    e = api.hire(o["id"], skills=[ids["prd"], ids["story"]])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    req = runner.requests[-1]
    assert [m.slug for m in req.skills] == ["prd", "story"]
    assert all(Path(m.folder, "SKILL.md").is_file() for m in req.skills)
    assert "Your skills: auco-skills:prd, auco-skills:story." in req.system_prompt


def test_off_or_changed_skills_are_left_out_with_a_note(api, runner, tmp_path: Path, data_dir: Path):
    ids = _library(api, tmp_path, "prd", "story", "lens")
    o = api.office()
    e = api.hire(o["id"], skills=list(ids.values()))
    api.call("POST", f"/api/skills/{ids['story']}/disable")
    lens = api.call("GET", f"/api/skills/{ids['lens']}")["skill"]
    f = data_dir / "skills" / str(ids["lens"]) / lens["content_hash"][:12] / "SKILL.md"
    os.chmod(f, 0o644)
    f.write_text("tampered")
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    assert [m.slug for m in runner.requests[-1].skills] == ["prd"]
    logs = api.logs(t["id"])
    assert "💤 꺼 둔 스킬은 빼고 일해요: story" in logs
    assert "⚠️ 보관함의 스킬 파일이 바뀌어 빼고 일해요: lens" in logs
    assert "auco-skills:story" not in runner.requests[-1].system_prompt


def test_removing_a_skill_detaches_it(api, tmp_path: Path):
    ids = _library(api, tmp_path, "prd", "story")
    o = api.office()
    e = api.hire(o["id"], skills=[ids["prd"], ids["story"]])
    api.call("DELETE", f"/api/skills/{ids['prd']}", 204)
    assert api.employee(o["id"], e["id"])["skills"] == [ids["story"]]


def test_no_skills_no_prompt_line(api, runner):
    o = api.office()
    e = api.hire(o["id"])
    t = api.order(e["id"])
    api.wait_status(e["id"], t["id"], "done")
    assert runner.requests[-1].skills == () and "Your skills" not in runner.requests[-1].system_prompt
