"""sha256 of a migration file's raw bytes, checked against the frozen git blob.

The hash is sha256 of the file bytes, not the git blob id. Apply refuses when
those bytes differ from the blob the checkout froze (HEAD, origin/main, and
--base when one was passed). Versions before 0013 are not part of the ledger.
"""

from __future__ import annotations

import hashlib
import os
import subprocess
from pathlib import Path

from migration_order import ROOT, CatalogError, migration_blobs

LEDGER_FROM = 13


def file_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def migration_name(filename: str) -> str:
    """CLI name: the filename after the version underscore, without .sql."""
    stem = filename[:-4] if filename.endswith(".sql") else filename
    _version, separator, name = stem.partition("_")
    if not separator:
        raise CatalogError(f"refuse: malformed migration filename: {filename}")
    return name


def _blob_sha256(root: Path, blob: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(root), "cat-file", "blob", blob],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0 or proc.stdout is None:
        raise CatalogError("refuse: cannot read a frozen migration blob")
    return file_sha256(proc.stdout)


def frozen_sha256_offenses(files: list[tuple[int, str, Path]], base: str | None) -> list[str]:
    """Refuse when a repo migration's bytes differ from a frozen blob.

    Temp check-only dirs set MIGRATIONS_DIR and are not the frozen checkout.
    """
    if os.environ.get("MIGRATIONS_DIR", "").strip():
        return []
    folder = (ROOT / "supabase" / "migrations").resolve()
    refs: list[tuple[str, dict[str, str]]] = [
        ("HEAD", migration_blobs("HEAD")),
        ("origin/main", migration_blobs("origin/main")),
    ]
    if base:
        refs.append((base, migration_blobs(base)))
    offenses: list[str] = []
    for _num, _version, path in files:
        if path.resolve().parent != folder:
            continue
        rel = f"supabase/migrations/{path.name}"
        disk = file_sha256(path.read_bytes())
        for label, blobs in refs:
            frozen = blobs.get(rel)
            if frozen is None:
                continue
            if disk != _blob_sha256(ROOT, frozen):
                offenses.append(f"refuse: frozen migration sha256 mismatch: {rel} ({label})")
                break
    return offenses


def self_test() -> None:
    import tempfile

    if file_sha256(b"abc") != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad":
        raise SystemExit("sha256 of abc changed")
    if migration_name("0036_migration_checksums.sql") != "migration_checksums":
        raise SystemExit("migration name was not the CLI suffix")

    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        mig = repo / "supabase" / "migrations"
        mig.mkdir(parents=True)

        def git(*args: str) -> str:
            proc = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=False)
            if proc.returncode != 0:
                raise SystemExit(proc.stderr.strip() or "git failed")
            return proc.stdout.strip()

        git("init", "-q")
        git("config", "user.email", "t@example.com")
        git("config", "user.name", "t")
        frozen = mig / "0015_driver_tips.sql"
        frozen.write_bytes(b"v1\n")
        git("add", "supabase/migrations/0015_driver_tips.sql")
        git("commit", "-q", "-m", "base")
        blob = git("rev-parse", "HEAD:supabase/migrations/0015_driver_tips.sql")
        committed = file_sha256(b"v1\n")
        if _blob_sha256(repo, blob) != committed:
            raise SystemExit("blob sha256 does not match the committed bytes")
        frozen.write_bytes(b"v2\n")
        # Compare the dirty bytes to the committed blob directly.
        if file_sha256(frozen.read_bytes()) == _blob_sha256(repo, blob):
            raise SystemExit("dirty bytes matched the frozen blob")
    print("checksum ok")
