#!/usr/bin/env python3
"""Fail when two files in supabase/migrations share a numeric version prefix.

Supabase records the leading digits as the migration version. A second file
with the same prefix is skipped or rejected after the first one is applied.
Hosted already has 0012_pg_net_schema_fix, so another 0012_*.sql collides.
"""

from __future__ import annotations

import sys
from pathlib import Path

from migration_order import duplicate_prefixes, list_migrations

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    if not (ROOT / "supabase" / "migrations").is_dir():
        print("missing supabase/migrations", file=sys.stderr)
        return 1
    try:
        files = list_migrations(ROOT)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    duplicates = duplicate_prefixes(files)
    if duplicates:
        print("duplicate migration prefixes:", file=sys.stderr)
        for prefix, names in sorted(duplicates.items()):
            print(f"  {prefix}: {', '.join(names)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
