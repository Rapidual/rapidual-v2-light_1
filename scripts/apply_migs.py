#!/usr/bin/env python3
"""Hosted migration apply. Same refusal as scripts/apply-migrations.sh.

From 0013 on, apply also records the CLI statement split and a sha256 of the
raw file. The hash goes in private.migration_checksums, not in
supabase_migrations.schema_migrations. --mode verify only reads that table.

DATABASE_URL is the target connection and is never printed.
Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from migration_checksum import (
    LEDGER_FROM,
    file_sha256,
    frozen_sha256_offenses,
    migration_name,
)
from migration_order import (
    CatalogError,
    ROOT,
    checkout_block,
    duplicate_prefix_line,
    frozen_offenses,
    list_migrations,
    load_retired,
    migration_blob_lines,
    migration_blobs,
    working_tree_blobs,
    migrations_at_ref,
    out_of_order,
    pr_mode,
)
from migration_split import split_and_trim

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


def command_options(argv: list[str]) -> tuple[str, str | None, str | None, bool]:
    mode = "apply"
    base = None
    base_ref = None
    check_only = False
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg == "--check-only":
            check_only = True
        elif arg == "--mode" and index + 1 < len(argv):
            index += 1
            mode = argv[index]
        elif arg.startswith("--mode="):
            mode = arg.split("=", 1)[1]
        elif arg == "--base" and index + 1 < len(argv):
            index += 1
            base = argv[index]
        elif arg.startswith("--base="):
            base = arg.split("=", 1)[1]
        elif arg == "--base-ref" and index + 1 < len(argv):
            index += 1
            base_ref = argv[index]
        elif arg.startswith("--base-ref="):
            base_ref = arg.split("=", 1)[1]
        else:
            raise CatalogError(f"refuse: unknown argument: {arg}")
        index += 1
    if mode not in ("apply", "pr", "verify"):
        raise CatalogError(f"refuse: unknown mode: {mode}")
    return mode, base, base_ref, check_only


def resolve_pr_base(explicit_sha: str | None, explicit_ref: str | None) -> tuple[str, str]:
    """Return (label, commit sha). --base alone is enough. Nothing is assumed."""
    sha = (explicit_sha or os.environ.get("PR_BASE_SHA", "")).strip()
    ref = (explicit_ref or os.environ.get("PR_BASE_REF", "")).strip()
    if not sha and not ref:
        raise CatalogError("refuse: pass --base (a ref or sha); --base-ref is optional")
    target = sha or ref
    resolved = subprocess.run(
        ["git", "rev-parse", "--verify", f"{target}^{{commit}}"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if resolved.returncode != 0 or not resolved.stdout.strip():
        raise CatalogError(f"refuse: PR base does not resolve: {target}")
    return ref or target, resolved.stdout.strip()


def _verified_sha(ref: str) -> str:
    resolved = subprocess.run(
        ["git", "rev-parse", "--verify", f"{ref}^{{commit}}"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    sha = resolved.stdout.strip()
    if resolved.returncode != 0 or not sha:
        raise CatalogError(f"refuse: git ref does not resolve: {ref}")
    return sha


def _pr(base: str | None, base_ref: str | None) -> None:
    ref_name, sha = resolve_pr_base(base, base_ref)
    main_sha = _verified_sha("origin/main")
    print(f"pr base ref: {ref_name}")
    print(f"pr base sha: {sha}")
    print(f"origin/main sha: {main_sha}")
    retired = load_retired()
    head = list_migrations(ROOT)
    head_blobs = working_tree_blobs(ROOT)
    base_blobs = migration_blobs(sha)
    main_blobs = migration_blobs(main_sha)
    for line in migration_blob_lines(head_blobs, base_blobs, main_blobs):
        print(line)
    offenses = frozen_offenses(base_blobs, head_blobs, f"base {sha}")
    offenses.extend(frozen_offenses(main_blobs, head_blobs, "origin/main"))
    if offenses:
        print("\n".join(offenses), file=sys.stderr)
        sys.exit(1)
    base_files = migrations_at_ref(sha)
    reason, warning = pr_mode(head, base_files, retired)
    if reason:
        print(reason, file=sys.stderr)
        sys.exit(1)
    if warning:
        print(warning)
    base_nums = {num for num, _, _ in base_files}
    new_files = [path.name for num, _, path in head if num not in base_nums]
    if not new_files:
        print("pr mode: no new migration files")
        return
    print("pr mode: " + ", ".join(new_files))


def main() -> None:
    try:
        mode, base, base_ref, _check_only = command_options(sys.argv[1:])
        os.chdir(ROOT)
        if mode == "pr":
            _pr(base, base_ref)
            return
        if mode == "verify":
            _verify()
            return
        _apply()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        sys.exit(1)


def _sql_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _psql(sql: str, tuples_only: bool = False) -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise CatalogError("refuse: Set DATABASE_URL")
    cmd = ["psql", url, "-v", "ON_ERROR_STOP=1", "-q"]
    if tuples_only:
        cmd.append("-At")
    cmd.extend(["-c", sql])
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        err = [line for line in proc.stderr.splitlines() if line.strip() and not line.strip().startswith("^")]
        line = err[-1] if err else "psql failed"
        if not line.startswith("refuse:"):
            line = "refuse: " + line
        raise CatalogError(line)
    return proc.stdout


def _history_columns() -> set[str]:
    text = _psql(
        "select column_name from information_schema.columns "
        "where table_schema = 'supabase_migrations' and table_name = 'schema_migrations'",
        tuples_only=True,
    )
    return {line.strip() for line in text.splitlines() if line.strip()}


# Name only. Never select vault.secrets.secret or decrypted_secret.
_PUSH_SECRET_SQL = (
    "select case when to_regclass('vault.secrets') is null then -1 "
    "else (select count(*)::int from vault.secrets "
    "where name = 'push_dispatch_secret') end"
)


def _refuse_0017_without_secret(num: int, check_only: bool) -> None:
    """0017 reads the Vault secret by name. Refuse before applying it if that name is absent."""
    if num != 17:
        return
    if not os.environ.get("DATABASE_URL", "").strip():
        if check_only:
            return
        raise CatalogError(
            "refuse: 0017 requires DATABASE_URL to check vault secret push_dispatch_secret"
        )
    raw = _psql(_PUSH_SECRET_SQL, tuples_only=True).strip()
    try:
        count = int(raw)
    except ValueError:
        raise CatalogError("refuse: 0017 vault secret check failed")
    if count < 1:
        raise CatalogError("refuse: 0017 requires vault secret push_dispatch_secret")


def _checksum_ready() -> bool:
    text = _psql("select to_regclass('private.migration_checksums')", tuples_only=True).strip()
    return text not in ("", "null")


def _statements_sql(path: Path) -> str:
    statements = split_and_trim(path.read_text())
    if not statements:
        return "ARRAY[]::text[]"
    return "ARRAY[" + ", ".join(_sql_quote(item) for item in statements) + "]::text[]"


def _record_history(version: str, path: Path, columns: set[str]) -> None:
    """Insert the version. From 0013 on, also store the CLI name and statements."""
    if int(version) < LEDGER_FROM or "statements" not in columns or "name" not in columns:
        _psql(
            "insert into supabase_migrations.schema_migrations (version) values ("
            + _sql_quote(version)
            + ") on conflict (version) do nothing"
        )
        return
    _psql(
        "insert into supabase_migrations.schema_migrations (version, name, statements) values ("
        + ", ".join([_sql_quote(version), _sql_quote(migration_name(path.name)), _statements_sql(path)])
        + ") on conflict (version) do update set "
        "name = coalesce(schema_migrations.name, excluded.name), "
        "statements = case when schema_migrations.statements is null "
        "or cardinality(schema_migrations.statements) = 0 then excluded.statements "
        "else schema_migrations.statements end"
    )


def _record_checksum(version: str, path: Path) -> None:
    """Store sha256 in our table. schema_migrations is not altered to hold it."""
    if int(version) < LEDGER_FROM or not _checksum_ready():
        return
    digest = file_sha256(path.read_bytes())
    _psql(
        "insert into private.migration_checksums (version, name, sha256) values ("
        + ", ".join([_sql_quote(version), _sql_quote(migration_name(path.name)), _sql_quote(digest)])
        + ") on conflict (version) do update set "
        "name = excluded.name, sha256 = excluded.sha256, "
        "applied_at = now(), applied_by = current_user"
    )


def _repair_ledger(files: list[tuple[int, str, Path]], applied: set[str], columns: set[str]) -> None:
    """Fill checksums for versions from 0013 on that are already on the target.

    0036 creates the table, so a file applied earlier in the same run cannot
    insert its row until this pass.
    """
    if not _checksum_ready():
        return
    for num, version, path in files:
        if num < LEDGER_FROM or version not in applied:
            continue
        _record_history(version, path, columns)
        _record_checksum(version, path)


def _verify() -> None:
    """Read hosted checksums and compare them to the repo files. No writes."""
    if not _checksum_ready():
        raise CatalogError("refuse: private.migration_checksums is not installed")
    text = _psql(
        "select version, sha256 from private.migration_checksums order by version",
        tuples_only=True,
    )
    stored: dict[str, str] = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        version, digest = line.split("|", 1)
        stored[version] = digest
    problems: list[str] = []
    for num, version, path in list_migrations(ROOT):
        if num < LEDGER_FROM:
            continue
        digest = file_sha256(path.read_bytes())
        have = stored.get(version)
        if have is None:
            problems.append(f"verify: {version} has no sha256")
        elif have != digest:
            problems.append(f"verify: {version} sha256 mismatch")
    if problems:
        print("\n".join(problems), file=sys.stderr)
        sys.exit(1)
    print("verify: checksums match")


def _apply() -> None:
    _mode, base, _base_ref, check_only = command_options(sys.argv[1:])
    retired = load_retired()
    files = list_migrations(ROOT)
    dupes = duplicate_prefix_line(files)
    if dupes:
        print(dupes, file=sys.stderr)
        sys.exit(1)
    offenses = frozen_sha256_offenses(files, base)
    if offenses:
        print("\n".join(offenses), file=sys.stderr)
        sys.exit(1)

    applied = versions_on_target()
    blocked = checkout_block(files, retired, applied)
    if blocked:
        print(blocked, file=sys.stderr)
        sys.exit(1)
    pending = [(num, text, path) for num, text, path in files if text not in applied]
    if not pending:
        if not check_only:
            _repair_ledger(files, applied, _history_columns())
        print("migrations are in sync")
        return

    for num, text, path in pending:
        reason = out_of_order(num, path.name, applied)
        if reason:
            print(reason, file=sys.stderr)
            sys.exit(1)
        _refuse_0017_without_secret(num, check_only)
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
            err = [line for line in proc.stderr.splitlines() if line.strip() and not line.strip().startswith("^")]
            print(err[-1] if err else f"failed to apply {path.name}", file=sys.stderr)
            sys.exit(proc.returncode)
        _record_history(text, path, _history_columns())
        applied.add(text)
        print(f"applied {path.name}")
    if not check_only:
        _repair_ledger(files, applied, _history_columns())


if __name__ == "__main__":
    main()
