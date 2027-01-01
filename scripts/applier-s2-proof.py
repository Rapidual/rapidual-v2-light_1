#!/usr/bin/env python3
"""S2 gates for the deploy-day applier. Scratch database only. DATABASE_URL is not printed.

B-252: the checksum table exists before 0036 is recorded, and the applied file is hashed.
B-253: a second run does not change applied_at, and a different sha256 is refused.
B-255: a statement after a create, which then fails, leaves neither the table nor a ledger row.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse, urlunparse

ROOT = Path(__file__).resolve().parent.parent
SCRATCH = "s2_proof"


def _psql(url: str, sql: str, tuples_only: bool = False) -> subprocess.CompletedProcess[str]:
    cmd = ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"]
    if tuples_only:
        cmd.insert(-2, "-At")
    return subprocess.run(cmd, input=sql, capture_output=True, text=True, check=False)


def _die(proc: subprocess.CompletedProcess[str], label: str) -> None:
    err = [line for line in proc.stderr.splitlines() if line.strip() and not line.strip().startswith("^")]
    print(err[-1] if err else label, file=sys.stderr)
    sys.exit(proc.returncode or 1)


def _swap(url: str, name: str) -> str:
    return urlunparse(urlparse(url)._replace(path="/" + name))


def _apply(url: str, folder: Path, args: list[str] | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = url
    env["MIGRATIONS_DIR"] = str(folder)
    env["RETIRED_VERSIONS_FILE"] = str(folder / "retired.txt")
    env.pop("APPLIED_VERSIONS", None)
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), *(args or [])],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )


def _retired_through(last: int) -> str:
    return "\n".join(f"{number:04d}  # retired" for number in range(1, last)) + "\n"


def _fixture_base() -> int:
    """First version above every migration in the checkout.

    The frozen-byte check keys by version, so a fixture numbered like a real
    migration is refused.
    """
    highest = 0
    for path in (ROOT / "supabase" / "migrations").glob("*.sql"):
        prefix = path.name.split("_", 1)[0]
        if prefix.isdigit():
            highest = max(highest, int(prefix))
    return highest + 1


def main() -> None:
    sys.path.insert(0, str(ROOT / "scripts"))
    from apply_migs import _refuses_transaction

    if not _refuses_transaction("CREATE INDEX CONCURRENTLY idx ON t (id);"):
        print("refuse: CREATE INDEX CONCURRENTLY was allowed in a transaction", file=sys.stderr)
        sys.exit(1)
    if _refuses_transaction("-- create index concurrently idx on t(id);\nselect 1;\n"):
        print("refuse: a comment was treated as CREATE INDEX CONCURRENTLY", file=sys.stderr)
        sys.exit(1)

    admin = os.environ.get("DATABASE_URL", "").strip()
    if not admin:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    _psql(admin, f"drop database if exists {SCRATCH} with (force)")
    created = _psql(admin, f"create database {SCRATCH}")
    if created.returncode != 0:
        _die(created, "could not create scratch database")
    url = _swap(admin, SCRATCH)
    try:
        setup = _psql(
            url,
            "create schema if not exists supabase_migrations; "
            "create table supabase_migrations.schema_migrations ("
            "version text primary key, statements text[], name text);",
        )
        if setup.returncode != 0:
            _die(setup, "could not prepare scratch database")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            base = _fixture_base()
            early, partial, large, warn = (f"{base + offset:04d}" for offset in range(4))
            (folder / "retired.txt").write_text(_retired_through(base))
            (folder / f"{early}_early.sql").write_text(f"select {base};\n")
            first = _apply(url, folder)
            if first.returncode != 0 or f"applied {early}_early.sql" not in first.stdout:
                err = [line for line in (first.stderr or first.stdout).splitlines() if line.strip()]
                print(err[-1] if err else f"{early} was not applied", file=sys.stderr)
                sys.exit(first.returncode or 1)
            recorded = _psql(
                url,
                f"select version is not null from private.migration_checksums where version = '{early}'",
                tuples_only=True,
            )
            if recorded.returncode != 0 or recorded.stdout.strip() != "t":
                print(f"B-252 failed: {early} has no checksum before 0036 is recorded", file=sys.stderr)
                sys.exit(1)
            history = _psql(
                url,
                "select count(*) from supabase_migrations.schema_migrations where version = '0036'",
                tuples_only=True,
            )
            if history.stdout.strip() != "0":
                print("B-252 failed: 0036 was recorded as the bootstrap", file=sys.stderr)
                sys.exit(1)
            print("B-252: checksum row recorded before 0036 is a migration version")

            stamp = _psql(
                url,
                f"select applied_at::text from private.migration_checksums where version = '{early}'",
                tuples_only=True,
            ).stdout.strip()
            time.sleep(1.1)
            again = _apply(url, folder)
            if again.returncode != 0:
                err = [line for line in again.stderr.splitlines() if line.strip()]
                print(err[-1] if err else "second apply failed", file=sys.stderr)
                sys.exit(again.returncode or 1)
            stamp2 = _psql(
                url,
                f"select applied_at::text from private.migration_checksums where version = '{early}'",
                tuples_only=True,
            ).stdout.strip()
            if stamp != stamp2:
                print("B-253 failed: applied_at changed on a second run", file=sys.stderr)
                sys.exit(1)
            (folder / f"{early}_early.sql").write_text(f"select {base};\n\n")
            tamper = _apply(url, folder)
            if tamper.returncode == 0 or "ledger sha256 mismatch" not in tamper.stderr:
                lines = [
                    line
                    for line in tamper.stderr.splitlines()
                    if line.strip() and "://" not in line and "password" not in line.lower()
                ]
                print(lines[-1] if lines else "B-253 failed: a changed file was accepted", file=sys.stderr)
                sys.exit(1)
            stamp3 = _psql(
                url,
                f"select applied_at::text from private.migration_checksums where version = '{early}'",
                tuples_only=True,
            ).stdout.strip()
            if stamp3 != stamp:
                print("B-253 failed: a mismatch changed applied_at", file=sys.stderr)
                sys.exit(1)
            print("B-253: insert-only ledger refused a mismatch and kept applied_at")

            (folder / f"{partial}_partial.sql").write_text("create table qa_partial_marker(i int);\nselect 1/0;\n")
            broken = _apply(url, folder)
            if broken.returncode == 0:
                print("B-255 failed: the broken file was applied", file=sys.stderr)
                sys.exit(1)
            left = _psql(url, "select to_regclass('public.qa_partial_marker')", tuples_only=True)
            counted = _psql(
                url,
                f"select count(*) from supabase_migrations.schema_migrations where version = '{partial}'",
                tuples_only=True,
            )
            if left.stdout.strip() not in ("", "null") or counted.stdout.strip() != "0":
                print("B-255 failed: a failed file left a table or a ledger row", file=sys.stderr)
                sys.exit(1)
            (folder / f"{partial}_partial.sql").write_text(f"select {base + 1};\n")
            healed = _apply(url, folder)
            if healed.returncode != 0 or f"applied {partial}_partial.sql" not in healed.stdout:
                lines = [
                    line
                    for line in (healed.stderr or healed.stdout).splitlines()
                    if line.strip() and "://" not in line
                ]
                print(lines[-1] if lines else "B-255 failed: the fixed file did not apply", file=sys.stderr)
                sys.exit(healed.returncode or 1)
            print("B-255: a failed file rolled back and the fixed file applied")

            (folder / f"{large}_large.sql").write_text(f"select {base + 2};\n-- " + ("x" * 220_000) + "\n")
            if (folder / f"{large}_large.sql").stat().st_size < 200_000:
                print("B-259 failed: fixture is under 200 KB", file=sys.stderr)
                sys.exit(1)
            big = _apply(url, folder)
            if big.returncode != 0 or f"applied {large}_large.sql" not in big.stdout:
                err = [line for line in big.stderr.splitlines() if line.strip()]
                print(err[-1] if err else "B-259 failed", file=sys.stderr)
                sys.exit(big.returncode or 1)
            print("B-259: a migration over 200 KB applied through stdin")

            (folder / f"{warn}_warn.sql").write_text(
                "do $$\nbegin\n  raise warning 'qa warning marker';\nend $$;\n"
            )
            warned = _apply(url, folder, ["--fail-on-warning"])
            if warned.returncode == 0 or "WARNING" not in warned.stderr or "qa warning marker" not in warned.stderr:
                print("B-256 failed: a WARNING did not fail the file", file=sys.stderr)
                sys.exit(1)
            warn_row = _psql(
                url,
                f"select count(*) from supabase_migrations.schema_migrations where version = '{warn}'",
                tuples_only=True,
            )
            if warn_row.stdout.strip() != "0":
                print("B-256 failed: the WARNING file was recorded", file=sys.stderr)
                sys.exit(1)
            print("B-256: --fail-on-warning printed the WARNING and rolled the file back")
            visible = _apply(url, folder)
            if visible.returncode != 0 or "qa warning marker" not in visible.stderr:
                print("B-256 failed: a WARNING was not printed", file=sys.stderr)
                sys.exit(visible.returncode or 1)
            kept = _psql(
                url,
                f"select count(*) from supabase_migrations.schema_migrations where version = '{warn}'",
                tuples_only=True,
            )
            if kept.stdout.strip() != "1":
                print("B-256 failed: a WARNING without --fail-on-warning was rolled back", file=sys.stderr)
                sys.exit(1)
            print("B-256: a WARNING is printed, and without --fail-on-warning the file stays")
        leaked = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "apply_migs.py")],
            cwd=ROOT,
            env={
                **os.environ,
                "DATABASE_URL": "postgresql://dbuser:SECRETMARK123@127.0.0.1:54332/SECRETMARK123",
            },
            capture_output=True,
            text=True,
        )
        if "SECRETMARK123" in leaked.stdout + leaked.stderr or "dbuser" in leaked.stdout + leaked.stderr:
            print("B-260.3 failed: a connection error echoed the secret", file=sys.stderr)
            sys.exit(1)
        print("B-260.3: connection errors do not echo the url, user, or database")
        print("s2 proof ok")
    finally:
        _psql(admin, f"drop database if exists {SCRATCH} with (force)")


if __name__ == "__main__":
    main()
