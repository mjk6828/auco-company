"""🔑 단계 허락: the app's bundles, what fits them, what may be stored, and how a step keeps (or loses) them."""

import pytest

from app.shared.domain import Invalid
from app.work.domain import grants
from app.work.domain.workflow import AUTO_OFF_GRANTS, STEP_GONE, Edge, Node, PublishTarget, Workflow
from app.work.domain.workflow_run import WorkflowRun


def test_the_bundles_are_the_ones_in_the_docs():
    keys = ["@git-look", "@git-save", "@mkdir", "@web-gov", "@web-found", "@look-files"]
    assert [k.key for k in grants.KINDS] == keys and set(grants.FOR_ALL_STEPS) == set(keys[3:])
    save = grants.kind("@git-save")
    assert save is not None and set(grants.kind("@git-look").examples) <= set(save.examples)  # type: ignore[union-attr]
    assert "git add <파일>" in save.examples and grants.kind("@mkdir").examples == ("mkdir -p <폴더>",)  # type: ignore[union-attr]
    assert grants.label("@mkdir") == "📁 폴더 만들기" and grants.label("WebSearch") is None


def test_bundles_never_become_claude_rules():
    """A prefix rule (`Bash(git diff:*)`) would let claude itself allow `git diff --output=x`: only exact rules go."""
    out = grants.cli_rules([*(k.key for k in grants.KINDS), "Bash(npm test)", "WebSearch", "Bash(npm test)"])
    assert out == ("Bash(npm test)", "WebSearch")


@pytest.mark.parametrize(
    ("command", "kind"),
    [
        ("git status", "@git-look"),
        ("git status -s --branch", "@git-look"),
        ("git diff --stat", "@git-look"),
        ("git diff --cached -- docs/a.md", "@git-look"),
        ("git log --oneline -n 5", "@git-look"),
        ("git log -3 main..HEAD", "@git-look"),
        ("git show HEAD~1 --stat", "@git-look"),
        ("git branch --show-current", "@git-look"),
        ("  git status  ", "@git-look"),
        ("git add docs/a.md", "@git-save"),
        ("git add -- docs/a.md 글.md", "@git-save"),
        ("git add .", "@git-save"),
        ("git switch -c auco/fake8", "@git-save"),
        ("git checkout -b auco/x", "@git-save"),
        ('git commit -m "글 추가, 마무리"', "@git-save"),  # commas are fine: nothing is saved as a rule
        ('git commit -m "fix(work): 정리" -m "둘째 줄"', "@git-save"),  # parentheses inside quotes
        ("git commit -m 'push notification fix'", "@git-save"),  # words in the message are just words
        ('git commit -m "rm old, exec, env, clean up"', "@git-save"),
        ("git switch -c auco/clean-up", "@git-save"),
        ("git switch -c auco/env-setup", "@git-save"),
        ("git switch -c auco/exec-notes", "@git-save"),
        ("git checkout -b auco/push-docs", "@git-save"),
        ("mkdir -p docs/2026", "@mkdir"),
        ("mkdir a b/c", "@mkdir"),
    ],
)
def test_kind_of_fits_the_bundles_grammar(command: str, kind: str):
    assert grants.kind_of(command) == kind


@pytest.mark.parametrize(
    "command",
    [
        # chaining, background, pipes, redirects, substitution, escapes
        "git add a & touch b",
        "git add a &",
        "git add a && git commit -m x",
        "git add a; rm -rf b",
        "mkdir a; rm -rf b",
        "git log | head",
        "git log > out.txt",
        "git diff < x",
        "git commit -m $(cat msg)",
        'git commit -m "costs $5"',
        "git commit -m `id`",
        'git commit -m "a\\nb"',
        'git commit -m "wow!"',
        "git add a\nrm b",
        # flags that write, drop work or reach past the folder
        "git diff --output=x.txt",
        "git diff --output x.txt",
        "git log -O order.txt",
        "git diff --ext-diff",
        "git log --textconv",
        "git log --exec=x",
        "git log -p",
        "git status --ignored -u",
        "git status docs",
        "git switch -c x -f",
        "git switch -c x --discard-changes",
        "git switch -f -c x",
        "git checkout -b x HEAD~3",
        "git checkout -b -x",
        "git switch -c ../x",
        "git switch -c a..b",
        "git switch -c 'a b'",
        "git switch main",
        "git checkout main",
        "git branch -D x",
        "git branch",
        "git commit --amend",
        "git commit --amend -m x",
        "git commit -m x --amend",
        "git commit -F msg.txt",
        "git commit -c HEAD",
        "git commit -am x",
        "git commit -m",
        "git commit",
        "git commit -m x file.md",
        "git commit -m --amend",
        "git add -f .env",
        "git add --force .env",
        "git add -A",
        "git add",
        "git add --",
        "git add ../x",
        "git add docs/../../x",
        "git add /etc/passwd",
        "git add ~/x",
        "git add docs/~x",
        "git add '-f'",
        "git add :/",
        "git add *",
        "git add {a,b}",
        "git diff /etc/passwd x",
        "git diff ../other",
        "git -C /tmp status",
        "GIT_DIR=x git status",
        "git push origin auco/x",
        "git addx",
        "mkdir /abs",
        "mkdir ../x",
        "mkdir ~/x",
        "mkdir -m 777 x",
        "mkdir",
        "mkdir -p",
        "mkdir a -p",
        "npm test",
        'git commit -m "unclosed',
        "git status #",
        "git status (x)",
        "git commit -m " + "x" * 1000,
    ],
)
def test_nothing_else_fits_a_bundle(command: str):
    assert grants.kind_of(command) is None
    assert not grants.covers(["@git-look", "@git-save", "@mkdir"], None, "Bash", command)


def test_covers_matches_exact_rules_and_bundle_grammar():
    granted = ["@git-save", "Bash(npm test)", "WebFetch(domain:docs.python.org)"]
    assert grants.covers(granted, "Bash(npm test)", "Bash", "npm test")
    assert grants.covers(granted, None, "Bash", 'git commit -m "a, b"')
    assert not grants.covers(granted, "Bash(npm test -- -x)", "Bash", "npm test -- -x")
    assert not grants.covers(granted, None, "Bash", "git add a && git push")
    assert not grants.covers(["@mkdir"], None, "Bash", "git add a")  # only the bundles the step has
    assert not grants.covers(["@git-save"], "@git-save", "Bash", "anything")  # a bundle key is not a request's rule
    assert grants.covers(granted, "WebFetch(domain:docs.python.org)", "WebFetch")
    assert not grants.covers(granted, None, "WebFetch")
    assert grants.step_grant("Bash", "Bash(git add a)", "git add a") == "@git-save"
    assert grants.step_grant("Bash", "Bash(npm test)", "npm test") == "Bash(npm test)"
    assert grants.step_grant("Bash", None, "a && b") is None
    assert grants.step_grant("Bash", "Bash(git add -f .env)", "git add -f .env") == "Bash(git add -f .env)"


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


def test_a_step_has_a_limit_and_each_once():
    many = [f"Bash(echo {i})" for i in range(grants.MAX_GRANTS + 1)]
    assert len(Node.of("a", 1, "일", grants=many[:-1]).grants) == grants.MAX_GRANTS
    with pytest.raises(Invalid, match="1000개"):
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


def test_the_same_grants_in_another_order_are_still_dropped_for_a_new_employee():
    wf = _wf(Node.of("a", 1, "일", grants=["@git-save", "@mkdir"]))
    wf.edit("레시피", [Node.of("a", 2, "일", grants=["@mkdir", "@git-save"])], ())
    assert wf.nodes[0].grants == ()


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


def test_a_folders_git_that_runs_a_program_of_its_own_is_spotted():
    from app.work.domain.grants import git_runs_code, is_git_command

    plain = '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = https://x/y.git\n'
    assert not git_runs_code(plain, ["pre-commit.sample", "pre-push.sample"])
    assert git_runs_code(plain, ["pre-commit"])
    for bad in (
        "[core]\n\tfsmonitor = ./x",
        "[core]\n\thooksPath = .husky/_",
        "[core]\n\tpager = ./p",
        '[diff "md"]\n\ttextconv = ./t',
        '[filter "lfs"]\n\tclean = git-lfs clean',
        "[alias]\n\tst = !sh x",
        "[include]\n\tpath = ../other",
        '[includeIf "gitdir:~/"]\n\tpath = x',
        '[merge "x"]\n\tdriver = ./m %A',
        "[diff]\n\texternal = ./d",
        "[gpg]\n\tprogram = ./g",
    ):
        assert git_runs_code(plain + bad, []), bad
    assert is_git_command("git status") and not is_git_command("mkdir git") and not is_git_command(None)
