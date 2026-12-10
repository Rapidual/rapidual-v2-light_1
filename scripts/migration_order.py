"""Shared rule for applying numbered migrations in order.

Both the operator script and the hosted applier call this. A file is refused
when its number is not on scripts/required-migration-versions.txt, when that
number is reserved, when the target already has a higher version and not this
one, or when a lower required number is neither recorded nor in this checkout.
Reserved numbers are skipped by the gap check. duplicate_prefixes is the one
duplicate-prefix check.

Adding a version
----------------
Append the next number to scripts/required-migration-versions.txt in the same
commit as supabase/migrations/NNNN_*.sql. The list stays contiguous from 0001.
To hold a number with no file yet, write `NNNN reserved <why>`. Gap checks
skip that number. Do not add NNNN_*.sql while the line still says reserved:
check-only refuses it. The commit that adds the file deletes the word
reserved. The Shop hold-then-capture PR does that for 0023.

0025 is required because #35 adds 0025_laundry_charge_followups.sql. This
checkout has no 0025 file. That does not block a lower pending file. Only
lower gaps matter. See docs/BACKEND.md.
"""

from __future__ import annotations

import re
from pathlib import Path

RESERVED_BEFORE = {15: (13, 14)}
PREFIX = re.compile(r"^(\d+)_")
VERSION_LINE = re.compile(r"^(\d+)(?:\s+reserved(?:\s+(.*))?)?$")
REQUIRED_PATH = Path(__file__).resolve().parent / "required-migration-versions.txt"


def list_migrations(root: Path) -> list[tuple[int, str, Path]]:
    files: list[tuple[int, str, Path]] = []
    for path in sorted((root / "supabase" / "migrations").glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            raise ValueError(f"migration filename must start with digits: {path.name}")
        files.append((int(match.group(1)), match.group(1), path))
    return files


def version_catalog() -> tuple[list[int], dict[int, str]]:
    """Every version from 0001, and the reserved ones with their reason.

    The number list is contiguous. Reserved numbers are in that list and also
    in the reason map. A reserved number is not a gap.
    """
    numbers: list[int] = []
    reserved: dict[int, str] = {}
    for line in REQUIRED_PATH.read_text().splitlines():
        text = line.split("#", 1)[0].strip()
        if not text:
            continue
        match = VERSION_LINE.match(text)
        if not match:
            raise ValueError(f"required migration version is not numeric: {text}")
        number = int(match.group(1))
        numbers.append(number)
        if match.group(0) != match.group(1):
            reserved[number] = (match.group(2) or "").strip()
    if not numbers or numbers != list(range(1, numbers[-1] + 1)):
        raise ValueError("required migration versions must be contiguous from 0001")
    return numbers, reserved


def required_version_numbers() -> list[int]:
    """Versions that must be recorded or present. Reserved numbers are omitted."""
    numbers, reserved = version_catalog()
    return [number for number in numbers if number not in reserved]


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
    numbers, reserved = version_catalog()
    if num not in numbers:
        return f"refuse {name}: {num:04d} is not on the required version list"
    if num in reserved:
        why = reserved[num] or "no file yet"
        return (
            f"refuse {name}: {num:04d} is reserved ({why}); "
            "un-reserve it in the same commit that adds the migration file"
        )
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
    """Offline checks for gaps, reserved numbers, and duplicate prefixes."""
    numbers, reserved = version_catalog()
    if numbers != list(range(1, numbers[-1] + 1)) or numbers[0] != 1:
        raise SystemExit(f"required versions must be contiguous from 0001: {numbers}")
    if 23 not in reserved:
        raise SystemExit("0023 must stay reserved until the Shop migration adds its file")
    if 25 not in required_version_numbers():
        raise SystemExit("0025 must be required")
    root = Path(__file__).resolve().parent.parent
    checkout = list_migrations(root)
    checkout_numbers = {num for num, _, _ in checkout}
    if 25 in checkout_numbers:
        raise SystemExit("this branch must not carry 0025; #35 owns that file")
    for num, _, path in checkout:
        if num not in numbers:
            raise SystemExit(f"{path.name} is not on the required version list")
        if num in reserved:
            raise SystemExit(
                f"{path.name} uses reserved {num:04d}; "
                "un-reserve it in the same commit that adds the file"
            )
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
    partial = [
        (item, f"{item:04d}", Path(f"{item:04d}_x.sql"))
        for item in list(range(1, 10)) + list(range(11, 16))
    ]
    gaps = missing_required_before(15, partial, recorded)
    if gaps != [10]:
        raise SystemExit(f"0010 gap was not reported: {gaps}")
    # 0001–0022 recorded, 0023 reserved with no file, 0024 pending. 0025 is absent.
    recorded_through_22 = {f"{item:04d}" for item in range(1, 23)}
    message = refusal(24, "0024_live_charge_duplicates.sql", checkout, recorded_through_22)
    if message is not None:
        raise SystemExit(f"reserved 0023 blocked 0024: {message}")
    if 25 in missing_required_before(24, checkout, recorded_through_22):
        raise SystemExit("0025 was treated as a lower gap for 0024")
    placeholder = checkout + [(23, "0023", Path("0023_qa_placeholder.sql"))]
    message = refusal(23, "0023_qa_placeholder.sql", placeholder, recorded_through_22)
    if message is None or "reserved" not in message or "0023" not in message:
        raise SystemExit(f"reserved file was allowed: {message}")
    message = refusal(99, "0099_extra.sql", checkout + [(99, "0099", Path("0099_extra.sql"))], recorded_through_22)
    if message is None or "not on the required version list" not in message:
        raise SystemExit(f"unknown version was allowed: {message}")


if __name__ == "__main__":
    self_check()
