#!/usr/bin/env python3
"""Apply 0036 on a scratch database and show the recorded checksum row.

DATABASE_URL is the local Postgres the Supabase CLI started. It is not printed.
The scratch database is checksum_proof. Numbers in
scripts/retired-migration-versions.txt are skipped, so the apply is contiguous.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse, urlunparse

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "supabase" / "migrations" / "0036_migration_checksums.sql"
SCRATCH = "checksum_proof"


def _retired() -> set[int]:
    found: set[int] = set()
    text = (ROOT / "scripts" / "retired-migration-versions.txt").read_text()
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if line.isdigit():
            found.add(int(line))
    return found


def _psql(url: str, sql: str, tuples_only: bool = False) -> str:
    cmd = ["psql", url, "-v", "ON_ERROR_STOP=1", "-q"]
    if tuples_only:
        cmd.append("-At")
    cmd.extend(["-c", sql])
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        err = [line for line in proc.stderr.splitlines() if line.strip() and not line.strip().startswith("^")]
        print(err[-1] if err else "psql failed", file=sys.stderr)
        sys.exit(proc.returncode)
    return proc.stdout


def _swap_db(url: str, name: str) -> str:
    parts = urlparse(url)
    return urlunparse(parts._replace(path="/" + name))


def main() -> None:
    admin = os.environ.get("DATABASE_URL", "").strip()
    if not admin:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    if not SOURCE.is_file():
        print("refuse: 0036_migration_checksums.sql is missing", file=sys.stderr)
        sys.exit(1)
    digest = hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    _psql(admin, f"drop database if exists {SCRATCH} with (force)")
    _psql(admin, f"create database {SCRATCH}")
    url = _swap_db(admin, SCRATCH)
    try:
        _psql(
            url,
            "create schema if not exists supabase_migrations; "
            "create table if not exists supabase_migrations.schema_migrations ("
            "version text primary key, statements text[], name text); "
            "create schema if not exists vault; "
            "create table if not exists vault.secrets (name text); "
            "insert into vault.secrets (name) values ('push_dispatch_secret')"
        )
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            retired = _retired()
            prerecorded: list[str] = []
            for number in range(1, 37):
                if number in retired:
                    continue
                name = f"{number:04d}_migration_checksums.sql" if number == 36 else f"{number:04d}_noop.sql"
                dest = folder / name
                existing = list((ROOT / "supabase" / "migrations").glob(f"{number:04d}_*.sql"))
                if number == 36:
                    shutil.copyfile(SOURCE, dest)
                elif len(existing) == 1:
                    shutil.copyfile(existing[0], dest)
                    prerecorded.append(f"{number:04d}")
                else:
                    dest.write_text("-- noop\n")
                    prerecorded.append(f"{number:04d}")
            if prerecorded:
                values = ", ".join(f"('{version}', 'kept', '{{}}')" for version in prerecorded)
                _psql(
                    url,
                    "insert into supabase_migrations.schema_migrations (version, name, statements) values "
                    + values,
                )
            env = os.environ.copy()
            env["DATABASE_URL"] = url
            env["MIGRATIONS_DIR"] = str(folder)
            env.pop("APPLIED_VERSIONS", None)
            proc = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), "--mode", "apply"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout).strip().splitlines()
                print(err[-1] if err else "apply failed", file=sys.stderr)
                sys.exit(proc.returncode)
            again = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), "--mode", "apply"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if again.returncode != 0:
                err = (again.stderr or again.stdout).strip().splitlines()
                print(err[-1] if err else "checksum backfill failed", file=sys.stderr)
                sys.exit(again.returncode)
            row = _psql(
                url,
                "select c.version, c.name, c.sha256, cardinality(s.statements) "
                "from private.migration_checksums c "
                "join supabase_migrations.schema_migrations s using (version) "
                "where c.version = '0036'",
                tuples_only=True,
            ).strip()
            version, name, stored, count = row.split("|")
            if version != "0036" or name != "migration_checksums" or stored != digest or int(count) < 2:
                print(f"refuse: checksum row {row}", file=sys.stderr)
                sys.exit(1)
            print(f"0036 migration_checksums {stored} statements {count}")
            check = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), "--mode", "verify"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if check.returncode != 0 or "verify: checksums match" not in check.stdout:
                err = (check.stderr or check.stdout).strip().splitlines()
                print(err[-1] if err else "verify failed", file=sys.stderr)
                sys.exit(check.returncode or 1)
            print(check.stdout.strip())
    finally:
        _psql(admin, f"drop database if exists {SCRATCH} with (force)")


if __name__ == "__main__":
    main()
