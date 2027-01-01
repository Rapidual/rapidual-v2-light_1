#!/usr/bin/env python3
"""Apply the real release to a hosted-shaped scratch database with the real applier.

Hosted has 0001-0012 recorded. This starts there, then:
  1. --to 0018 applies 0013-0016 and refuses 0017 while the Vault secret name is
     absent, and records nothing for it.
  2. With the secret, --to 0018 finishes 0017 and 0018 and stops.
  3. A second run with no ceiling applies the rest of the release.
  4. A broken extra file fails, and leaves neither a table nor a ledger row.
  5. --mode verify agrees with every recorded sha256.

It replaces 0017-vault-precheck.py and deployday-rehearsal.py on this branch.
Those use placeholder files for 0013-0018, and the applier refuses a file that
differs from HEAD once the real ones are here. --fail-on-warning is not used:
pg_cron cannot be created outside the server's own database, and 0013 warns
about that. DATABASE_URL is not printed.
"""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIG = ROOT / "supabase" / "migrations"
spec = importlib.util.spec_from_file_location("rollback_roundtrip", ROOT / "scripts" / "rollback-roundtrip.py")
assert spec and spec.loader
rt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rt)
rt.SCRATCH = "release_rehearsal"


def _applier(url: str, folder: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = url
    env["MIGRATIONS_DIR"] = str(folder)
    env.pop("APPLIED_VERSIONS", None)
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "apply_migs.py"), *args],
        cwd=ROOT, env=env, capture_output=True, text=True,
    )


def _fail(message: str, url: str, proc: subprocess.CompletedProcess[str] | None = None) -> None:
    print(f"rehearsal: {message}", file=sys.stderr)
    if proc is not None:
        print("\n".join(rt._redact(proc.stderr or proc.stdout, url).splitlines()[-8:]), file=sys.stderr)
    sys.exit(1)


def _scalar(url: str, sql: str) -> str:
    proc = rt._psql(url, sql, tuples_only=True)
    if proc.returncode != 0:
        _fail("query failed", url, proc)
    return proc.stdout.strip()


RECORDED = "select coalesce(string_agg(version, ' ' order by version), '') from supabase_migrations.schema_migrations where version > '0012'"


def main() -> None:
    admin = os.environ.get("DATABASE_URL", "").strip()
    if not admin:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    versions = sorted(path.name.split("_", 1)[0] for path in MIG.glob("*.sql"))
    pending = [version for version in versions if version > "0012"]
    first = [version for version in pending if version <= "0018"]
    if first != ["0013", "0014", "0015", "0016", "0017", "0018"]:
        print("refuse: this checkout does not hold 0013 through 0018", file=sys.stderr)
        sys.exit(1)

    url = rt._prepare_database(admin)
    try:
        for path in sorted(MIG.glob("*.sql")):
            if path.name < "0013":
                rt._apply_file(url, path)
        ledger = rt._psql(
            url,
            "create schema if not exists supabase_migrations; "
            "create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text); "
            "insert into supabase_migrations.schema_migrations (version) select to_char(g, 'FM0000') from generate_series(1, 12) g;",
        )
        if ledger.returncode != 0:
            _fail("could not seed the hosted ledger", url, ledger)

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for path in MIG.glob("*.sql"):
                shutil.copyfile(path, folder / path.name)

            blocked = _applier(url, folder, "--to", "0018")
            if blocked.returncode == 0 or "0017 requires vault secret push_dispatch_secret" not in blocked.stderr:
                _fail("0017 was not refused without the Vault secret", url, blocked)
            if "0017" in _scalar(url, RECORDED):
                _fail("a refused 0017 was recorded", url)
            print("0017 refused until the Vault secret exists")

            secret = rt._psql(url, "select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_dispatch_secret')")
            if secret.returncode != 0:
                _fail("could not create the scratch secret", url, secret)
            to18 = _applier(url, folder, "--to", "0018")
            if to18.returncode != 0:
                _fail("0013-0018 did not apply", url, to18)
            if _scalar(url, RECORDED).split() != first:
                _fail("the ledger does not end at 0018", url)
            print("applied 0013-0018 and stopped")

            rest = _applier(url, folder)
            if rest.returncode != 0:
                _fail("the rest of the release did not apply", url, rest)
            if _scalar(url, RECORDED).split() != pending:
                _fail("the ledger does not match the checkout", url)
            print(f"applied the rest, through {pending[-1]}")

            verify = _applier(url, folder, "--mode", "verify")
            if verify.returncode != 0:
                _fail("verify found a sha256 mismatch", url, verify)
            print("verify agrees with every checksum")

            broken = folder / f"{int(versions[-1]) + 1:04d}_broken.sql"
            broken.write_text("create table public.qa_partial_marker (i int);\nselect 1/0;\n")
            failed = _applier(url, folder)
            if failed.returncode == 0 or "division by zero" not in failed.stderr:
                _fail("the broken file did not fail", url, failed)
            if _scalar(url, "select to_regclass('public.qa_partial_marker') is null") != "t" or _scalar(url, RECORDED).split() != pending:
                _fail("the broken file left a table or a ledger row", url)
            print("a broken file rolls back whole")
        print("release rehearsal ok")
    finally:
        rt._psql(admin, f"drop database if exists {rt.SCRATCH} with (force)")


if __name__ == "__main__":
    main()
