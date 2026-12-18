"""Skill files on disk: reading a skill folder safely, and the library's own read-only copies."""

from __future__ import annotations

import hashlib
import os
import secrets
import shutil
import stat
from collections.abc import Collection
from pathlib import Path
from typing import Optional

from ...shared.domain import Invalid, NotFound
from ..domain.bundle import MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, Bundle, BundleFile, bundle_hash
from ..domain.ports import StoredFile

# a plugin folder that is itself a skill also holds the plugin's own parts: never copy those
PLUGIN_PARTS = frozenset({"hooks", "commands", "agents", "skills", "output-styles", "monitors"})


def _read_regular(path: Path) -> tuple[bytes, bool]:
    """Read a regular file without following a link, checked on the open descriptor (no swap in between)."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise Invalid(f"스킬 안에 일반 파일이 아닌 것이 있어요: {path.name[:80]}")
        if st.st_size > MAX_FILE_BYTES:
            raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {path.name[:80]}")
        with os.fdopen(fd, "rb", closefd=False) as f:
            data = f.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            raise Invalid(f"스킬 안의 파일이 너무 커요 (2MB까지): {path.name[:80]}")
        return data, bool(st.st_mode & 0o111)
    finally:
        os.close(fd)


def read_folder(root: Path, skip_top: Collection[str] = ()) -> list[BundleFile]:
    """Every regular file under `root`, without following links. Dot folders and `skip_top` are not entered.

    Limits are checked while walking, so a huge folder is refused before it is read into memory.
    """
    if root.is_symlink() or not root.is_dir():
        raise Invalid("스킬 폴더를 찾을 수 없어요.")
    out: list[BundleFile] = []
    total = 0
    try:
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            top = Path(dirpath) == root
            dirnames[:] = sorted(
                d
                for d in dirnames
                if not d.startswith(".") and not (top and d in skip_top) and not Path(dirpath, d).is_symlink()
            )
            for name in sorted(filenames):
                if name.startswith("."):
                    continue
                full = Path(dirpath, name)
                st = full.lstat()
                if not stat.S_ISREG(st.st_mode):
                    continue  # links, sockets, devices: never part of a skill
                if len(out) >= MAX_FILES or total + st.st_size > MAX_TOTAL_BYTES:
                    raise Invalid("스킬이 너무 커요 (파일 500개, 모두 합쳐 20MB까지).")
                data, executable = _read_regular(full)
                total += len(data)
                out.append(BundleFile(full.relative_to(root).as_posix(), data, executable))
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
            if self.verify(skill_id, bundle.content_hash):
                return
            self._rmtree(dest)  # something else is there: never trust it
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
        """The stored files. Anything that is not a plain file or folder means the copy was tampered with."""
        folder = self._dir(skill_id, content_hash)
        if folder.is_symlink() or not folder.is_dir():
            raise NotFound("스킬 파일을 찾을 수 없어요.")
        out = []
        for dirpath, dirnames, filenames in os.walk(folder, followlinks=False):
            dirnames.sort()
            for name in [*dirnames, *filenames]:
                st = Path(dirpath, name).lstat()
                if not (stat.S_ISREG(st.st_mode) or stat.S_ISDIR(st.st_mode)):
                    raise Invalid("보관함의 스킬 파일이 바뀌었어요. 지우고 다시 가져와 주세요.")
            for name in sorted(filenames):
                full = Path(dirpath, name)
                st = full.lstat()
                out.append(StoredFile(full.relative_to(folder).as_posix(), st.st_size, bool(st.st_mode & 0o111)))
        return out

    def read(self, skill_id: int, content_hash: str, path: str) -> bytes:
        folder = self._dir(skill_id, content_hash)
        full = folder / path
        if full.is_symlink() or not full.resolve().is_relative_to(folder.resolve()) or not full.is_file():
            raise NotFound("스킬 파일을 찾을 수 없어요.")
        return full.read_bytes()

    def load(self, skill_id: int, content_hash: str) -> Optional[list[BundleFile]]:
        """The files read once (no links followed) and hashed: what is returned is exactly what was checked."""
        folder = self._dir(skill_id, content_hash)
        try:
            files = []
            for f in self.files(skill_id, content_hash):
                data, executable = _read_regular(folder / f.path)
                files.append(BundleFile(f.path, data, executable))
        except (OSError, NotFound, Invalid):
            return None
        return files if bundle_hash(files) == content_hash else None

    def verify(self, skill_id: int, content_hash: str) -> bool:
        """True if the files on disk are still exactly what was reviewed."""
        return self.load(skill_id, content_hash) is not None

    def file_hashes(self, skill_id: int, content_hash: str) -> dict[str, str]:
        folder = self._dir(skill_id, content_hash)
        return {
            f.path: hashlib.sha256((folder / f.path).read_bytes()).hexdigest()
            for f in self.files(skill_id, content_hash)
        }

    def remove_version(self, skill_id: int, content_hash: str) -> None:
        self._rmtree(self._dir(skill_id, content_hash))

    def remove(self, skill_id: int) -> None:
        self._rmtree(self.root / str(int(skill_id)))

    @staticmethod
    def _rmtree(path: Path) -> None:
        if path.exists() or path.is_symlink():
            try:
                shutil.rmtree(path)
            except OSError as e:
                raise Invalid("스킬 파일을 지울 수 없어요. 폴더 권한을 확인해 주세요.") from e
