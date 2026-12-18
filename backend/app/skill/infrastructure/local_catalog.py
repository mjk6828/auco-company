"""Skills already installed on this computer: `~/.claude/skills/*` and the skills inside installed plugins.

Only these two places are looked at, and the screen picks by key, so no path typed by anyone is ever read.
"""

from __future__ import annotations

import json
from pathlib import Path

from ...shared.domain import DomainError, NotFound
from ..domain.bundle import SKILL_FILE, BundleFile, read_skill_md
from ..domain.ports import LocalSkill
from .files import read_folder

_HEAD_BYTES = 64 * 1024


def _is_skill_dir(d: Path) -> bool:
    f = d / SKILL_FILE
    return not d.is_symlink() and d.is_dir() and not f.is_symlink() and f.is_file()


class ClaudeHomeSkillCatalog:
    def __init__(self, claude_home: Path) -> None:
        self.home = claude_home

    def _plugin_dirs(self) -> list[tuple[str, Path]]:
        plugins_root = self.home / "plugins"
        try:
            data = json.loads((plugins_root / "installed_plugins.json").read_text())
        except (OSError, ValueError):
            return []
        plugins = data.get("plugins", data) if isinstance(data, dict) else {}
        if not isinstance(plugins, dict):
            return []
        root = plugins_root.resolve()
        out: list[tuple[str, Path]] = []
        for plugin_key, entries in plugins.items():
            for entry in entries if isinstance(entries, list) else [entries]:
                path = entry.get("installPath") if isinstance(entry, dict) else None
                if not isinstance(plugin_key, str) or not isinstance(path, str):
                    continue
                install = Path(path)
                # only plugin folders the CLI itself keeps under ~/.claude/plugins
                if install.is_symlink() or not install.resolve().is_relative_to(root):
                    continue
                out.append((plugin_key, install))
        return out

    def _candidates(self) -> list[tuple[str, str, Path]]:
        """(key, origin, folder) for every skill folder found."""
        found: list[tuple[str, str, Path]] = []
        user = self.home / "skills"
        if user.is_dir() and not user.is_symlink():
            for d in sorted(user.iterdir()):
                if _is_skill_dir(d) and not d.name.startswith("."):
                    found.append((f"user/{d.name}", "내 스킬 (~/.claude/skills)", d))
        for plugin_key, install in self._plugin_dirs():
            origin = f"플러그인 {plugin_key}"
            if _is_skill_dir(install):
                found.append((f"plugin/{plugin_key}/{install.name}", origin, install))
            skills = install / "skills"
            if skills.is_dir() and not skills.is_symlink():
                for d in sorted(skills.iterdir()):
                    if _is_skill_dir(d) and not d.name.startswith("."):
                        found.append((f"plugin/{plugin_key}/skills/{d.name}", origin, d))
        seen: set[str] = set()
        unique = []
        for key, origin, folder in found:
            if key not in seen:
                seen.add(key)
                unique.append((key, origin, folder))
        return unique

    def _describe(self, key: str, origin: str, folder: Path) -> LocalSkill:
        try:
            with open(folder / SKILL_FILE, "rb") as f:
                doc = read_skill_md(f.read(_HEAD_BYTES), folder.name)
            name, description = doc.name, doc.description
        except (OSError, DomainError):
            name, description = folder.name, ""
        return LocalSkill(key=key, name=name, description=description, origin=origin, location=str(folder))

    def list(self) -> list[LocalSkill]:
        return [self._describe(*c) for c in self._candidates()]

    def load(self, key: str) -> tuple[LocalSkill, list[BundleFile]]:
        for k, origin, folder in self._candidates():
            if k == key:
                return self._describe(k, origin, folder), read_folder(folder)
        raise NotFound("이 컴퓨터에서 그 스킬을 찾을 수 없어요.")
