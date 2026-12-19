from ...work.application.ask_once import AskOnce


class ClaudeRoleWriter:
    """Staff's role card writer: the work context's one-shot, talk-only claude call."""

    def __init__(self, ask: AskOnce) -> None:
        self.ask = ask

    async def write(self, system: str, prompt: str, schema: str) -> str:
        return await self.ask(system, prompt, schema)
