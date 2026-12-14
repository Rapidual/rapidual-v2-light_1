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

from migration_order import PREFIX, ROOT, CatalogError, migration_blobs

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


def git_blob_id(data: bytes) -> str:
    proc = subprocess.run(
        ["git", "hash-object", "--stdin"],
        input=data,
        capture_output=True,
        check=False,
    )
    blob = proc.stdout.decode().strip()
    if proc.returncode != 0 or not blob:
        raise CatalogError("refuse: cannot hash migration bytes")
    return blob


def version_blobs(ref: str) -> dict[int, str]:
    """Version number to git blob id. The filename does not matter."""
    found: dict[int, str] = {}
    for path, blob in migration_blobs(ref).items():
        match = PREFIX.match(Path(path).name)
        if match:
            found[int(match.group(1))] = blob
    return found


def frozen_sha256_offenses(files: list[tuple[int, str, Path]], base: str | None) -> list[str]:
    """Refuse when a version's bytes differ from the frozen git blob.

    Keyed by version number, not path, so a rename plus an edit still fails.
    MIGRATIONS_DIR does not skip the check.
    """
    refs: list[tuple[str, dict[int, str]]] = [
        ("HEAD", version_blobs("HEAD")),
        ("origin/main", version_blobs("origin/main")),
    ]
    if base:
        refs.append((base, version_blobs(base)))
    offenses: list[str] = []
    for num, version, path in files:
        if not path.is_file():
            continue
        disk = git_blob_id(path.read_bytes())
        for label, blobs in refs:
            frozen = blobs.get(num)
            if frozen is None or frozen == disk:
                continue
            offenses.append(
                f"refuse: frozen migration sha256 mismatch: version {version} ({label})"
            )
            break
    return offenses


def checksum_table_sql() -> bytes:
    """The 0036 file. The applier runs these exact bytes before the first pending file."""
    path = ROOT / "supabase" / "migrations" / "0036_migration_checksums.sql"
    if not path.is_file():
        raise CatalogError("refuse: 0036_migration_checksums.sql is missing")
    return path.read_bytes()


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
    table = checksum_table_sql()
    migration = (ROOT / "supabase" / "migrations" / "0036_migration_checksums.sql").read_bytes()
    if table != migration:
        raise SystemExit("checksum table bootstrap does not match 0036")
    text = migration.decode()
    if "create table if not exists private.migration_checksums" not in text:
        raise SystemExit("0036 is not idempotent")
    if "enable row level security" not in text or "grant select, insert, update, delete" not in text:
        raise SystemExit("0036 grants or RLS differ from the bootstrap")
    renamed = Path("0015_renamed.sql")
    try:
        renamed.write_bytes(b"renamed and edited\n")
        offenses = frozen_sha256_offenses([(15, "0015", renamed)], None)
        if not any("version 0015" in line for line in offenses):
            raise SystemExit(f"rename plus edit was not frozen: {offenses!r}")
        previous = os.environ.get("MIGRATIONS_DIR")
        os.environ["MIGRATIONS_DIR"] = "/tmp/not-a-bypass"
        try:
            bypassed = frozen_sha256_offenses([(15, "0015", renamed)], None)
        finally:
            if previous is None:
                os.environ.pop("MIGRATIONS_DIR", None)
            else:
                os.environ["MIGRATIONS_DIR"] = previous
        if not any("version 0015" in line for line in bypassed):
            raise SystemExit("MIGRATIONS_DIR bypassed the frozen check")
    finally:
        renamed.unlink(missing_ok=True)
    print("checksum ok")
