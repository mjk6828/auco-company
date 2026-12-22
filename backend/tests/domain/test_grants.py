"""🔑 단계 허락: the app's bundles, what fits them, what may be stored, and how a step keeps (or loses) them."""

import pytest

from app.shared.domain import Invalid
from app.work.domain import grants
from app.work.domain.approval import is_risky
from app.work.domain.workflow import AUTO_OFF_GRANTS, STEP_GONE, Edge, Node, PublishTarget, Workflow
from app.work.domain.workflow_run import WorkflowRun


def test_the_bundles_are_the_three_in_the_doc():
    assert [k.key for k in grants.KINDS] == ["@git-look", "@git-save", "@mkdir"]
    save = grants.kind("@git-save")
    assert save is not None and set(grants.kind("@git-look").rules) <= set(save.rules)  # type: ignore[union-attr]
    assert "Bash(git add:*)" in save.rules and grants.kind("@mkdir").rules == ("Bash(mkdir:*)",)  # type: ignore[union-attr]
    assert grants.label("@mkdir") == "📁 폴더 만들기" and grants.label("WebSearch") is None


@pytest.mark.parametrize("rule", [r for k in grants.KINDS for r in k.rules])
def test_no_bundle_rule_is_risky_or_pushes(rule: str):
    inner = rule[len("Bash(") : -1].removesuffix(":*")
    assert rule.startswith("Bash(") and not is_risky(inner) and "push" not in rule
    for word in ("reset", "clean", "rebase", "stash", "rm", "npm", "make", "git switch:", "git branch:"):
        assert word not in inner.split() and not rule.startswith(f"Bash({word}")


def test_expand_unrolls_bundles_once_and_keeps_rules():
    out = grants.expand(["@git-look", "@git-save", "Bash(npm test)", "Bash(git status)"])
    assert out.count("Bash(git status)") == 1 and out[-1] == "Bash(npm test)"
    assert "Bash(git commit -m:*)" in out


@pytest.mark.parametrize(
    ("command", "kind"),
    [
        ("git status", "@git-look"),
        ("git diff --stat", "@git-look"),
        ("git branch --show-current", "@git-look"),
        ("git add docs/a.md", "@git-save"),
        ("git switch -c auco/fake8", "@git-save"),
        ('git commit -m "글 추가, 마무리"', "@git-save"),  # commas are fine: nothing is saved as a rule
        ("mkdir -p docs/2026", "@mkdir"),
        ("git switch main", None),  # may drop changes
        ("git branch -D x", None),
        ("git push origin auco/x", None),
        ("git addx", None),  # whole words only
        ("git add a && git commit -m x", None),  # chained
        ("mkdir a; rm -rf b", None),
        ("git commit -m $(cat msg)", None),
        ('git commit -m "rm old"', None),  # risky-looking: never
        ("git log > out.txt", None),
        ("npm test", None),
        ("git add a\nrm b", None),
    ],
)
def test_kind_of_only_fits_one_plain_command(command: str, kind: str | None):
    assert grants.kind_of(command) == kind


def test_covers_matches_exact_rules_and_bundle_prefixes():
    rules = grants.expand(["@git-save", "Bash(npm test)", "WebFetch(domain:docs.python.org)"])
    assert grants.covers(rules, "Bash(npm test)", "Bash", "npm test")
    assert grants.covers(rules, None, "Bash", 'git commit -m "a, b"')
    assert not grants.covers(rules, "Bash(npm test -- -x)", "Bash", "npm test -- -x")
    assert not grants.covers(rules, None, "Bash", "git add a && git push")
    assert grants.covers(rules, "WebFetch(domain:docs.python.org)", "WebFetch")
    assert not grants.covers(rules, None, "WebFetch")
    assert grants.step_grant("Bash", "Bash(git add a)", "git add a") == "@git-save"
    assert grants.step_grant("Bash", "Bash(npm test)", "npm test") == "Bash(npm test)"
    assert grants.step_grant("Bash", None, "a && b") is None


@pytest.mark.parametrize(
    "good", ["@git-save", "WebSearch", "Bash(npm test)", "WebFetch(domain:docs.python.org)", "Bash(git status)"]
)
def test_stored_grants_are_bundles_or_rules_an_approval_card_makes(good: str):
    assert grants.check(good) == good


@pytest.mark.parametrize(
    "bad",
    [
        "@sudo",
        "Bash(git push:*)",
        "Bash(npm run:*)",
        "Bash(*)",
        "Bash",
        "Bash(rm -rf x)",
        "Bash( npm test)",
        "Bash(a && b)",
        "WebFetch(domain:localhost)",
        "WebFetch(domain:Docs.python.org)",
        "WebFetch",
        "Edit",
        "",
        "mcp__x",
    ],
)
def test_anything_else_is_refused(bad: str):
    with pytest.raises(Invalid):
        grants.check(bad)


def test_a_step_has_at_most_twelve_and_each_once():
    many = [f"Bash(echo {i})" for i in range(13)]
    with pytest.raises(Invalid, match="12개"):
        Node.of("a", 1, "일", grants=many)
    assert Node.of("a", 1, "일", grants=["@mkdir", "@mkdir", "WebSearch"]).grants == ("@mkdir", "WebSearch")
    with pytest.raises(Invalid):
        Node.of("a", 1, "일", grants=["Bash(git push:*)"])


def _wf(*nodes: Node) -> Workflow:
    wf = Workflow.create(1, "레시피", nodes, [Edge(nodes[0].id, n.id) for n in nodes[1:]])
    wf.id = 3
    return wf


def _auto(wf: Workflow) -> None:
    wf.present(publish_to=PublishTarget.of("github_pr", "이름"), publish_stage="confirm")
    wf.turn_auto_on(True)


def test_a_new_employee_on_a_step_does_not_inherit_its_grants():
    wf = _wf(Node.of("a", 1, "{이름} 일", grants=["@git-save"]), Node.of("b", 2, "일", grants=["@mkdir"]))
    # sent unchanged with a new employee → dropped; the other step keeps its own
    wf.edit("레시피", [Node.of("a", 5, "{이름} 일", grants=["@git-save"]), wf.nodes[1]], wf.edges)
    assert [n.grants for n in wf.nodes] == [(), ("@mkdir",)]
    # picked anew in the same save → kept
    wf.edit("레시피", [Node.of("a", 6, "{이름} 일", grants=["@git-look"]), wf.nodes[1]], wf.edges)
    assert wf.nodes[0].grants == ("@git-look",)


def test_changing_grants_takes_auto_publishing_back_to_confirm():
    wf = _wf(Node.of("a", 1, "{이름} 일"))
    _auto(wf)
    wf.edit("레시피", [Node.of("a", 1, "{이름} 일", x=40)], ())  # moving a step is no change
    assert wf.publish_stage == "auto"
    wf.edit("레시피", [Node.of("a", 1, "{이름} 일", grants=["@mkdir"])], ())
    assert wf.publish_stage == "confirm"


def test_granting_from_an_approval_adds_once_and_bumps_the_version():
    wf = _wf(Node.of("a", 1, "{이름} 일"), Node.of("b", 2, "일"))
    _auto(wf)
    version = wf.version
    assert wf.grant("b", "@git-save") and wf.nodes[1].grants == ("@git-save",)
    assert wf.version > version and (wf.publish_stage, wf.auto_off_reason) == ("confirm", AUTO_OFF_GRANTS)
    version = wf.version
    assert not wf.grant("b", "@git-save") and wf.version == version
    with pytest.raises(Invalid, match=STEP_GONE):
        wf.grant("zz", "@mkdir")
    with pytest.raises(Invalid):
        wf.grant("a", "Bash(git push:*)")


def test_a_run_copies_grants_and_takes_more_only_through_grant():
    wf = _wf(Node.of("a", 1, "{이름} 일", grants=["@mkdir"]), Node.of("b", 2, "일"))
    run = WorkflowRun.start(wf, {"이름": "x"}, {1, 2})
    assert run.node("a").grants == ("@mkdir",)
    wf.grant("b", "WebSearch")
    assert run.node("b").grants == ()
    version = run.version
    assert run.grant("b", "WebSearch") and run.node("b").grants == ("WebSearch",) and run.version == version + 1


def test_someone_leaving_takes_their_steps_grants_with_them():
    wf = _wf(Node.of("a", 1, "일", grants=["@mkdir"]), Node.of("b", 2, "일", grants=["@mkdir"]))
    wf.forget(1)
    assert [(n.employee_id, n.grants) for n in wf.nodes] == [(None, ()), (2, ("@mkdir",))]
