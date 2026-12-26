"""🌐 Run by claude (not by the app) right after each WebSearch of a recipe step: a PostToolUse hook that says which
addresses a **helper's** (Agent tool) search found. The main agent's searches come with their structured result in
stream-json; a helper's come only as text, where a model's own words can look just like the CLI's list of links. The
hook gets the CLI's structured result for both, so nothing has to be read out of words.

stdin: the hook's JSON. stdout: one line, MARK + a JSON list, which claude passes on in stream-json
(`--include-hook-events`). Always exits 0 and never prints anything else: a search must not fail because of this.
Standard library only, and no imports from the app: it is started as a plain file."""

import json
import sys

MARK = "auco-found-pages:"
MAX_OUT = 8000  # characters; claude shortens a hook's long output, and half a list could not be read


def found(call: object) -> list[str]:
    """A helper's WebSearch call → its addresses. Only the result's objects count, never its strings (words)."""
    if not isinstance(call, dict) or not call.get("agent_id") or call.get("tool_name") != "WebSearch":
        return []
    response = call.get("tool_response")
    results = response.get("results") if isinstance(response, dict) else None
    urls: list[str] = []
    size = 0
    for part in results if isinstance(results, list) else []:
        content = part.get("content") if isinstance(part, dict) else None
        for hit in content if isinstance(content, list) else []:
            url = hit.get("url") if isinstance(hit, dict) else None
            if not isinstance(url, str) or url in urls:
                continue
            size += len(json.dumps(url)) + 2
            if size > MAX_OUT:
                return urls
            urls.append(url)
    return urls


def main() -> None:
    try:
        urls = found(json.loads(sys.stdin.buffer.read().decode("utf-8", "replace")))
        if urls:
            print(MARK + json.dumps(urls))  # ASCII only: no encoding to get wrong
    except Exception:  # noqa: S110 - whatever came: the page is asked about, the search goes on
        pass


if __name__ == "__main__":
    main()
