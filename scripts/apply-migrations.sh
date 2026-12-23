#!/usr/bin/env bash
# Apply supabase/migrations in numeric order.
# Refuses to apply a file when a lower-numbered migration is not on the target.
# 0013 and 0014 are reserved and must already be applied before 0015, even when
# those files are not in this checkout, so 0015 cannot reach hosted first.
#
# Connection: DATABASE_URL. The URL is never printed.
# Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
#   (no database connection).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

exec python3 - "$@" <<'PY'
import os
import re
import subprocess
import sys
from pathlib import Path

RESERVED_BEFORE = {15: (13, 14)}
PREFIX = re.compile(r"^(\d+)_")


def versions_on_target():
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


def main():
    check_only = "--check-only" in sys.argv
    files = []
    for path in sorted(Path("supabase/migrations").glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            print(f"migration filename must start with digits: {path.name}", file=sys.stderr)
            sys.exit(1)
        files.append((int(match.group(1)), match.group(1), path))

    applied = versions_on_target()
    pending = [(num, text, path) for num, text, path in files if text not in applied]
    if not pending:
        print("migrations are in sync")
        return

    for num, text, path in pending:
        # Lower files in this directory are applied earlier in this same loop.
        missing_files = [
            f"{earlier:04d}"
            for earlier, _, _ in files
            if earlier < num and f"{earlier:04d}" not in applied
        ]
        required = RESERVED_BEFORE.get(num, ())
        missing_reserved = [f"{item:04d}" for item in required if f"{item:04d}" not in applied]
        if missing_reserved:
            print(
                f"refuse {path.name}: target is missing {', '.join(missing_reserved)}",
                file=sys.stderr,
            )
            sys.exit(1)
        if missing_files:
            names = ", ".join(str(item) for item in missing_files)
            print(f"refuse {path.name}: lower migration numbers are not on the target: {names}", file=sys.stderr)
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
                "insert into supabase_migrations.schema_migrations (version) values (" + "'" + text + "'" + ") on conflict do nothing",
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
PY
