#!/usr/bin/env python3
"""Deploy-day rehearsal. Scratch database only. DATABASE_URL is not printed.

0001-0012 are already recorded, the shape hosted uses (no statements for
0001-0005, empty statements for 0006-0012). --to 0018 applies 0013-0018 and
does not treat a later 0036 as a gap. A statement that fails after creating a
table leaves neither the table nor a ledger row.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse, urlunparse

ROOT = Path(__file__).resolve().parent.parent
SCRATCH = "deployday_proof"
MIG = ROOT / "supabase" / "migrations"


def _psql(url: str, sql: str, tuples_only: bool = False) -> subprocess.CompletedProcess[str]:
    cmd = ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"]
    if tuples_only:
        cmd.insert(-2, "-At")
    return subprocess.run(cmd, input=sql, capture_output=True, text=True, check=False)


def _die(proc: subprocess.CompletedProcess[str], label: str) -> None:
    err = [line for line in proc.stderr.splitlines() if line.strip() and "://" not in line and not line.strip().startswith("^")]
    print(err[-1] if err else label, file=sys.stderr)
    sys.exit(proc.returncode or 1)


def _swap(url: str, name: str) -> str:
    return urlunparse(urlparse(url)._replace(path="/" + name))


def _apply(url: str, folder: Path, args: list[str]) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = url
    env["MIGRATIONS_DIR"] = str(folder)
    env.pop("APPLIED_VERSIONS", None)
    env.pop("RETIRED_VERSIONS_FILE", None)
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), *args],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )


def _real(number: int) -> Path | None:
    found = list(MIG.glob(f"{number:04d}_*.sql"))
    if len(found) != 1:
        return None
    return found[0]


def main() -> None:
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
            "version text primary key, statements text[], name text); "
            "insert into supabase_migrations.schema_migrations (version, name, statements) "
            "select to_char(g, 'FM0000'), 'kept', case when g <= 5 then null else '{}'::text[] end "
            "from generate_series(1, 12) g; "
            "create schema if not exists vault; "
            "create table if not exists vault.secrets (name text); "
            "insert into vault.secrets (name) values ('push_dispatch_secret');",
        )
        if setup.returncode != 0:
            _die(setup, "could not prepare the hosted-shaped database")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for number in range(1, 19):
                source = _real(number)
                dest = folder / (source.name if source else f"{number:04d}_pending.sql")
                if source is not None:
                    shutil.copyfile(source, dest)
                else:
                    dest.write_text(f"select {number};\n")
            later = _real(36)
            if later is None:
                print("refuse: 0036 is missing", file=sys.stderr)
                sys.exit(1)
            shutil.copyfile(later, folder / later.name)
            pending = folder / "0016_pending.sql"
            if not pending.is_file():
                print("refuse: 0016 should be a placeholder on this branch", file=sys.stderr)
                sys.exit(1)

            check = _apply(url, folder, ["--check-only", "--to", "0018"])
            text = check.stdout
            if (
                check.returncode != 0
                or "gap" in check.stderr
                or "would apply 0013_pending.sql" not in text
                or "would apply 0018_pending.sql" not in text
                or "0036" in text
            ):
                err = [line for line in (check.stderr or check.stdout).splitlines() if line.strip() and "://" not in line]
                print(err[-1] if err else "deploy stack --to 0018 was refused", file=sys.stderr)
                sys.exit(check.returncode or 1)
            print("deploy stack --to 0018 lists 0013 through 0018 and not 0036")

            early = _apply(url, folder, ["--to", "0014"])
            if early.returncode != 0 or "applied 0014_pending.sql" not in early.stdout or "0015" in early.stdout:
                err = [line for line in (early.stderr or early.stdout).splitlines() if line.strip() and "://" not in line]
                print(err[-1] if err else "0013 and 0014 did not apply", file=sys.stderr)
                sys.exit(early.returncode or 1)
            seeded = _psql(
                url,
                "insert into supabase_migrations.schema_migrations (version, name, statements) "
                "values ('0015', 'driver_tips', '{}')",
            )
            if seeded.returncode != 0:
                _die(seeded, "could not record 0015")
            original = pending.read_text()
            pending.write_text("create table qa_partial_marker(i int);\nselect 1/0;\n")
            failed = _apply(url, folder, ["--to", "0018"])
            if failed.returncode == 0 or "division by zero" not in failed.stderr:
                print("rehearsal: the broken 0016 did not fail in its own transaction", file=sys.stderr)
                sys.exit(1)
            left = _psql(url, "select to_regclass('public.qa_partial_marker')", tuples_only=True)
            counted = _psql(
                url,
                "select count(*) from supabase_migrations.schema_migrations where version = '0016'",
                tuples_only=True,
            )
            if left.stdout.strip() not in ("", "null") or counted.stdout.strip() != "0":
                print("rehearsal: 0016 left a table or a ledger row", file=sys.stderr)
                sys.exit(1)
            print("broken 0016 rolled back")

            pending.write_text(original)
            healed = _apply(url, folder, ["--fail-on-warning", "--to", "0018"])
            if healed.returncode != 0 or "applied 0018_pending.sql" not in healed.stdout or "0036" in healed.stdout:
                err = [line for line in (healed.stderr or healed.stdout).splitlines() if line.strip() and "://" not in line]
                print(err[-1] if err else "0013-0018 did not apply", file=sys.stderr)
                sys.exit(healed.returncode or 1)
            hashes = _psql(
                url,
                "select string_agg(version, ' ' order by version) from private.migration_checksums "
                "where version between '0013' and '0018'",
                tuples_only=True,
            )
            recorded = _psql(
                url,
                "select count(*) from supabase_migrations.schema_migrations where version = '0036'",
                tuples_only=True,
            )
            if hashes.stdout.strip() != "0013 0014 0016 0017 0018" or recorded.stdout.strip() != "0":
                print("rehearsal: checksums or the 0036 ceiling were wrong", file=sys.stderr)
                sys.exit(1)
            print("applied 0013-0018 with checksums, 0036 not recorded")
            print("rehearsal ok")
    finally:
        _psql(admin, f"drop database if exists {SCRATCH} with (force)")


if __name__ == "__main__":
    main()
