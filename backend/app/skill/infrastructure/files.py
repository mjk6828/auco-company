"""Skill files on disk: reading a skill folder safely, and the library's own read-only copies."""

from __future__ import annotations

import os
import secrets
import shutil
import stat
from pathlib import Path

from ...shared.domain import Invalid, NotFound
from ..domain.bundle import MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, Bundle, BundleFile, bundle_hash
from ..domain.ports import StoredFile


def read_folder(root: Path) -> list[BundleFile]:
    """Every regular file under `root`, without following links. Dot folders are not entered.

    Limits are checked while walking, so a huge folder is refused before it is read into memory.
    """
    if root.is_symlink() or not root.is_dir():
        raise Invalid("스킬 폴더를 찾을 수 없어요.")
    out: list[BundleFile] = []
    total = 0
    try:
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and not Path(dirpath, d).is_symlink())
            for name in sorted(filenames):
                if name.startswith("."):
                    continue
                full = Path(dirpath, name)
                st = full.lstat()
                if not stat.S_ISREG(st.st_mode):
                    continue  # links, sockets, devices: never part of a skill
                if st.st_size > MAX_FILE_BYTES:
                    raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {name[:80]}")
                total += st.st_size
                if len(out) >= MAX_FILES or total > MAX_TOTAL_BYTES:
                    raise Invalid("스킬이 너무 커요 (파일 500개, 모두 합쳐 20MB까지).")
                rel = full.relative_to(root).as_posix()
                out.append(BundleFile(rel, full.read_bytes(), bool(st.st_mode & 0o111)))
    except OSError as e:
        raise Invalid("스킬 폴더를 읽을 수 없어요.") from e
    return out


class FileSkillStore:
    """`<data>/skills/<id>/<hash[:12]>/…`, written once and then read-only."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def _dir(self, skill_id: int, content_hash: str) -> Path:
        return self.root / str(int(skill_id)) / content_hash[:12]

    def put(self, skill_id: int, bundle: Bundle) -> None:
        base = self.root / str(int(skill_id))
        dest = self._dir(skill_id, bundle.content_hash)
        if dest.exists():
            return
        tmp = base / f".tmp-{secrets.token_hex(6)}"
        tmp.mkdir(parents=True)
        try:
            for f in bundle.files:
                target = tmp / f.path
                target.parent.mkdir(parents=True, exist_ok=True)
                with open(target, "xb") as out:  # x: never write through something already there
                    out.write(f.data)
                target.chmod(0o555 if f.executable else 0o444)
            tmp.rename(dest)
        except BaseException:
            shutil.rmtree(tmp, ignore_errors=True)
            raise

    def files(self, skill_id: int, content_hash: str) -> list[StoredFile]:
        folder = self._dir(skill_id, content_hash)
        if not folder.is_dir():
            raise NotFound("스킬 파일을 찾을 수 없어요.")
        out = []
        for dirpath, dirnames, filenames in os.walk(folder, followlinks=False):
            dirnames.sort()
            for name in sorted(filenames):
                full = Path(dirpath, name)
                st = full.lstat()
                if stat.S_ISREG(st.st_mode):
                    out.append(StoredFile(full.relative_to(folder).as_posix(), st.st_size, bool(st.st_mode & 0o111)))
        return out

    def read(self, skill_id: int, content_hash: str, path: str) -> bytes:
        folder = self._dir(skill_id, content_hash)
        full = (folder / path).resolve()
        if not full.is_relative_to(folder.resolve()) or not full.is_file():
            raise NotFound("스킬 파일을 찾을 수 없어요.")
        return full.read_bytes()

    def verify(self, skill_id: int, content_hash: str) -> bool:
        """True if the files on disk are still exactly what was reviewed."""
        folder = self._dir(skill_id, content_hash)
        try:
            files = [
                BundleFile(f.path, (folder / f.path).read_bytes(), f.executable)
                for f in self.files(skill_id, content_hash)
            ]
        except (OSError, NotFound):
            return False
        return bundle_hash(files) == content_hash

    def remove(self, skill_id: int) -> None:
        shutil.rmtree(self.root / str(int(skill_id)), ignore_errors=True)
