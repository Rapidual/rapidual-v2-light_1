"""Shared rule for applying numbered migrations in order.

Versions come from the files in supabase/migrations. scripts/apply_migs.py
has two modes.

--mode apply is the default and the deploy gate, together with merge order.
The files must be contiguous from 0001 except numbers listed in
scripts/retired-migration-versions.txt. A retired number above the highest
file is not a gap. A file that uses a retired number is refused. Nothing
pending may sit below the highest version recorded on the target, and every
recorded version must have a file in the checkout.

--mode pr is for CI. It compares this checkout with the pull request's
base sha (a push that is not a pull request uses origin/main). New files
must be numbered above every file on that commit, unless the number is a
reserved gap the base left open. The version is the
integer in the leading digits, and the name must be exactly four digits.
A gap above the base is a refusal. Retired numbers are not gaps, and neither is a
number in scripts/reserved-migration-versions.txt: another open pull request holds it.
Only this mode allows that. A deploy refuses until the reserved file is here, unless
ALLOW_RESERVED_GAP=1, which CI sets for its throwaway databases. A migration that already exists on
that base sha or on origin/main is frozen: a modify, rename, or delete is
refused by comparing git blob ids.

0019, 0021, 0022, 0023, 0029, and 0033 are retired. Shop takes the next free
number when its PR opens. A new migration is the next file at the end of
the sequence. See docs/BACKEND.md.

Two files whose SQL is the same after comments and whitespace are removed
are refused in both modes. A later migration that reinstalls the same
function is not a duplicate: 0009, 0015, and 0024 each install
protect_order_payment_fields on purpose.
"""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

PREFIX = re.compile(r"^(\d+)_.+\.sql$")
ROOT = Path(__file__).resolve().parent.parent
RETIRED_PATH = Path(__file__).resolve().parent / "retired-migration-versions.txt"


RESERVED_PATH = Path(__file__).resolve().parent / "reserved-migration-versions.txt"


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


def load_reserved() -> set[int]:
    """Numbers another open pull request holds. The same format as the retired list."""
    if os.environ.get("RETIRED_VERSIONS_FILE", "").strip() or not RESERVED_PATH.is_file():
        return set()
    return parse_retired(RESERVED_PATH.read_text())


def reserved_at_ref(ref: str) -> set[int]:
    """Reserved numbers on a commit. An older base without the list holds none."""
    proc = subprocess.run(
        ["git", "show", f"{ref}:scripts/reserved-migration-versions.txt"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        return set()
    return parse_retired(proc.stdout)


def reserved_gap_allowed() -> bool:
    """For a throwaway database only. A deploy never sets this."""
    return os.environ.get("ALLOW_RESERVED_GAP", "").strip() == "1"


def migration_name_error(names: list[str]) -> str | None:
    """Numeric duplicates, then the 4-digit name rule. 026 and 0026 are the same version."""
    parsed: list[tuple[int, str, str]] = []
    for name in names:
        match = PREFIX.match(name)
        if not match:
            return f"refuse: malformed migration filename: {name}"
        digits = match.group(1)
        parsed.append((int(digits), digits, name))
    groups: dict[int, list[str]] = {}
    for number, _digits, name in parsed:
        groups.setdefault(number, []).append(name)
    dupes = {number: group for number, group in groups.items() if len(group) > 1}
    if dupes:
        parts = [f"{number:04d} ({', '.join(group)})" for number, group in sorted(dupes.items())]
        return "refuse: duplicate migration prefix " + "; ".join(parts)
    for _number, digits, name in parsed:
        if len(digits) != 4:
            return f"refuse: migration filename must use 4 digits: {name}"
    return None


def list_migrations(root: Path | None = None) -> list[tuple[int, str, Path]]:
    folder = migrations_folder(root)
    if not folder.is_dir():
        raise CatalogError(f"refuse: missing migrations directory: {folder}")
    paths = sorted(folder.glob("*.sql"))
    error = migration_name_error([path.name for path in paths])
    if error:
        raise CatalogError(error)
    files: list[tuple[int, str, Path]] = []
    for path in paths:
        match = PREFIX.match(path.name)
        assert match is not None
        number = int(match.group(1))
        files.append((number, f"{number:04d}", path))
    return files


def normalize_sql(text: str) -> str:
    """Comments and whitespace removed, so two copies of one migration compare equal."""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text).strip().lower()


def identical_sql_line(files: list[tuple[int, str, Path]]) -> str | None:
    """Refuse two files with the same SQL. Function reinstalls are not this check."""
    seen: dict[str, str] = {}
    for _num, _version, path in files:
        if not path.is_file():
            continue
        normalized = normalize_sql(path.read_text())
        # A comment-only file has no SQL. Numbered fixtures use that as a placeholder.
        if not normalized:
            continue
        digest = hashlib.sha1(normalized.encode()).hexdigest()
        if digest in seen:
            return f"refuse: identical SQL (comments ignored): {seen[digest]} == {path.name}"
        seen[digest] = path.name
    return None


def identical_sha256_line(files: list[tuple[int, str, Path]]) -> str | None:
    """Refuse two files with the same raw bytes. Comment-only placeholders are skipped."""
    seen: dict[str, str] = {}
    for _num, _version, path in files:
        if not path.is_file():
            continue
        if not normalize_sql(path.read_bytes().decode("utf-8", "replace")):
            continue
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest in seen:
            return f"refuse: identical sha256: {seen[digest]} == {path.name}"
        seen[digest] = path.name
    return None


def duplicate_prefix_line(files: list[tuple[int, str, Path]]) -> str | None:
    groups: dict[int, list[str]] = {}
    for number, _text, path in files:
        groups.setdefault(number, []).append(path.name)
    dupes = {number: names for number, names in groups.items() if len(names) > 1}
    if not dupes:
        return None
    parts = [f"{number:04d} ({', '.join(names)})" for number, names in sorted(dupes.items())]
    return "refuse: duplicate migration prefix " + "; ".join(parts)


def file_gaps(files: list[tuple[int, str, Path]], retired: set[int]) -> list[int]:
    """Holes from 0001 through the highest file. Retired numbers above that file are ignored."""
    numbers = {num for num, _, _ in files}
    if not numbers:
        return []
    top = max(numbers)
    return [num for num in range(1, top + 1) if num not in numbers and num not in retired]


def _git_migrations(ref: str, blobs: bool) -> list[str]:
    proc = subprocess.run(
        ["git", "ls-tree", "-r", ref, "supabase/migrations"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        detail = proc.stderr.strip().splitlines()
        reason = detail[-1] if detail else f"cannot read {ref}"
        raise CatalogError(f"refuse: cannot read migrations on {ref}: {reason}")
    rows: list[str] = []
    for line in proc.stdout.splitlines():
        meta, path = line.split("\t", 1)
        if not path.endswith(".sql"):
            continue
        if blobs:
            rows.append(f"{meta.split()[2]}\t{path}")
        else:
            rows.append(path)
    return rows


def migrations_at_ref(ref: str) -> list[tuple[int, str, Path]]:
    """Migration files on a git ref. A bad name is a one-line refusal."""
    paths = [Path(path).name for path in _git_migrations(ref, blobs=False)]
    error = migration_name_error(paths)
    if error:
        raise CatalogError(error)
    files: list[tuple[int, str, Path]] = []
    for name in paths:
        match = PREFIX.match(name)
        assert match is not None
        number = int(match.group(1))
        files.append((number, f"{number:04d}", Path(name)))
    return files


def migration_blobs(ref: str) -> dict[str, str]:
    """Path to git blob id for migration files on a ref."""
    found: dict[str, str] = {}
    for row in _git_migrations(ref, blobs=True):
        blob, path = row.split("\t", 1)
        found[path] = blob
    return found


def working_tree_blobs(root: Path) -> dict[str, str]:
    """Blob id of every migration file on disk, including uncommitted and untracked files."""
    folder = root / "supabase" / "migrations"
    if not folder.is_dir():
        return {}
    found: dict[str, str] = {}
    for path in sorted(folder.glob("*.sql")):
        proc = subprocess.run(
            ["git", "-C", str(root), "hash-object", "--", str(path)],
            capture_output=True,
            text=True,
            check=False,
        )
        blob = proc.stdout.strip()
        if proc.returncode != 0 or not blob:
            raise CatalogError(f"refuse: cannot hash {path.name}")
        found[f"supabase/migrations/{path.name}"] = blob
    return found


def migration_blob_lines(head: dict[str, str], base: dict[str, str], main: dict[str, str]) -> list[str]:
    """One line per new or changed migration: version, filename, git blob id."""
    lines: list[str] = []
    for path in sorted(head):
        name = Path(path).name
        match = PREFIX.match(name)
        if not match:
            continue
        blob = head[path]
        is_new = path not in base
        changed = (path in base and base[path] != blob) or (path in main and main[path] != blob)
        if not is_new and not changed:
            continue
        lines.append(f"migration-blob {int(match.group(1)):04d} {name} {blob}")
    return lines


def frozen_offenses(frozen: dict[str, str], head: dict[str, str], label: str) -> list[str]:
    """Modify, rename, or delete of a migration that already exists on label."""
    head_by_blob: dict[str, list[str]] = {}
    for path, blob in head.items():
        head_by_blob.setdefault(blob, []).append(path)
    offenses: list[str] = []
    for path, blob in sorted(frozen.items()):
        if path not in head:
            moved = [item for item in head_by_blob.get(blob, []) if item != path]
            if moved:
                offenses.append(f"refuse: frozen migration renamed: {path} -> {moved[0]} ({label})")
            else:
                offenses.append(f"refuse: frozen migration deleted: {path} ({label})")
        elif head[path] != blob:
            offenses.append(f"refuse: frozen migration modified: {path} ({label})")
    return offenses


def pr_mode(
    head: list[tuple[int, str, Path]],
    base: list[tuple[int, str, Path]],
    retired: set[int],
    reserved: set[int] | None = None,
    base_reserved: set[int] | None = None,
) -> tuple[str | None, str | None]:
    """Return (refusal, warning). A gap above the base is a refusal, except a retired or reserved number."""
    dupes = duplicate_prefix_line(head)
    if dupes:
        return dupes, None
    same_hash = identical_sha256_line(head)
    if same_hash:
        return same_hash, None
    same = identical_sql_line(head)
    if same:
        return same, None
    base_nums = {num for num, _, _ in base}
    new_files = [item for item in head if item[0] not in base_nums]
    top = max(base_nums) if base_nums else 0
    held_slots = (reserved or set()) | (base_reserved or set())
    for num, _, path in new_files:
        if num in retired:
            return f"refuse {path.name}: {num:04d} is retired", None
        if top and num <= top:
            # A reserved hole below the base top can land later. Any other low number stays refused.
            if num not in held_slots:
                return f"refuse {path.name}: {num:04d} is not above every migration on the base", None
    if new_files and top:
        new_nums = {num for num, _, _ in new_files}
        expected = [
            num
            for num in range(top + 1, max(new_nums))
            if num not in new_nums and num not in retired
        ]
        held = [num for num in expected if num in (reserved or set())]
        expected = [num for num in expected if num not in held]
        if held and not expected:
            return None, "held by other open pull requests, and needed before a deploy: " + ", ".join(f"{num:04d}" for num in held)
        if expected:
            return (
                "refuse: migration numbers have a gap above the base: "
                + ", ".join(f"{num:04d}" for num in expected),
                None,
            )
    return None, None


def checkout_block(files: list[tuple[int, str, Path]], retired: set[int], applied: set[str]) -> str | None:
    """Gaps, retired files, and recorded versions that have no file."""
    for num, _, path in files:
        if num in retired:
            return f"refuse {path.name}: {num:04d} is retired"
    same_hash = identical_sha256_line(files)
    if same_hash:
        return same_hash
    same = identical_sql_line(files)
    if same:
        return same
    gaps = file_gaps(files, retired)
    reserved = load_reserved()
    unknown = [num for num in gaps if num not in reserved]
    if unknown:
        return "refuse: migration files have a gap: " + ", ".join(f"{num:04d}" for num in unknown)
    if gaps and not reserved_gap_allowed():
        return "refuse: merge the pull requests that hold these numbers first (scripts/reserved-migration-versions.txt): " + ", ".join(f"{num:04d}" for num in gaps)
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


def _run_apply(
    files: dict[str, str | bytes],
    retired: str,
    applied: str,
    *,
    use_repo_retired: bool = False,
    extra: list[str] | None = None,
) -> subprocess.CompletedProcess[str]:
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "migrations"
        folder.mkdir()
        for name, body in files.items():
            path = folder / name
            if isinstance(body, bytes):
                path.write_bytes(body)
                continue
            data = body.encode()
            match = PREFIX.match(name)
            if body == "--\n" and match:
                number = int(match.group(1))
                found = list((ROOT / "supabase" / "migrations").glob(f"{number:04d}_*.sql"))
                if len(found) == 1:
                    data = found[0].read_bytes()
            path.write_bytes(data)
        retired_path = Path(tmp) / "retired.txt"
        retired_path.write_text(retired)
        env = os.environ.copy()
        env["MIGRATIONS_DIR"] = str(folder)
        if use_repo_retired:
            env.pop("RETIRED_VERSIONS_FILE", None)
        else:
            env["RETIRED_VERSIONS_FILE"] = str(retired_path)
        env["APPLIED_VERSIONS"] = applied
        env.pop("ALLOW_RESERVED_GAP", None)
        env.pop("DATABASE_URL", None)
        return subprocess.run(
            [sys.executable, str(Path(__file__).resolve().parent / "apply_migs.py"), "--check-only", *(extra or [])],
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
    if warning is not None or reason is None or "0025" not in reason or "0027" not in reason:
        raise SystemExit(f"pr-mode gap was not refused: {reason!r} {warning!r}")
    if "0019" in reason or "0023" in reason:
        raise SystemExit(f"pr-mode gap listed retired numbers: {reason}")
    base_32 = [(num, f"{num:04d}", Path(f"{num:04d}_m.sql")) for num in range(1, 33)]
    head_34 = base_32 + [(34, "0034", Path("0034_m.sql"))]
    reason, warning = pr_mode(head_34, base_32, set())
    if warning is not None or reason is None or "0033" not in reason:
        raise SystemExit(f"0034 above 0032 was not refused: {reason!r} {warning!r}")
    reason, warning = pr_mode(head_34, base_32, {33})
    if reason is not None or warning is not None:
        raise SystemExit(f"retired 0033 was treated as a gap: {reason!r} {warning!r}")
    reason, warning = pr_mode(head_34, base_32, set(), {33})
    if reason is not None or warning is None or "0033" not in warning:
        raise SystemExit(f"a reserved 0033 was not allowed: {reason!r} {warning!r}")
    head_36 = head_34 + [(36, "0036", Path("0036_m.sql"))]
    reason, warning = pr_mode(head_36, base_32, set(), {33})
    if reason is None or "0035" not in reason or "0033" in reason:
        raise SystemExit(f"a reserved number hid a real gap: {reason!r} {warning!r}")
    if load_reserved() & load_retired():
        raise SystemExit("a number is both reserved and retired")
    low_base = [(1, "0001", Path("0001_m.sql")), (10, "0010", Path("0010_m.sql"))]
    low = low_base + [(5, "0005", Path("0005_m.sql"))]
    reason, _warning = pr_mode(low, low_base, set())
    if reason is None or "not above every migration on the base" not in reason:
        raise SystemExit(f"pr-mode allowed a low number: {reason!r}")
    reason, _warning = pr_mode(low, low_base, set(), {5})
    if reason is not None:
        raise SystemExit(f"pr-mode refused a reserved hole below the top: {reason!r}")
    reason, _warning = pr_mode(low, low_base, set(), set(), {5})
    if reason is not None:
        raise SystemExit(f"pr-mode refused a base-reserved hole below the top: {reason!r}")
    print("G12 ok")

    _one_line_failure(
        _run_apply({"0026_x.sql": "--\n", "026_x.sql": "--\n"}, "", ""),
        "duplicate migration prefix",
    )
    dup = _run_apply({"0026_x.sql": "--\n", "026_x.sql": "--\n"}, "", "")
    if "026_x.sql" not in dup.stderr or "0026_x.sql" not in dup.stderr:
        raise SystemExit(f"numeric duplicate missed a name: {dup.stderr!r}")
    _one_line_failure(_run_apply({"026_x.sql": "--\n"}, "", ""), "must use 4 digits")
    print("G13 ok")

    base_blobs = {"supabase/migrations/0015_driver_tips.sql": "abc"}
    modified = frozen_offenses(base_blobs, {"supabase/migrations/0015_driver_tips.sql": "def"}, "base")
    renamed = frozen_offenses(base_blobs, {"supabase/migrations/0015_renamed.sql": "abc"}, "base")
    deleted = frozen_offenses(base_blobs, {}, "origin/main")
    clean = frozen_offenses(base_blobs, dict(base_blobs), "base")
    if clean or not any("modified" in line and "0015_driver_tips.sql" in line for line in modified):
        raise SystemExit(f"modify fixture: {modified!r} clean={clean!r}")
    if not any("renamed" in line and "0015_renamed.sql" in line for line in renamed):
        raise SystemExit(f"rename fixture: {renamed!r}")
    if not any("deleted" in line and "0015_driver_tips.sql" in line for line in deleted):
        raise SystemExit(f"delete fixture: {deleted!r}")
    print("G14 ok")

    right_base = [(num, f"{num:04d}", Path(f"{num:04d}_m.sql")) for num in (1, 2, 3, 4, 5, 6, 8, 9, 15, 24)]
    bad_head = right_base + [(10, "0010", Path("0010_bad.sql"))]
    reason, _warning = pr_mode(bad_head, right_base, {19, 23})
    if reason is None or "0010" not in reason:
        raise SystemExit(f"bad 0010 slipped through against the #37-shaped base: {reason!r}")
    print("G15 ok")

    base_blobs = {"supabase/migrations/0001_init.sql": "aaa"}
    main_blobs = {"supabase/migrations/0001_init.sql": "aaa"}
    head_blobs = {
        "supabase/migrations/0001_init.sql": "bbb",
        "supabase/migrations/0024_live_charge_duplicates.sql": "ccc",
    }
    blob_lines = migration_blob_lines(head_blobs, base_blobs, main_blobs)
    if blob_lines != [
        "migration-blob 0001 0001_init.sql bbb",
        "migration-blob 0024 0024_live_charge_duplicates.sql ccc",
    ]:
        raise SystemExit(f"blob log lines: {blob_lines!r}")
    print("G16 ok")

    env = os.environ.copy()
    env.pop("PR_BASE_SHA", None)
    env.pop("PR_BASE_REF", None)
    env.pop("DATABASE_URL", None)
    missing = subprocess.run(
        [sys.executable, str(Path(__file__).resolve().parent / "apply_migs.py"), "--mode", "pr"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    if missing.returncode == 0 or "pass --base" not in missing.stderr or "origin/main sha:" in missing.stdout:
        raise SystemExit(f"missing --base fell back or passed: {missing.returncode} {missing.stderr!r} {missing.stdout!r}")
    bad_sha = subprocess.run(
        [sys.executable, str(Path(__file__).resolve().parent / "apply_migs.py"), "--mode", "pr", "--base", "0000000000000000000000000000000000000000"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    if bad_sha.returncode == 0 or "does not resolve" not in bad_sha.stderr or "empty" in bad_sha.stderr:
        raise SystemExit(f"bad sha wording: {bad_sha.stderr!r}")
    # A base whose migration blobs match this tree. The pre-restack #37 commit
    # 0b77118 still has the old 0006/0008/0009 blobs, so the freeze check refuses it.
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if head.returncode != 0 or not head.stdout.strip():
        raise SystemExit(f"HEAD does not resolve: {head.stderr!r}")
    head_sha = head.stdout.strip()
    base_only = subprocess.run(
        [sys.executable, str(Path(__file__).resolve().parent / "apply_migs.py"), "--mode", "pr", "--base", head_sha],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    if base_only.returncode != 0 or head_sha not in base_only.stdout:
        raise SystemExit(f"--base alone failed: {base_only.returncode} {base_only.stderr!r} {base_only.stdout!r}")
    print("G17 ok")

    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        def git(*args: str) -> str:
            proc = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=False)
            if proc.returncode != 0:
                raise SystemExit(proc.stderr)
            return proc.stdout.strip()
        git("init", "-q")
        git("config", "user.email", "t@example.com")
        git("config", "user.name", "t")
        mig = repo / "supabase" / "migrations"
        mig.mkdir(parents=True)
        frozen = mig / "0015_driver_tips.sql"
        frozen.write_text("v1\n")
        git("add", "supabase/migrations/0015_driver_tips.sql")
        git("commit", "-q", "-m", "base")
        committed = git("hash-object", str(frozen))
        frozen.write_text("v2\n")
        dirty = working_tree_blobs(repo)
        if dirty.get("supabase/migrations/0015_driver_tips.sql") == committed:
            raise SystemExit("uncommitted edit was not hashed")
        edited = frozen_offenses(
            {"supabase/migrations/0015_driver_tips.sql": committed},
            dirty,
            "base",
        )
        if not any("modified" in line for line in edited):
            raise SystemExit(f"uncommitted edit was not frozen: {edited!r}")
        (mig / "0025_new.sql").write_text("new\n")
        with_new = working_tree_blobs(repo)
        logged = migration_blob_lines(
            with_new,
            {"supabase/migrations/0015_driver_tips.sql": committed},
            {},
        )
        expected_blob = git("hash-object", str(mig / "0025_new.sql"))
        if f"migration-blob 0025 0025_new.sql {expected_blob}" not in logged:
            raise SystemExit(f"untracked 0025 missing from blob log: {logged!r}")
    print("G18 ok")
    from migration_checksum import self_test as checksum_self_test
    from migration_split import self_test as split_self_test

    split_self_test()
    checksum_self_test()

    same_body = "create table backend_info (id int);\n"
    commented = "-- old 0029_backend_info_rows\ncreate   table\nbackend_info (id int);\n"
    dup_apply = _run_apply(
        {
            "9081_m.sql": "select 9081;\n",
            "9082_backend_info_rows.sql": commented,
            "9083_backend_info_rows.sql": same_body,
        },
        "",
        "",
    )
    _one_line_failure(dup_apply, "identical SQL (comments ignored)")
    with tempfile.TemporaryDirectory() as tmp:
        older = Path(tmp) / "0029_backend_info_rows.sql"
        newer = Path(tmp) / "0030_backend_info_rows.sql"
        older.write_text(commented)
        newer.write_text(same_body)
        reason, _warning = pr_mode(
            [(29, "0029", older), (30, "0030", newer)],
            [],
            set(),
        )
        if reason is None or "identical SQL (comments ignored)" not in reason or "0029_backend_info_rows.sql" not in reason:
            raise SystemExit(f"pr mode allowed identical SQL: {reason!r}")
    real = identical_sql_line(list_migrations())
    if real:
        raise SystemExit(f"real migrations were flagged: {real}")
    print(f"real files: 0 identical-SQL hits ({len(list(migrations_folder().glob('*.sql')))} files)")
    print("G19 ok")

    retired_now = load_retired()
    required_retired = {19, 21, 22, 23, 29, 33, 79, 84, 85, 97, 98, 99, 100, 108, 109}
    if retired_now != required_retired:
        raise SystemExit(f"retired list is {sorted(retired_now)} not {sorted(required_retired)}")
    for number in (21, 22, 29, 33):
        refused = _run_apply(
            {"0001_m.sql": "--\n", f"{number:04d}_future.sql": f"select {number};\n"},
            "",
            "",
            use_repo_retired=True,
        )
        _one_line_failure(refused, f"{number:04d} is retired")
    present_files = {int(path.name.split("_", 1)[0]): path for path in migrations_folder().glob("*.sql")}
    top = max(max(present_files), 30)
    full: dict[str, str] = {}
    for number in range(1, top + 1):
        if number in retired_now:
            continue
        path = present_files.get(number)
        if path is not None:
            full[path.name] = path.read_text()
        else:
            full[f"{number:04d}_placeholder.sql"] = f"select {number};\n"
    accepted = _run_apply(full, "", "", use_repo_retired=True)
    if accepted.returncode != 0 or "gap" in accepted.stderr or "identical SQL" in accepted.stderr:
        raise SystemExit(f"full set was refused: {accepted.returncode} {accepted.stderr!r} {accepted.stdout[:200]!r}")
    print("full set ok")
    copied = _run_apply(
        {"9086_a.sql": "select 9086;\n", "9087_b.sql": "select 9086;\n"},
        "",
        "",
    )
    _one_line_failure(copied, "identical sha256")
    ceiling = {f"{number:04d}_m.sql": "--\n" for number in range(1, 19)}
    ceiling["0036_migration_checksums.sql"] = "select 36;\n"
    ceiling_applied = ",".join(f"{number:04d}" for number in range(1, 13))
    capped = _run_apply(ceiling, "", ceiling_applied, use_repo_retired=True, extra=["--to", "0018"])
    if (
        capped.returncode != 0
        or "gap" in capped.stderr
        or "would apply 0013_m.sql" not in capped.stdout
        or "would apply 0018_m.sql" not in capped.stdout
        or "0036" in capped.stdout
    ):
        raise SystemExit(f"--to 0018 failed: {capped.returncode} {capped.stderr!r} {capped.stdout!r}")
    print("to 0018 ok")
    # A stack that skips two numbers is refused, and closing the gap is accepted.
    # Existing versions keep their real bytes so the version freeze still passes.
    # A number another pull request holds isn't a gap, so start past those too.
    held = [int(line[:4]) for line in (ROOT / "scripts" / "reserved-migration-versions.txt").read_text().splitlines() if line[:4].isdigit()]
    top = max([int(p.name[:4]) for p in (ROOT / "supabase" / "migrations").glob("[0-9]*_*.sql")] + held)
    stacked: dict[str, str] = {}
    for number in range(1, top + 1):
        if number in required_retired:
            continue
        name = f"{number:04d}_m.sql"
        exists = list((ROOT / "supabase" / "migrations").glob(f"{number:04d}_*.sql"))
        stacked[name] = "--\n" if len(exists) == 1 else f"select {number};\n"
    missing = f"{top + 1:04d}, {top + 2:04d}"
    gapped_files = {**stacked, f"{top + 3:04d}_m.sql": f"select {top + 3};\n"}
    gapped = _run_apply(gapped_files, "", "", use_repo_retired=True)
    if gapped.returncode == 0 or "0033" in gapped.stderr or missing not in gapped.stderr:
        raise SystemExit(f"stack gap was wrong: {gapped.returncode} {gapped.stderr!r}")
    renamed = {**stacked, f"{top + 1:04d}_m.sql": f"select {top + 3};\n"}
    closed = _run_apply(renamed, "", "", use_repo_retired=True)
    if closed.returncode != 0 or "gap" in closed.stderr:
        raise SystemExit(f"renamed stack was refused: {closed.returncode} {closed.stderr!r} {closed.stdout[:200]!r}")
    print("stack gaps ok")
    print("19/19")


def fixture_bad_0010(ref: str) -> int:
    """A new 0010 must fail when the base already has a higher migration."""
    if not ref.strip():
        print("refuse: PR base sha is empty", file=sys.stderr)
        return 1
    base = migrations_at_ref(ref)
    numbers = [num for num, _, _ in base]
    if not numbers or max(numbers) <= 10:
        print(f"refuse: base {ref} does not contain a migration above 0010", file=sys.stderr)
        return 1
    head = list(base) + [(10, "0010", Path("0010_bad.sql"))]
    reason, _warning = pr_mode(head, base, load_retired())
    if reason is None or "0010" not in reason:
        print(f"refuse: bad 0010 was allowed against {ref}", file=sys.stderr)
        return 1
    print(f"bad 0010 refused against {ref}: {reason}")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv if argv is None else argv)
    try:
        if len(args) >= 2 and args[1] == "--check-retired":
            if len(args) != 3:
                print("refuse: --check-retired needs a file", file=sys.stderr)
                return 1
            parse_retired(Path(args[2]).read_text())
            return 0
        if len(args) >= 2 and args[1] == "--fixture-bad-0010":
            if len(args) != 3 or not args[2].strip():
                print("refuse: PR base sha is empty", file=sys.stderr)
                return 1
            return fixture_bad_0010(args[2])
        self_check()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
