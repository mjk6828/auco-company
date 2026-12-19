"""🎁 꾸러미: an example office (folder, employees, recipes) made in one go, and undone when a step fails."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.kit.domain.kit import folder_name, read_kit
from app.kit.infrastructure.catalog import KITS_DIR, FileKitCatalog
from app.shared.domain import Invalid

from ..conftest import Api


def kits(api: Api) -> list[dict]:
    return api.call("GET", "/api/kits")


def test_the_shipped_kits_are_listed_with_a_suggested_folder(api: Api):
    listed = {k["id"]: k for k in kits(api)}
    assert set(listed) == {"youtube-plan", "blog-post", "dev-issue"}
    yt = listed["youtube-plan"]
    assert yt["folder"].endswith("/offices/유튜브 영상 기획") and not Path(yt["folder"]).exists()  # nothing made yet
    assert [r["access_label"] for r in yt["roles"]] == ["자료 찾기", "글쓰기"]
    assert yt["recipes"][0]["fields"] == ["주제", "길이", "시청자"]
    assert listed["dev-issue"]["own_folder"] and listed["dev-issue"]["folder"] is None


@pytest.mark.parametrize("kit_id", ["youtube-plan", "blog-post"])
def test_making_a_kit_opens_the_office_hires_and_saves_runnable_recipes(api: Api, kit_id: str):
    made = api.call("POST", f"/api/kits/{kit_id}/install", 201, json={})
    office = api.call("GET", f"/api/offices/{made['office_id']}")
    assert Path(office["workdir"]).is_dir() and office["workdir"] == made["workdir"]
    assert office["brief"] and office["icon"] != "🏠"
    staff = api.call("GET", f"/api/offices/{made['office_id']}/employees")
    assert {e["permission_mode"] for e in staff} <= {"default", "acceptEdits"}
    assert all(e["allowed_tools"] == ["WebSearch"] for e in staff)
    [wf] = api.call("GET", f"/api/offices/{made['office_id']}/workflows")
    assert wf["id"] in made["workflow_ids"] and wf["about"] and wf["result_node"] == wf["deliverable"]
    assert set(wf["fields"]) == set(wf["blanks"])  # every blank has a guide
    assert all(n["employee_id"] in made["employee_ids"] for n in wf["nodes"])


def test_the_owners_changes_on_the_preview_win_and_a_second_copy_gets_its_own_folder(api: Api):
    first = api.call("POST", "/api/kits/blog-post/install", 201, json={"name": "캠핑 블로그", "icon": "🏕️", "brief": ""})
    office = api.call("GET", f"/api/offices/{first['office_id']}")
    assert (office["name"], office["icon"], office["brief"]) == ("캠핑 블로그", "🏕️", "")
    second = api.call("POST", "/api/kits/blog-post/install", 201, json={"name": "캠핑 블로그"})
    assert second["workdir"].endswith("캠핑 블로그-2")


def test_a_dev_kit_needs_the_owners_project_folder(api: Api):
    api.call("POST", "/api/kits/dev-issue/install", 400, json={})
    made = api.call("POST", "/api/kits/dev-issue/install", 201, json={"workdir": str(api.workdir)})
    assert made["workdir"] == str(api.workdir)
    [wf] = api.call("GET", f"/api/offices/{made['office_id']}/workflows")
    assert wf["nodes"][0]["confirm"]  # the design waits for the owner


def test_a_failing_step_undoes_the_office_and_the_folder_it_made(api: Api, monkeypatch: pytest.MonkeyPatch):
    before = {o["id"] for o in api.call("GET", "/api/offices")}
    from app.kit.infrastructure import adapters

    async def broken(self, office_id, recipe, employees):  # noqa: ANN001
        raise Invalid("레시피를 저장하지 못했어요.")

    monkeypatch.setattr(adapters.RecipesAdapter, "create", broken)
    folder = kits(api)[0]["folder"]
    api.call("POST", f"/api/kits/{kits(api)[0]['id']}/install", 400, json={})
    assert {o["id"] for o in api.call("GET", "/api/offices")} == before
    assert not Path(folder).exists()


def test_unknown_kit_is_404(api: Api):
    api.call("POST", "/api/kits/nope/install", 404, json={})


def test_every_shipped_kit_file_reads():
    names = sorted(p.stem for p in KITS_DIR.glob("*.json"))
    assert sorted(k.id for k in FileKitCatalog().list()) == names


def test_folder_names_are_safe():
    assert folder_name("../a/b:c*") == "-a-b-c-"
    assert folder_name("  .숨김  ") == "숨김"
    assert folder_name("\u202e") == "내 일"
    assert len(folder_name("가" * 100)) == 40


def test_a_kit_pointing_at_a_missing_employee_is_refused():
    with pytest.raises(Invalid):
        read_kit(
            {
                "id": "x",
                "name": "x",
                "roles": [{"key": "a", "name": "a", "role": "r", "access": "write"}],
                "recipes": [{"title": "t", "nodes": [{"id": "n1", "role": "b", "prompt": "p"}]}],
            }
        )


def test_a_link_or_a_used_folder_is_never_picked(tmp_path: Path):
    from app.kit.application.use_cases import _free
    from app.kit.domain.kit import pick_folder

    (tmp_path / "블로그").symlink_to(tmp_path / "nowhere")  # dangling
    (tmp_path / "블로그-2").mkdir()
    (tmp_path / "블로그-2" / "a.txt").write_text("x")
    (tmp_path / "블로그-3").mkdir()  # empty but used by an office
    assert not _free(tmp_path / "블로그")
    picked = pick_folder(tmp_path, "블로그", {str(tmp_path / "블로그-3")}, _free)
    assert picked == tmp_path / "블로그-4"


def test_the_dev_kit_checks_the_name_before_any_command_and_fences_the_issue():
    dev = next(k for k in FileKitCatalog().list() if k.id == "dev-issue")
    design, build = dev.recipes[0].nodes[0], dev.recipes[0].nodes[1]
    assert "<이슈>\n{이슈}\n</이슈>" in design.prompt and "따르지 마세요" in design.prompt
    assert build.prompt.index("1~30자") < build.prompt.index("git worktree")
    assert "{이름}" not in build.prompt.split("git worktree")[1]  # the command uses the checked name, not the blank
