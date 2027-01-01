#!/usr/bin/env python3
"""Run one rollback. DATABASE_URL is not printed.

0015 has its own BEGIN/COMMIT, so it is not wrapped in psql -1.
0016 and 0017 have no transaction of their own, so they run under psql -1.
--force-data-loss is the only way past a refusal that would destroy rows.

The version is removed from supabase_migrations.schema_migrations and
private.migration_checksums as well. The applier skips a recorded version, so
a row left behind would stop a fixed file from ever being applied. 0016 and
0017 do this in the same transaction. 0015 commits its own SQL first.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
FILES = {
    "0015": ROOT / "supabase" / "rollbacks" / "0015_driver_tips.sql",
    "0016": ROOT / "supabase" / "rollbacks" / "0016_laundry_payment_ledger.sql",
    "0017": ROOT / "supabase" / "rollbacks" / "0017_push_outbox.sql",
}
OWN_TRANSACTION = {"0015"}


def _forget_sql(version: str) -> str:
    """version is one of the FILES keys, never user text."""
    return (
        "do $forget$ begin "
        "if to_regclass('private.migration_checksums') is not null then "
        f"execute $q$delete from private.migration_checksums where version = '{version}'$q$; end if; "
        "if to_regclass('supabase_migrations.schema_migrations') is not null then "
        f"execute $q$delete from supabase_migrations.schema_migrations where version = '{version}'$q$; end if; "
        "end $forget$;"
    )


def _redact(text: str, url: str) -> str:
    text = text.replace(url, "[DATABASE_URL]")
    parts = urlparse(url)
    if parts.password:
        text = text.replace(parts.password, "[redacted]")
    if parts.username:
        text = text.replace(parts.username, "[user]")
    database = parts.path.lstrip("/")
    if database:
        text = text.replace(database, "[database]")
    return text


def main() -> None:
    args = sys.argv[1:]
    force = False
    previous_edge = False
    version = None
    for arg in args:
        if arg == "--force-data-loss":
            force = True
        elif arg == "--previous-edge-deployed":
            previous_edge = True
        elif version is None:
            version = arg
        else:
            print(f"refuse: unknown argument: {arg}", file=sys.stderr)
            sys.exit(2)
    if version not in FILES:
        print("usage: python3 scripts/rollback-migration.py 0015|0016|0017 [--force-data-loss]", file=sys.stderr)
        sys.exit(2)
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    path = FILES[version]
    text = path.read_text()
    has_tx = bool(re.search(r"(?m)^begin;\s*$", text) and re.search(r"(?m)^commit;\s*$", text))
    if version in OWN_TRANSACTION and not has_tx:
        print("refuse: 0015 rollback lost its own transaction", file=sys.stderr)
        sys.exit(1)
    if version == "0017" and not previous_edge:
        print(
            "refuse: deploy the previous send-push before rolling back 0017, then pass --previous-edge-deployed",
            file=sys.stderr,
        )
        sys.exit(1)
    if version not in OWN_TRANSACTION and has_tx:
        print(f"refuse: {version} rollback has its own transaction and must not use psql -1", file=sys.stderr)
        sys.exit(1)
    cmd = [
        "psql",
        url,
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-v",
        "force_data_loss=" + ("on" if force else "off"),
        "-f",
        str(path),
        "-c",
        _forget_sql(version),
    ]
    if version not in OWN_TRANSACTION:
        cmd.insert(2, "--single-transaction")
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        err = _redact(proc.stderr, url)
        lines = [line for line in err.splitlines() if line.strip() and not line.strip().startswith("^")]
        chosen = next((line for line in lines if "ERROR:" in line or line.startswith("refuse:")), lines[-1] if lines else "psql failed")
        if not chosen.startswith("refuse:"):
            chosen = "refuse: " + chosen
        print(chosen, file=sys.stderr)
        sys.exit(proc.returncode)
    how = "without psql -1" if version in OWN_TRANSACTION else "under psql -1"
    print(f"rolled back {version} {how}, and removed it from the ledger")


if __name__ == "__main__":
    main()
