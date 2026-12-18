from __future__ import annotations

from pathlib import Path
from typing import Optional

from ...shared.domain import Invalid
from ..domain.folders import MAX_ENTRIES, FolderListing


class LocalFolderBrowser:
    def list(self, path: Optional[str], show_hidden: bool) -> FolderListing:
        home = Path.home()
        target = Path(path).expanduser() if path and path.strip() else home
        if not target.is_absolute():
            raise Invalid("폴더 경로는 절대 경로여야 해요.")
        target = target.resolve()
        if not target.is_dir():
            raise Invalid(f"폴더가 존재하지 않아요: {target}")

        names: list[str] = []
        try:
            for entry in target.iterdir():
                if not show_hidden and entry.name.startswith("."):
                    continue
                try:
                    if entry.is_dir():
                        names.append(entry.name)
                except OSError:  # broken link, no permission: just skip it
                    continue
        except PermissionError:
            raise Invalid(f"이 폴더는 열어볼 권한이 없어요: {target}") from None

        names.sort(key=str.casefold)
        return FolderListing(
            path=str(target),
            parent=str(target.parent) if target.parent != target else None,
            home=str(home),
            folders=names[:MAX_ENTRIES],
            truncated=len(names) > MAX_ENTRIES,
        )
