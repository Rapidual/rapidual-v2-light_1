#!/usr/bin/env python3
"""Hosted migration apply. Same refusal as scripts/apply-migrations.sh.

DATABASE_URL is the target connection and is never printed.
Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from migration_order import CatalogError, duplicate_prefixes, list_migrations, refusal

ROOT = Path(__file__).resolve().parent.parent


def versions_on_target() -> set[str]:
    if "APPLIED_VERSIONS" in os.environ:
        raw = os.environ["APPLIED_VERSIONS"].strip()
        if not raw:
            return set()
        return {part.strip() for part in raw.split(",") if part.strip()}
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        print("Set DATABASE_URL, or APPLIED_VERSIONS for --check-only.", file=sys.stderr)
        sys.exit(2)
    proc = subprocess.run(
        [
            "psql",
            url,
            "-v",
            "ON_ERROR_STOP=1",
            "-At",
            "-c",
            "select version from supabase_migrations.schema_migrations",
        ],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        err = proc.stderr.strip() or "could not read schema_migrations"
        print(err, file=sys.stderr)
        sys.exit(proc.returncode)
    return {line.strip() for line in proc.stdout.splitlines() if line.strip()}


def main() -> None:
    try:
        _apply()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        sys.exit(1)


def _apply() -> None:
    check_only = "--check-only" in sys.argv
    os.chdir(ROOT)
    try:
        files = list_migrations(ROOT)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

    dupes = duplicate_prefixes(files)
    if dupes:
        print("duplicate migration prefixes:", file=sys.stderr)
        for prefix, names in sorted(dupes.items()):
            print(f"  {prefix}: {', '.join(names)}", file=sys.stderr)
        sys.exit(1)

    applied = versions_on_target()
    pending = [(num, text, path) for num, text, path in files if text not in applied]
    if not pending:
        print("migrations are in sync")
        return

    for num, text, path in pending:
        reason = refusal(num, path.name, files, applied)
        if reason:
            print(reason, file=sys.stderr)
            sys.exit(1)
        if check_only:
            print(f"would apply {path.name}")
            applied.add(text)
            continue
        url = os.environ["DATABASE_URL"]
        proc = subprocess.run(
            ["psql", url, "-v", "ON_ERROR_STOP=1", "-f", str(path)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            print(proc.stderr.strip() or f"failed to apply {path.name}", file=sys.stderr)
            sys.exit(proc.returncode)
        mark = subprocess.run(
            [
                "psql",
                url,
                "-v",
                "ON_ERROR_STOP=1",
                "-c",
                "insert into supabase_migrations.schema_migrations (version) "
                "values ('" + text + "') on conflict do nothing",
            ],
            capture_output=True,
            text=True,
        )
        if mark.returncode != 0:
            print(mark.stderr.strip() or f"failed to record {text}", file=sys.stderr)
            sys.exit(mark.returncode)
        applied.add(text)
        print(f"applied {path.name}")


if __name__ == "__main__":
    main()
