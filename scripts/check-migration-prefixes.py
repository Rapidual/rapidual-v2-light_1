#!/usr/bin/env python3
"""Fail when two files in supabase/migrations share a numeric version prefix.

Supabase records the leading digits as the migration version. A second file
with the same prefix is skipped or rejected after the first one is applied.
Hosted already has 0012_pg_net_schema_fix, so another 0012_*.sql collides.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path("supabase/migrations")
PREFIX = re.compile(r"^(\d+)_")


def main() -> int:
    if not ROOT.is_dir():
        print(f"missing {ROOT}", file=sys.stderr)
        return 1
    groups: dict[str, list[str]] = {}
    for path in sorted(ROOT.glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            print(f"migration filename must start with digits and an underscore: {path.name}", file=sys.stderr)
            return 1
        groups.setdefault(match.group(1), []).append(path.name)
    duplicates = {prefix: names for prefix, names in groups.items() if len(names) > 1}
    if duplicates:
        print("duplicate migration prefixes:", file=sys.stderr)
        for prefix, names in sorted(duplicates.items()):
            print(f"  {prefix}: {', '.join(names)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
