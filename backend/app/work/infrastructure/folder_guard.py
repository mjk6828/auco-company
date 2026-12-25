"""📂 Follows links on disk: see `grants.look_paths`."""

from __future__ import annotations

import os


class RealFolderGuard:
    def inside(self, workdir: str, paths: tuple[str, ...]) -> bool:
        try:
            root = os.path.realpath(workdir)
            # claude's shell may have moved into a subfolder: a name that isn't here could be a link there, so ask
            if not all(os.path.lexists(os.path.join(workdir, p)) for p in paths):
                return False
            real = [os.path.realpath(os.path.join(workdir, p)) for p in paths]
        except (OSError, ValueError):
            return False  # can't tell: ask
        return all(r == root or r.startswith(root.rstrip("/") + "/") for r in real)
