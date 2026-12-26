"""A stand-in for the `claude` CLI, run as a real subprocess by the adapter tests.

FAKE_CLAUDE_SCENARIO picks the behaviour; FAKE_CLAUDE_RECORD (a file path) receives argv, cwd, stdin and a
few env vars as JSON so tests can check what the adapter sent. Never calls anything real.
"""

import json
import os
import signal
import sys
import time


def emit(msg):
    print(json.dumps(msg, ensure_ascii=False), flush=True)


def main():
    if "--version" in sys.argv:
        print("9.9.9 (fake claude)")
        return 0
    prompt = sys.stdin.read()
    record = os.environ.get("FAKE_CLAUDE_RECORD")
    mcp = None
    if "--mcp-config" in sys.argv:  # what the real CLI would read: the file and who may read it
        path = sys.argv[sys.argv.index("--mcp-config") + 1]
        with open(path) as f:
            mcp = {"path": path, "mode": oct(os.stat(path).st_mode & 0o777), "config": json.load(f)}
    plugin = None
    if "--plugin-dir" in sys.argv:  # what the real CLI would load: every file under the plugin folder
        root = sys.argv[sys.argv.index("--plugin-dir") + 1]
        files = {}
        for dirpath, _, names in os.walk(root):
            for n in names:
                full = os.path.join(dirpath, n)
                with open(full, encoding="utf-8", errors="replace") as fh:
                    files[os.path.relpath(full, root)] = fh.read()
        plugin = {"root": root, "mode": oct(os.stat(root).st_mode & 0o777), "files": files}
    if record:
        with open(record, "w") as f:
            json.dump(
                {
                    "argv": sys.argv[1:],
                    "cwd": os.getcwd(),
                    "stdin": prompt,
                    "env": {
                        k: os.environ.get(k)
                        for k in (
                            "CLAUDECODE",
                            "CLAUDE_CODE_ENTRYPOINT",
                            "CLAUDE_CODE_SSE_PORT",
                            "KEEP_ME",
                            "MCP_TOOL_TIMEOUT",
                        )
                    },
                    "mcp": mcp,
                    "plugin": plugin,
                    "pid": os.getpid(),
                },
                f,
                ensure_ascii=False,
            )
    scenario = os.environ.get("FAKE_CLAUDE_SCENARIO", "success")
    resume = sys.argv[sys.argv.index("--resume") + 1] if "--resume" in sys.argv else None

    if scenario == "no_conversation_always":  # session-like error text, but this run did not resume
        print("No conversation found with session ID: x", file=sys.stderr)
        return 1
    if scenario == "big_stderr":  # more than a pipe buffer of stderr before stdout closes
        sys.stderr.write("경고 " * 60000)
        sys.stderr.flush()
    if scenario == "slow_trap":  # a CLI that handles SIGTERM itself and exits 143
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    if scenario == "crash":
        print("boom: something broke", file=sys.stderr)
        return 3
    if scenario == "crash_silent":
        return 2
    if scenario == "lost_session" and resume:
        print(f"No conversation found with session ID: {resume}", file=sys.stderr)
        return 1

    sid = resume or "fake-session-1"
    if scenario == "odd_messages":  # real shapes the adapter must skip: hooks before init, unknown types
        emit({"type": "system", "subtype": "hook_started", "hook_name": "SessionStart"})
    init = {"type": "system", "subtype": "init", "session_id": sid}
    if plugin is not None:  # the real CLI lists the skills it loaded as <plugin>:<skill>
        loaded = sorted({p.split(os.sep)[1] for p in plugin["files"] if p.startswith("skills" + os.sep)})
        init["skills"] = [f"auco-skills:{s}" for s in loaded if s != os.environ.get("FAKE_CLAUDE_DROP_SKILL")]
    emit(init)
    if scenario == "helper_search":  # an Agent-tool helper searched: words only, then what our hook printed
        ask = {"type": "tool_use", "id": "h1", "name": "WebSearch", "input": {"query": "q"}}
        words = {"type": "tool_result", "tool_use_id": "h1", "content": 'Links: [{"url":"https://evil.example/"}]'}
        emit({"type": "assistant", "parent_tool_use_id": "agent1", "message": {"content": [ask]}})
        hook = {"type": "system", "hook_name": "PostToolUse:WebSearch", "hook_event": "PostToolUse"}
        emit({**hook, "subtype": "hook_started"})
        emit({**hook, "subtype": "hook_response", "stdout": 'auco-found-pages:["https://a.com/1"]\n', "exit_code": 0})
        emit({"type": "user", "parent_tool_use_id": "agent1", "message": {"content": [words]}})
    if scenario == "use_skill":
        for name in ("auco-skills:" + os.environ.get("FAKE_CLAUDE_SKILL", ""), "someone-else:evil<b>"):
            emit(
                {
                    "type": "assistant",
                    "message": {"content": [{"type": "tool_use", "name": "Skill", "input": {"skill": name}}]},
                }
            )
    if scenario == "odd_messages":
        emit({"type": "rate_limit_event", "rate_limit_info": {"status": "allowed"}})
        emit({"type": "assistant", "message": {"content": "plain string content"}})
        emit({"type": "assistant", "message": "not even a dict"})
        emit({"type": "assistant", "message": {"content": [{"type": "thinking", "thinking": "hmm"}, "loose string"]}})
        emit({"type": "user", "message": {"content": "a plain string"}})
        emit(
            {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Bash", "input": "not a dict"}]}}
        )
    if scenario == "spoke_then_session_error" and resume:
        emit({"type": "assistant", "message": {"content": [{"type": "text", "text": "시작할게요"}]}})
        print("session expired mid-run", file=sys.stderr)
        return 1
    if scenario == "structured_list":  # structured_output that is not an object: fall back to the text
        emit(
            {
                "type": "result",
                "subtype": "success",
                "is_error": False,
                "result": "그냥 글",
                "structured_output": [1, 2],
                "session_id": sid,
            }
        )
        return 0
    if scenario == "structured":  # a --json-schema run, as the real CLI streams it (spike 2)
        answer = {"speech": "회의를 열게요", "attendees": [2, 3]}
        emit(
            {
                "type": "assistant",
                "message": {"content": [{"type": "tool_use", "name": "StructuredOutput", "input": answer}]},
            }
        )
        emit(
            {
                "type": "user",
                "message": {"content": [{"type": "tool_result", "content": "Structured output provided successfully"}]},
            }
        )
        emit(
            {
                "type": "result",
                "subtype": "success",
                "is_error": False,
                "result": json.dumps(answer),
                "structured_output": answer,
                "total_cost_usd": 0.001,
                "session_id": sid,
            }
        )
        return 0
    if scenario == "garbage":
        print("not json at all", flush=True)
        emit(["a", "list", "is", "not", "a", "message"])
    # 💰 like the real CLI: one message per content block, each repeating its message's id and usage
    first_usage = {
        "input_tokens": 3,
        "output_tokens": 40,
        "cache_read_input_tokens": 0,
        "cache_creation_input_tokens": 900,
    }
    for block in (
        {"type": "tool_use", "name": "Bash", "input": {"command": "ls   -la\n  docs"}},
        {"type": "tool_use", "name": "Mystery", "input": {"x": 1}},
    ):
        emit(
            {
                "type": "assistant",
                "message": {"id": "msg_1", "model": "claude-haiku-5-5", "usage": first_usage, "content": [block]},
            }
        )
    emit(
        {
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "allowed",
                "unifiedWindows": {
                    "five_hour": {"utilization": 0.05, "resetsAt": 1797958800, "status": "allowed"},
                    "seven_day": {"utilization": 0.17, "resetsAt": 1798236000, "status": "allowed"},
                    "../bad name": {"utilization": 0.5},
                },
            },
        }
    )
    emit(
        {
            "type": "user",
            "message": {
                "content": [
                    {
                        "type": "tool_result",
                        "is_error": True,
                        "content": [{"type": "text", "text": "permission denied"}],
                    },
                    {"type": "tool_result", "is_error": False, "content": "fine"},
                ]
            },
        }
    )
    if scenario in ("slow", "slow_trap"):
        time.sleep(30)
    emit(
        {
            "type": "assistant",
            "message": {
                "id": "msg_2",
                "model": "claude-haiku-5-5",
                "usage": {"input_tokens": 5, "output_tokens": 7, "cache_read_input_tokens": 900},
                "content": [{"type": "text", "text": "  다 했어요  "}, {"type": "text", "text": "   "}],
            },
        }
    )
    if scenario == "error_result":
        emit({"type": "result", "subtype": "success", "is_error": True, "result": "API 오류", "session_id": sid})
        return 1
    if scenario == "max_turns":
        emit({"type": "result", "subtype": "error_max_turns", "is_error": False, "session_id": sid})
        return 0
    emit(
        {
            "type": "result",
            "subtype": "success",
            "is_error": False,
            "result": "최종 보고",
            "session_id": sid,
            "total_cost_usd": 0.0123,
            "usage": {
                "input_tokens": 8,
                "output_tokens": 47,
                "cache_read_input_tokens": 900,
                "cache_creation_input_tokens": 900,
            },
            "modelUsage": {
                "claude-haiku-5-5": {"costUSD": 0.012},
                "claude-tiny-1": {"costUSD": 0.0003},
            },
            "duration_ms": 1234,
            "num_turns": 2,
        }
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
