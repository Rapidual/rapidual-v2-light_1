#!/usr/bin/env python3
"""0017 is refused until vault.secrets has a row named push_dispatch_secret.

The check is count(*) by name. This script never selects a secret value and
never prints DATABASE_URL.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse, urlunparse

ROOT = Path(__file__).resolve().parent.parent
SCRATCH = "vault_precheck"


def _psql(url: str, sql: str, tuples_only: bool = False) -> subprocess.CompletedProcess[str]:
    cmd = ["psql", url, "-v", "ON_ERROR_STOP=1", "-q"]
    if tuples_only:
        cmd.append("-At")
    cmd.extend(["-c", sql])
    return subprocess.run(cmd, capture_output=True, text=True, check=False)


def _die(proc: subprocess.CompletedProcess[str], label: str) -> None:
    err = [line for line in proc.stderr.splitlines() if line.strip() and not line.strip().startswith("^")]
    print(err[-1] if err else label, file=sys.stderr)
    sys.exit(proc.returncode or 1)


def _swap_db(url: str, name: str) -> str:
    parts = urlparse(url)
    return urlunparse(parts._replace(path="/" + name))


def _retired() -> set[int]:
    found: set[int] = set()
    for raw in (ROOT / "scripts" / "retired-migration-versions.txt").read_text().splitlines():
        line = raw.split("#", 1)[0].strip()
        if line.isdigit():
            found.add(int(line))
    return found


def main() -> None:
    sys.path.insert(0, str(ROOT / "scripts"))
    from apply_migs import _PUSH_SECRET_SQL

    lowered = _PUSH_SECRET_SQL.lower()
    if "decrypted_secret" in lowered or "select secret" in lowered or "name = 'push_dispatch_secret'" not in _PUSH_SECRET_SQL:
        print("refuse: 0017 precheck does not stay name-only", file=sys.stderr)
        sys.exit(1)

    admin = os.environ.get("DATABASE_URL", "").strip()
    if not admin:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    drop = _psql(admin, f"drop database if exists {SCRATCH} with (force)")
    if drop.returncode != 0:
        _die(drop, "could not drop scratch database")
    created = _psql(admin, f"create database {SCRATCH}")
    if created.returncode != 0:
        _die(created, "could not create scratch database")
    url = _swap_db(admin, SCRATCH)
    try:
        setup = _psql(
            url,
            "create schema if not exists supabase_migrations; "
            "create table if not exists supabase_migrations.schema_migrations ("
            "version text primary key, statements text[], name text); "
            "create schema if not exists vault; "
            "create table if not exists vault.secrets (name text);",
        )
        if setup.returncode != 0:
            _die(setup, "could not prepare scratch database")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            prerecorded: list[str] = []
            for number in range(1, 18):
                if number in _retired():
                    continue
                dest = folder / f"{number:04d}_noop.sql"
                existing = list((ROOT / "supabase" / "migrations").glob(f"{number:04d}_*.sql"))
                if len(existing) == 1:
                    dest.write_bytes(existing[0].read_bytes())
                else:
                    dest.write_text(f"select {number};\n")
                if number < 17:
                    prerecorded.append(f"{number:04d}")
            if prerecorded:
                values = ", ".join(f"('{version}', 'kept', '{{}}')" for version in prerecorded)
                seeded = _psql(
                    url,
                    "insert into supabase_migrations.schema_migrations (version, name, statements) values "
                    + values,
                )
                if seeded.returncode != 0:
                    _die(seeded, "could not record the migrations already on this branch")
            env = os.environ.copy()
            env["DATABASE_URL"] = url
            env["MIGRATIONS_DIR"] = str(folder)
            env.pop("APPLIED_VERSIONS", None)
            blocked = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), "--mode", "apply"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if blocked.returncode == 0 or "0017 requires vault secret push_dispatch_secret" not in blocked.stderr:
                err = [line for line in blocked.stderr.splitlines() if line.strip()]
                print(err[-1] if err else "0017 was applied without the vault secret", file=sys.stderr)
                sys.exit(1)
            recorded = _psql(
                url,
                "select count(*) from supabase_migrations.schema_migrations where version = '0017'",
                tuples_only=True,
            )
            if recorded.returncode != 0:
                _die(recorded, "could not read schema_migrations")
            if recorded.stdout.strip() != "0":
                print("refuse: 0017 was recorded without the vault secret", file=sys.stderr)
                sys.exit(1)
            named = _psql(
                url,
                "insert into vault.secrets (name) values ('push_dispatch_secret')",
            )
            if named.returncode != 0:
                _die(named, "could not insert the secret name")
            allowed = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), "--mode", "apply"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if allowed.returncode != 0 or "applied 0017_noop.sql" not in allowed.stdout:
                err = [line for line in (allowed.stderr or allowed.stdout).splitlines() if line.strip()]
                print(err[-1] if err else "0017 was refused after the secret name existed", file=sys.stderr)
                sys.exit(allowed.returncode or 1)
        print("0017 vault precheck: refused without the name, applied after it")
    finally:
        _psql(admin, f"drop database if exists {SCRATCH} with (force)")


if __name__ == "__main__":
    main()
