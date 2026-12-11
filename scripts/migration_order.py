"""Shared rule for applying numbered migrations in order.

Both the operator script and the hosted applier call this. A file is refused
when its number is not on scripts/required-migration-versions.txt, when that
number is retired, when the target already has a higher version and not this
one, or when a lower required number is neither recorded nor in this checkout.
Retired numbers are skipped by the gap check. duplicate_prefixes is the one
duplicate-prefix check.

The list file is the only source of versions and statuses. This module does
not special-case a number.

Adding a version
----------------
A number is never reused. Once a higher number exists on hosted, a lower
number is not applied out of order. A new migration always takes the next
number at the end of scripts/required-migration-versions.txt, added in the
same commit as supabase/migrations/NNNN_*.sql. The list stays contiguous
from 0001.

`NNNN retired` keeps that number in the sequence. Gap checks skip it forever,
and a file with that number is refused. See docs/BACKEND.md.
"""

from __future__ import annotations

import re
import subprocess
import sys
import tempfile
from pathlib import Path

PREFIX_RE = re.compile(r"^(\d+)_")
REQUIRED_PATH = Path(__file__).resolve().parent / "required-migration-versions.txt"

Catalog = tuple[list[int], set[int]]


class CatalogError(Exception):
    """One-line refusal for a bad version list. No traceback."""

    def __init__(self, message: str):
        if "\n" in message:
            raise ValueError("catalog errors are one line")
        super().__init__(message)
        self.message = message


def list_migrations(root: Path) -> list[tuple[int, str, Path]]:
    files: list[tuple[int, str, Path]] = []
    for path in sorted((root / "supabase" / "migrations").glob("*.sql")):
        match = PREFIX_RE.match(path.name)
        if not match:
            raise ValueError(f"migration filename must start with digits: {path.name}")
        files.append((int(match.group(1)), match.group(1), path))
    return files


def parse_catalog(text: str) -> Catalog:
    """Read a version list. A bad line raises CatalogError with one line."""
    numbers: list[int] = []
    retired: set[int] = set()
    seen: set[int] = set()
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) == 1 and parts[0].isdigit():
            number = int(parts[0])
            status = None
        elif len(parts) == 2 and parts[0].isdigit():
            number = int(parts[0])
            status = parts[1]
            if status != "retired":
                raise CatalogError(f"refuse: unknown migration version status: {line}")
        else:
            raise CatalogError(f"refuse: malformed migration version line: {line}")
        if number in seen:
            raise CatalogError(f"refuse: duplicate migration version {number:04d}")
        seen.add(number)
        numbers.append(number)
        if status == "retired":
            retired.add(number)
    if not numbers or numbers != list(range(1, numbers[-1] + 1)):
        raise CatalogError("refuse: required migration versions must be contiguous from 0001")
    return numbers, retired


def version_catalog() -> Catalog:
    """The committed list. Retired numbers are in the sequence and not gaps."""
    return parse_catalog(REQUIRED_PATH.read_text())


def required_version_numbers() -> list[int]:
    """Versions that must be recorded or present. Retired numbers are omitted."""
    numbers, retired = version_catalog()
    return [number for number in numbers if number not in retired]


def missing_required_before(
    num: int,
    files: list[tuple[int, str, Path]],
    applied: set[str],
    catalog: Catalog | None = None,
) -> list[int]:
    """Required versions below num that are neither recorded nor in this checkout."""
    numbers, retired = version_catalog() if catalog is None else catalog
    present = {item for item, _, _ in files}
    present.update(int(version) for version in applied if version.isdigit())
    required = [item for item in numbers if item not in retired]
    return [item for item in required if item < num and item not in present]


def duplicate_prefixes(files: list[tuple[int, str, Path]]) -> dict[str, list[str]]:
    """Same grouping as scripts/check-migration-prefixes.py."""
    groups: dict[str, list[str]] = {}
    for _, text, path in files:
        groups.setdefault(text, []).append(path.name)
    return {prefix: names for prefix, names in groups.items() if len(names) > 1}


def refusal(
    num: int,
    name: str,
    files: list[tuple[int, str, Path]],
    applied: set[str],
    catalog: Catalog | None = None,
) -> str | None:
    """Return the refuse line for this file, or None when it may be applied."""
    numbers, retired = version_catalog() if catalog is None else catalog
    if num not in numbers:
        return f"refuse {name}: {num:04d} is not on the required version list"
    if num in retired:
        return f"refuse {name}: {num:04d} is retired"
    higher = sorted(
        (version for version in applied if version.isdigit() and int(version) > num),
        key=int,
    )
    if higher:
        return f"refuse {name}: target already has {', '.join(higher)} but not {num:04d}"
    gaps = missing_required_before(num, files, applied, catalog=(numbers, retired))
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
    if missing_files:
        return (
            f"refuse {name}: lower migration numbers are not on the target: "
            + ", ".join(missing_files)
        )
    return None


def _assert_list_refusal(body: str, needle: str) -> None:
    """A bad list exits 1 with one line and no traceback."""
    try:
        parse_catalog(body)
    except CatalogError as exc:
        if needle not in exc.message or "\n" in exc.message or "Traceback" in exc.message:
            raise SystemExit(f"bad list refusal: {exc.message}")
    else:
        raise SystemExit(f"bad list was accepted: {body!r}")
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as handle:
        handle.write(body)
        path = handle.name
    proc = subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), "--check-list", path],
        capture_output=True,
        text=True,
    )
    Path(path).unlink(missing_ok=True)
    if proc.returncode == 0 or "Traceback" in proc.stderr or proc.stderr.strip().count("\n") != 0:
        raise SystemExit(f"check-list {needle!r} was not a one-line refusal: {proc.returncode} {proc.stderr!r}")
    if needle not in proc.stderr:
        raise SystemExit(f"check-list missed {needle!r}: {proc.stderr!r}")


def self_check() -> None:
    """Offline checks. Version numbers and statuses come from the list file."""
    numbers, retired = version_catalog()
    if numbers != list(range(1, numbers[-1] + 1)) or numbers[0] != 1:
        raise SystemExit(f"required versions must be contiguous from 0001: {numbers}")
    root = Path(__file__).resolve().parent.parent
    checkout = list_migrations(root)
    for num, _, path in checkout:
        if num not in numbers:
            raise SystemExit(f"{path.name} is not on the required version list")
        if num in retired:
            raise SystemExit(f"refuse {path.name}: {num:04d} is retired")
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
    recorded = {f"{item:04d}" for item in list(range(1, 10)) + list(range(11, 15))}
    partial = [
        (item, f"{item:04d}", Path(f"{item:04d}_x.sql"))
        for item in list(range(1, 10)) + list(range(11, 16))
    ]
    gaps = missing_required_before(15, partial, recorded)
    if gaps != [10]:
        raise SystemExit(f"0010 gap was not reported: {gaps}")
    sample = parse_catalog("0001\n0002 retired\n0003\n")
    sample_files = [(1, "0001", Path("0001_a.sql")), (3, "0003", Path("0003_a.sql"))]
    if refusal(3, "0003_a.sql", sample_files, {"0001"}, catalog=sample) is not None:
        raise SystemExit("a retired number blocked a higher file")
    retired_file = refusal(
        2,
        "0002_retired.sql",
        sample_files + [(2, "0002", Path("0002_retired.sql"))],
        {"0001"},
        catalog=sample,
    )
    if retired_file != "refuse 0002_retired.sql: 0002 is retired":
        raise SystemExit(f"retired file message: {retired_file}")
    message = refusal(99, "0099_extra.sql", checkout + [(99, "0099", Path("0099_extra.sql"))], set())
    if message is None or "not on the required version list" not in message:
        raise SystemExit(f"unknown version was allowed: {message}")
    _assert_list_refusal("nope\n", "malformed")
    _assert_list_refusal("0001\n0001\n", "duplicate")
    _assert_list_refusal("0001 reserved\n", "unknown")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv if argv is None else argv)
    try:
        if len(args) >= 2 and args[1] == "--check-list":
            if len(args) != 3:
                print("refuse: --check-list needs a file", file=sys.stderr)
                return 1
            parse_catalog(Path(args[2]).read_text())
            return 0
        self_check()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
