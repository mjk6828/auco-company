"""🎁 the kits that ship with the app: JSON files in `app/kit/kits/`, read once."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Optional

from ...shared.domain import Invalid
from ..domain.kit import Kit, read_kit

log = logging.getLogger(__name__)
KITS_DIR = Path(__file__).resolve().parent.parent / "kits"


class FileKitCatalog:
    def __init__(self, folder: Path = KITS_DIR) -> None:
        self._kits: dict[str, Kit] = {}
        for path in sorted(folder.glob("*.json")):
            try:
                kit = read_kit(json.loads(path.read_text(encoding="utf-8")))
            except (ValueError, Invalid) as e:  # a broken file is a bug of ours: say so, keep the others
                log.error("kit %s is unreadable: %s", path.name, e)
                continue
            self._kits[kit.id] = kit

    def list(self) -> list[Kit]:
        return list(self._kits.values())

    def get(self, kit_id: str) -> Optional[Kit]:
        return self._kits.get(kit_id)
