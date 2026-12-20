"""A fake `gh` CLI for adapter tests (run through a sh wrapper with the test's Python).

FAKE_GH_SCENARIO picks the answer: ok (default), empty, no_login, rate_limit, no_repo, no_issue, pull_request,
no_write, odd_url, junk, weird, huge, slow, crash; 📤 pr_exists, pr_exists_found, no_default. FAKE_GH_RECORD, if
set, is a file where argv, stdin and selected env go as JSON lines.
"""

import json
import os
import sys
import time

ISSUES = [
    {
        "number": 3,
        "title": "로그인 버그",
        "body": "재현 방법",
        "state": "OPEN",
        "labels": [{"name": "bug"}],
        "author": {"login": "kim"},
        "updatedAt": "2026-12-18T10:00:00Z",
    },
    {
        "number": 5,
        "title": "<b>결제</b>",
        "body": "본문",
        "state": "OPEN",
        "labels": [],
        "author": {"login": "lee"},
        "updatedAt": "2026-12-17T10:00:00Z",
    },
]

args = sys.argv[1:]
scenario = os.environ.get("FAKE_GH_SCENARIO", "ok")
record = os.environ.get("FAKE_GH_RECORD")
if record:
    stdin = "" if sys.stdin is None or sys.stdin.closed else sys.stdin.read()
    keep = ("GH_HOST", "GH_PROMPT_DISABLED", "GH_NO_UPDATE_NOTIFIER", "GH_PAGER")
    with open(record, "a") as f:
        f.write(json.dumps({"argv": args, "stdin": stdin, "env": {k: os.environ.get(k) for k in keep}}) + "\n")


def fail(message: str, code: int = 1) -> None:
    sys.stderr.write(message + "\n")
    sys.exit(code)


if scenario == "slow":
    time.sleep(30)
if scenario == "crash":
    fail("panic: something broke")
if args[:2] == ["auth", "status"]:
    if scenario == "no_login":
        fail("You are not logged into any GitHub hosts. To log in, run: gh auth login")
    print("github.com\n  ✓ Logged in to github.com account secret-name (keyring)")
    sys.exit(0)
if scenario == "no_login":
    fail("To get started with GitHub CLI, please run:  gh auth login")
if scenario == "rate_limit":
    fail("HTTP 403: API rate limit exceeded for user ID 1.")
if scenario == "no_repo":
    fail("GraphQL: Could not resolve to a Repository with the name 'o/r'. (repository)")
if args[:2] == ["issue", "list"]:
    if scenario == "junk":
        print("not json")
    elif scenario == "weird":
        print(json.dumps([{"number": "x"}, 7, {"number": 9, "title": None, "labels": "bug", "author": "z"}, *ISSUES]))
    elif scenario == "huge":
        print(json.dumps([{**ISSUES[0], "body": "가" * 100_000}]))
    elif scenario == "empty":
        print("[]")
    else:
        print(json.dumps(ISSUES))
    sys.exit(0)
if args[:2] == ["issue", "view"]:
    if scenario == "no_issue":
        fail("GraphQL: Could not resolve to an issue or pull request with the number of 99. (repository.issue)")
    if scenario == "pull_request":
        fail("#3 is a pull request")
    number = int(args[2])
    found = [i for i in ISSUES if i["number"] == number]
    if not found:
        fail(f"GraphQL: Could not resolve to an issue or pull request with the number of {number}.")
    print(json.dumps(found[0]))
    sys.exit(0)
if args[:2] == ["issue", "comment"]:
    if scenario == "no_write":
        fail("GraphQL: Resource not accessible by integration. You must have push access (addComment)")
    if scenario == "odd_url":
        print("https://evil.example/x")
        sys.exit(0)
    print(f"https://github.com/O/R/issues/{args[2]}#issuecomment-123456")
    sys.exit(0)
if args[:2] == ["issue", "close"]:
    if scenario == "no_write":
        fail("GraphQL: Resource not accessible by integration (closeIssue)")
    print(f"✓ Closed issue o/r#{args[2]} (제목)")
    sys.exit(0)
if args[:2] == ["repo", "view"]:  # 📤
    print(json.dumps({"defaultBranchRef": None if scenario == "no_default" else {"name": "main"}}))
    sys.exit(0)
if args[:1] == ["api"] and "/pulls?" in args[1]:
    print(
        json.dumps(
            [{"number": 7, "html_url": "https://github.com/o/r/pull/7"}] if scenario == "pr_exists_found" else []
        )
    )
    sys.exit(0)
if args[:1] == ["api"] and args[1].endswith("/pulls"):
    if scenario in ("pr_exists", "pr_exists_found"):
        fail('gh: Validation Failed (HTTP 422)\n{"message":"A pull request already exists for o:auco/x."}')
    if scenario == "no_write":
        fail("gh: Resource not accessible by integration (HTTP 403)")
    if scenario == "odd_url":
        print(json.dumps({"html_url": "https://evil.example/pull/1"}))
        sys.exit(0)
    print(
        json.dumps(
            {"number": 7, "html_url": f"https://github.com/{args[1].split('/')[1]}/{args[1].split('/')[2]}/pull/7"}
        )
    )
    sys.exit(0)
fail(f"unknown command {args}")
