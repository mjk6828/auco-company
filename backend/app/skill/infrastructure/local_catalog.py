"""Skills already installed on this computer: `~/.claude/skills/*` and the skills inside installed plugins.

Only these two places are looked at, and the screen picks by key, so no path typed by anyone is ever read.
"""

from __future__ import annotations

import json
from pathlib import Path

from ...shared.domain import DomainError, NotFound
from ..domain.bundle import SKILL_FILE, BundleFile, read_skill_md
from ..domain.ports import LocalSkill
from .files import PLUGIN_PARTS, read_folder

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
                if not install.is_absolute() or install.is_symlink() or not install.resolve().is_relative_to(root):
                    continue
                out.append((plugin_key, install))
        return out

    def _candidates(self) -> list[tuple[str, str, Path, bool]]:
        """(key, origin, folder, is a whole plugin) for every skill folder found."""
        found: list[tuple[str, str, Path, bool]] = []
        user = self.home / "skills"
        if user.is_dir() and not user.is_symlink():
            for d in sorted(user.iterdir()):
                if _is_skill_dir(d) and not d.name.startswith("."):
                    found.append((f"user/{d.name}", "내 스킬 (~/.claude/skills)", d, False))
        for plugin_key, install in self._plugin_dirs():
            origin = f"플러그인 {plugin_key}"
            if _is_skill_dir(install):
                found.append((f"plugin/{plugin_key}/{install.name}", origin, install, True))
            skills = install / "skills"
            if skills.is_dir() and not skills.is_symlink():
                for d in sorted(skills.iterdir()):
                    if _is_skill_dir(d) and not d.name.startswith("."):
                        found.append((f"plugin/{plugin_key}/skills/{d.name}", origin, d, False))
        seen: set[str] = set()
        unique = []
        for c in found:
            if c[0] not in seen:
                seen.add(c[0])
                unique.append(c)
        return unique

    def _describe(self, key: str, origin: str, folder: Path) -> LocalSkill:
        try:
            with open(folder / SKILL_FILE, "rb") as f:
                head = f.read(_HEAD_BYTES + 1)
            if len(head) > _HEAD_BYTES:  # cut at a line end, never inside a UTF-8 character
                head = head[: head.rfind(b"\n", 0, _HEAD_BYTES) + 1]
            doc = read_skill_md(head, folder.name)
            name, description = doc.name, doc.description
        except (OSError, DomainError):
            name, description = folder.name, ""
        return LocalSkill(key=key, name=name, description=description, origin=origin, location=str(folder))

    def list(self) -> list[LocalSkill]:
        return [self._describe(k, origin, folder) for k, origin, folder, _ in self._candidates()]

    def load(self, key: str) -> tuple[LocalSkill, list[BundleFile]]:
        for k, origin, folder, whole_plugin in self._candidates():
            if k == key:
                files = read_folder(folder, PLUGIN_PARTS if whole_plugin else ())
                return self._describe(k, origin, folder), files
        raise NotFound("이 컴퓨터에서 그 스킬을 찾을 수 없어요.")

    def load_location(self, location: str) -> list[BundleFile]:
        for _, _, folder, whole_plugin in self._candidates():
            if str(folder) == location:
                return read_folder(folder, PLUGIN_PARTS if whole_plugin else ())
        raise NotFound(
            "이 컴퓨터에서 원래 폴더를 찾을 수 없어요. "
            "플러그인이 업데이트됐다면 '이 컴퓨터에서 가져오기'로 다시 가져와 주세요."
        )
