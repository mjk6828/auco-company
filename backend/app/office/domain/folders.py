"""Browsing local folders to pick an office's work directory."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Protocol

MAX_ENTRIES = 500


@dataclass(frozen=True)
class FolderListing:
    path: str  # absolute, resolved
    parent: Optional[str]  # None at the filesystem root
    home: str
    folders: list[str]  # child folder names only, sorted
    truncated: bool  # more than MAX_ENTRIES children


class FolderBrowser(Protocol):
    """Lists sub-folders (never files or their contents) of a local folder."""

    def list(self, path: Optional[str], show_hidden: bool) -> FolderListing: ...
