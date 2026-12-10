"""Shared rule for applying numbered migrations in order.

Both the operator script and the hosted applier call this. A file is refused
when a lower-numbered file in this checkout is not already on the target, and
0015 is refused until 0013 and 0014 are on the target even if those files are
not in this checkout.
"""

from __future__ import annotations

import re
from pathlib import Path

RESERVED_BEFORE = {15: (13, 14)}
PREFIX = re.compile(r"^(\d+)_")


def list_migrations(root: Path) -> list[tuple[int, str, Path]]:
    files: list[tuple[int, str, Path]] = []
    for path in sorted((root / "supabase" / "migrations").glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            raise ValueError(f"migration filename must start with digits: {path.name}")
        files.append((int(match.group(1)), match.group(1), path))
    return files


def refusal(num: int, name: str, files: list[tuple[int, str, Path]], applied: set[str]) -> str | None:
    """Return the refuse line for this file, or None when it may be applied."""
    missing_files = [
        f"{earlier:04d}"
        for earlier, _, _ in files
        if earlier < num and f"{earlier:04d}" not in applied
    ]
    missing_reserved = [
        f"{item:04d}"
        for item in RESERVED_BEFORE.get(num, ())
        if f"{item:04d}" not in applied
    ]
    if missing_reserved:
        return f"refuse {name}: target is missing {', '.join(missing_reserved)}"
    if missing_files:
        return (
            f"refuse {name}: lower migration numbers are not on the target: "
            + ", ".join(missing_files)
        )
    return None
