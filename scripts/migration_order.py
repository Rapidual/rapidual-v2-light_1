"""Shared rule for applying numbered migrations in order.

Both the operator script and the hosted applier call this. A file is refused
when the target already has a higher version and not this one, when a
lower-numbered file in this checkout is not already on the target, and 0015
is refused until 0013 and 0014 are on the target even if those files are not
in this checkout. duplicate_prefixes is the one duplicate-prefix check.

scripts/required-migration-versions.txt is the gapless list of versions that
must be on the target or in this checkout. A hole such as 0010, absent from
both, fails check-only even when a later number is already recorded.
"""

from __future__ import annotations

import re
from pathlib import Path

RESERVED_BEFORE = {15: (13, 14)}
PREFIX = re.compile(r"^(\d+)_")
REQUIRED_PATH = Path(__file__).resolve().parent / "required-migration-versions.txt"


def list_migrations(root: Path) -> list[tuple[int, str, Path]]:
    files: list[tuple[int, str, Path]] = []
    for path in sorted((root / "supabase" / "migrations").glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            raise ValueError(f"migration filename must start with digits: {path.name}")
        files.append((int(match.group(1)), match.group(1), path))
    return files


def required_version_numbers() -> list[int]:
    """Contiguous versions from scripts/required-migration-versions.txt."""
    numbers: list[int] = []
    for line in REQUIRED_PATH.read_text().splitlines():
        text = line.split("#", 1)[0].strip()
        if not text:
            continue
        if not text.isdigit():
            raise ValueError(f"required migration version is not numeric: {text}")
        numbers.append(int(text))
    if numbers != list(range(numbers[0], numbers[-1] + 1)):
        raise ValueError("required migration versions have a gap")
    return numbers


def missing_required_before(
    num: int, files: list[tuple[int, str, Path]], applied: set[str]
) -> list[int]:
    """Required versions below num that are neither recorded nor in this checkout."""
    present = {item for item, _, _ in files}
    present.update(int(version) for version in applied if version.isdigit())
    return [item for item in required_version_numbers() if item < num and item not in present]


def duplicate_prefixes(files: list[tuple[int, str, Path]]) -> dict[str, list[str]]:
    """Same grouping as scripts/check-migration-prefixes.py."""
    groups: dict[str, list[str]] = {}
    for _, text, path in files:
        groups.setdefault(text, []).append(path.name)
    return {prefix: names for prefix, names in groups.items() if len(names) > 1}


def refusal(num: int, name: str, files: list[tuple[int, str, Path]], applied: set[str]) -> str | None:
    """Return the refuse line for this file, or None when it may be applied."""
    higher = sorted(
        (version for version in applied if version.isdigit() and int(version) > num),
        key=int,
    )
    if higher:
        return f"refuse {name}: target already has {', '.join(higher)} but not {num:04d}"
    gaps = missing_required_before(num, files, applied)
    if gaps:
        return (
            f"refuse {name}: required versions missing from the target and this checkout: "
            + ", ".join(f"{item:04d}" for item in gaps)
        )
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


def self_check() -> None:
    """Offline checks for gaps, a higher recorded version, and duplicate prefixes."""
    numbers = required_version_numbers()
    if numbers != list(range(1, 25)):
        raise SystemExit(f"required versions must be 0001 through 0024 with no gaps: {numbers}")
    root = Path(__file__).resolve().parent.parent
    for num, _, path in list_migrations(root):
        if num not in numbers:
            raise SystemExit(f"{path.name} is not in the required version list")
    dupes = duplicate_prefixes(
        [
            (15, "0015", Path("0015_a.sql")),
            (15, "0015", Path("0015_b.sql")),
        ]
    )
    if sorted(dupes) != ["0015"] or len(dupes["0015"]) != 2:
        raise SystemExit(f"duplicate prefix check failed: {dupes}")
    applied = {f"{item:04d}" for item in (1, 2, 3, 4, 5, 6, 8, 9)} | {"0023", "0024"}
    files = [(item, f"{item:04d}", Path(f"{item:04d}_x.sql")) for item in (1, 2, 3, 4, 5, 6, 8, 9, 15)]
    message = refusal(15, "0015_driver_tips.sql", files, applied)
    if message is None or "0023" not in message or "0024" not in message or "0015" not in message:
        raise SystemExit(f"higher-version refusal failed: {message}")
    # 0010_push.sql is gone, and 0001–0009 plus 0011–0014 are recorded.
    recorded = {f"{item:04d}" for item in list(range(1, 10)) + list(range(11, 15))}
    checkout = [
        (item, f"{item:04d}", Path(f"{item:04d}_x.sql"))
        for item in list(range(1, 10)) + list(range(11, 16))
    ]
    gaps = missing_required_before(15, checkout, recorded)
    if gaps != [10]:
        raise SystemExit(f"0010 gap was not reported: {gaps}")


if __name__ == "__main__":
    self_check()
