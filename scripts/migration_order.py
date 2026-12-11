"""Shared rule for applying numbered migrations in order.

Versions come from the files in supabase/migrations. scripts/apply_migs.py
has two modes.

--mode apply is the default and the deploy gate, together with merge order.
The files must be contiguous from 0001 except numbers listed in
scripts/retired-migration-versions.txt. A retired number above the highest
file is not a gap. A file that uses a retired number is refused. Nothing
pending may sit below the highest version recorded on the target, and every
recorded version must have a file in the checkout.

--mode pr is for CI. It compares this checkout with the base branch
(origin/main, or the PR base ref). New files must be numbered above every
file on the base, with no duplicates, no retired numbers, and no malformed
names. A gap between the base's top file and the PR's files is allowed only
in this mode, and is printed as a warning that names the numbers expected
from other PRs.

0019 and 0023 are retired. Shop takes the next free number when its PR
opens. A new migration is the next file at the end of the sequence. See
docs/BACKEND.md.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

PREFIX = re.compile(r"^(\d+)_")
ROOT = Path(__file__).resolve().parent.parent
RETIRED_PATH = Path(__file__).resolve().parent / "retired-migration-versions.txt"


class CatalogError(Exception):
    """One-line refusal. No traceback."""

    def __init__(self, message: str):
        if "\n" in message:
            raise ValueError("catalog errors are one line")
        super().__init__(message)
        self.message = message


def migrations_folder(root: Path | None = None) -> Path:
    override = os.environ.get("MIGRATIONS_DIR", "").strip()
    if override:
        return Path(override)
    base = ROOT if root is None else root
    return base / "supabase" / "migrations"


def retired_file() -> Path:
    override = os.environ.get("RETIRED_VERSIONS_FILE", "").strip()
    if override:
        return Path(override)
    return RETIRED_PATH


def parse_retired(text: str) -> set[int]:
    """Retired version numbers. A bad line raises CatalogError."""
    found: set[int] = set()
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) != 1 or not parts[0].isdigit():
            raise CatalogError(f"refuse: malformed retired migration version line: {raw.strip()}")
        number = int(parts[0])
        if number in found:
            raise CatalogError(f"refuse: duplicate retired migration version {number:04d}")
        found.add(number)
    return found


def load_retired() -> set[int]:
    path = retired_file()
    if not path.is_file():
        raise CatalogError(f"refuse: missing retired migration list: {path.name}")
    return parse_retired(path.read_text())


def list_migrations(root: Path | None = None) -> list[tuple[int, str, Path]]:
    folder = migrations_folder(root)
    files: list[tuple[int, str, Path]] = []
    if not folder.is_dir():
        raise CatalogError(f"refuse: missing migrations directory: {folder}")
    for path in sorted(folder.glob("*.sql")):
        match = PREFIX.match(path.name)
        if not match:
            raise CatalogError(f"refuse: malformed migration filename: {path.name}")
        files.append((int(match.group(1)), match.group(1), path))
    return files


def duplicate_prefix_line(files: list[tuple[int, str, Path]]) -> str | None:
    groups: dict[str, list[str]] = {}
    for _, text, path in files:
        groups.setdefault(text, []).append(path.name)
    dupes = {prefix: names for prefix, names in groups.items() if len(names) > 1}
    if not dupes:
        return None
    parts = [f"{prefix} ({', '.join(names)})" for prefix, names in sorted(dupes.items())]
    return "refuse: duplicate migration prefix " + "; ".join(parts)


def file_gaps(files: list[tuple[int, str, Path]], retired: set[int]) -> list[int]:
    """Holes from 0001 through the highest file. Retired numbers above that file are ignored."""
    numbers = {num for num, _, _ in files}
    if not numbers:
        return []
    top = max(numbers)
    return [num for num in range(1, top + 1) if num not in numbers and num not in retired]


def migrations_at_ref(ref: str) -> list[tuple[int, str, Path]]:
    """Migration files on a git ref. A bad name is a one-line refusal."""
    proc = subprocess.run(
        ["git", "ls-tree", "-r", "--name-only", ref, "supabase/migrations"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        detail = proc.stderr.strip().splitlines()
        reason = detail[-1] if detail else f"cannot read {ref}"
        raise CatalogError(f"refuse: cannot read migrations on {ref}: {reason}")
    files: list[tuple[int, str, Path]] = []
    for line in proc.stdout.splitlines():
        name = Path(line).name
        if not name.endswith(".sql"):
            continue
        match = PREFIX.match(name)
        if not match:
            raise CatalogError(f"refuse: malformed migration filename: {name}")
        files.append((int(match.group(1)), match.group(1), Path(name)))
    return files


def pr_mode(
    head: list[tuple[int, str, Path]],
    base: list[tuple[int, str, Path]],
    retired: set[int],
) -> tuple[str | None, str | None]:
    """Return (refusal, warning). A gap above the base is a warning, not a refusal."""
    dupes = duplicate_prefix_line(head)
    if dupes:
        return dupes, None
    base_nums = {num for num, _, _ in base}
    new_files = [item for item in head if item[0] not in base_nums]
    top = max(base_nums) if base_nums else 0
    for num, _, path in new_files:
        if num in retired:
            return f"refuse {path.name}: {num:04d} is retired", None
        if top and num <= top:
            return f"refuse {path.name}: {num:04d} is not above every migration on the base", None
    warning = None
    if new_files and top:
        new_nums = {num for num, _, _ in new_files}
        expected = [
            num
            for num in range(top + 1, max(new_nums))
            if num not in new_nums and num not in retired
        ]
        if expected:
            warning = "warning: migration numbers expected from other PRs: " + ", ".join(
                f"{num:04d}" for num in expected
            )
    return None, warning


def checkout_block(files: list[tuple[int, str, Path]], retired: set[int], applied: set[str]) -> str | None:
    """Gaps, retired files, and recorded versions that have no file."""
    for num, _, path in files:
        if num in retired:
            return f"refuse {path.name}: {num:04d} is retired"
    gaps = file_gaps(files, retired)
    if gaps:
        return "refuse: migration files have a gap: " + ", ".join(f"{num:04d}" for num in gaps)
    numbers = {num for num, _, _ in files}
    missing = sorted(version for version in applied if not (version.isdigit() and int(version) in numbers))
    if missing:
        return "refuse: recorded versions with no file in this checkout: " + ", ".join(missing)
    return None


def highest_recorded(applied: set[str]) -> int | None:
    numbers = [int(version) for version in applied if version.isdigit()]
    if not numbers:
        return None
    return max(numbers)


def out_of_order(num: int, name: str, applied: set[str]) -> str | None:
    high = highest_recorded(applied)
    if high is not None and num < high:
        return f"refuse {name}: {num:04d} is lower than the highest recorded version {high:04d}"
    return None


def _run_apply(files: dict[str, str], retired: str, applied: str) -> subprocess.CompletedProcess[str]:
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "migrations"
        folder.mkdir()
        for name, body in files.items():
            (folder / name).write_text(body)
        retired_path = Path(tmp) / "retired.txt"
        retired_path.write_text(retired)
        env = os.environ.copy()
        env["MIGRATIONS_DIR"] = str(folder)
        env["RETIRED_VERSIONS_FILE"] = str(retired_path)
        env["APPLIED_VERSIONS"] = applied
        env.pop("DATABASE_URL", None)
        return subprocess.run(
            [sys.executable, str(Path(__file__).resolve().parent / "apply_migs.py"), "--check-only"],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
        )


def _one_line_failure(proc: subprocess.CompletedProcess[str], needle: str) -> None:
    err = proc.stderr
    if proc.returncode == 0 or "Traceback" in err or err.strip().count("\n") != 0 or needle not in err:
        raise SystemExit(f"expected one-line refusal containing {needle!r}, got {proc.returncode} {err!r} {proc.stdout!r}")


def _ok(proc: subprocess.CompletedProcess[str], *needles: str) -> None:
    if proc.returncode != 0 or "Traceback" in proc.stderr:
        raise SystemExit(f"expected success, got {proc.returncode} {proc.stderr!r} {proc.stdout!r}")
    for needle in needles:
        if needle not in proc.stdout:
            raise SystemExit(f"missing {needle!r} in {proc.stdout!r}")


def self_check() -> None:
    """G1–G10. The retired file is data; these cases do not pin a version in code."""
    load_retired()
    numbered = {f"{num:04d}_m.sql": "--\n" for num in range(1, 4)}
    _ok(
        _run_apply(numbered, "", ""),
        "would apply 0001_m.sql",
        "would apply 0002_m.sql",
        "would apply 0003_m.sql",
    )
    print("G1 ok")

    gap_files = {f"{num:04d}_m.sql": "--\n" for num in list(range(1, 10)) + list(range(11, 15))}
    recorded = ",".join(f"{num:04d}" for num in list(range(1, 10)) + list(range(11, 15)))
    _one_line_failure(_run_apply(gap_files, "", recorded), "0010")
    print("G2 ok")

    _one_line_failure(
        _run_apply({"0001_m.sql": "--\n", "0002_m.sql": "--\n"}, "", "0001,0009"),
        "0009",
    )
    print("G3 ok")

    _one_line_failure(
        _run_apply({"0001_m.sql": "--\n", "0023_qa_placeholder.sql": "--\n"}, "0023  # retired\n", "0001"),
        "is retired",
    )
    print("G4 ok")

    four = {f"{num:04d}_m.sql": "--\n" for num in range(1, 5)}
    _one_line_failure(_run_apply(four, "", "0004"), "lower than the highest recorded version 0004")
    print("G5 ok")

    _one_line_failure(_run_apply({"0001_m.sql": "--\n"}, "nope\n", ""), "malformed retired")
    print("G6 ok")

    _one_line_failure(_run_apply({"0001_m.sql": "--\n"}, "0023\n0023\n", ""), "duplicate retired")
    print("G7 ok")

    _one_line_failure(
        _run_apply({"0001_a.sql": "--\n", "0001_b.sql": "--\n"}, "", ""),
        "duplicate migration prefix",
    )
    print("G8 ok")

    _one_line_failure(_run_apply({"notes.sql": "--\n"}, "", ""), "malformed migration filename")
    print("G9 ok")

    sequence = {f"{num:04d}_m.sql": "--\n" for num in list(range(1, 23)) + [24]}
    applied = ",".join(f"{num:04d}" for num in range(1, 23))
    proc = _run_apply(sequence, "0023  # retired 2026-12-10, Shop renumbered\n", applied)
    _ok(proc, "would apply 0024_m.sql")
    if "would apply 0001" in proc.stdout or "0023" in proc.stderr:
        raise SystemExit(f"G10 applied the wrong files: {proc.stdout!r} {proc.stderr!r}")
    print("G10 ok")

    through_26 = {f"{num:04d}_m.sql": "--\n" for num in range(1, 27)}
    proc = _run_apply(through_26, "0099  # retired\n", "")
    _ok(proc, "would apply 0026_m.sql")
    if "0027" in proc.stderr or "0098" in proc.stderr or "0099" in proc.stderr:
        raise SystemExit(f"retired 0099 was treated as a gap: {proc.stderr!r}")
    refused = _run_apply({"0001_m.sql": "--\n", "0099_too_high.sql": "--\n"}, "0099  # retired\n", "")
    _one_line_failure(refused, "0099 is retired")
    if "0027" in refused.stderr:
        raise SystemExit(f"0099 file refusal listed lower holes: {refused.stderr!r}")
    print("G11 ok")

    base_files = [(num, f"{num:04d}", Path(f"{num:04d}_m.sql")) for num in range(1, 25)]
    head_files = base_files + [(26, "0026", Path("0026_m.sql")), (28, "0028", Path("0028_m.sql"))]
    reason, warning = pr_mode(head_files, base_files, {19, 23})
    if reason is not None or warning is None or "0025" not in warning or "0027" not in warning:
        raise SystemExit(f"pr-mode warning: {reason!r} {warning!r}")
    if "0019" in warning or "0023" in warning:
        raise SystemExit(f"pr-mode warning listed retired numbers: {warning}")
    low_base = [(1, "0001", Path("0001_m.sql")), (10, "0010", Path("0010_m.sql"))]
    low = low_base + [(5, "0005", Path("0005_m.sql"))]
    reason, _warning = pr_mode(low, low_base, set())
    if reason is None or "not above every migration on the base" not in reason:
        raise SystemExit(f"pr-mode allowed a low number: {reason!r}")
    print("G12 ok")
    print("12/12")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv if argv is None else argv)
    try:
        if len(args) >= 2 and args[1] == "--check-retired":
            if len(args) != 3:
                print("refuse: --check-retired needs a file", file=sys.stderr)
                return 1
            parse_retired(Path(args[2]).read_text())
            return 0
        self_check()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
