#!/usr/bin/env python3
"""Hosted migration apply. Same refusal as scripts/apply-migrations.sh.

DATABASE_URL is the target connection and is never printed.
Offline check: APPLIED_VERSIONS=0001,0002,... --check-only
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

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
    migrations_at_ref,
    out_of_order,
    pr_mode,
)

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
    if mode not in ("apply", "pr"):
        raise CatalogError(f"refuse: unknown mode: {mode}")
    return mode, base, base_ref, check_only


def resolve_pr_base(explicit_sha: str | None, explicit_ref: str | None) -> tuple[str, str]:
    """Return (ref name, commit sha). A push with no PR uses origin/main."""
    sha = (explicit_sha or os.environ.get("PR_BASE_SHA", "")).strip()
    ref = (explicit_ref or os.environ.get("PR_BASE_REF", "")).strip()
    if not sha and not ref:
        sha = subprocess.run(
            ["git", "rev-parse", "--verify", "origin/main^{commit}"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        ).stdout.strip()
        ref = "origin/main"
    if not sha or not ref:
        raise CatalogError("refuse: PR base sha is empty")
    resolved = subprocess.run(
        ["git", "rev-parse", "--verify", f"{sha}^{{commit}}"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if resolved.returncode != 0 or not resolved.stdout.strip():
        raise CatalogError(f"refuse: PR base sha is empty: {sha}")
    return ref, resolved.stdout.strip()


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
    head_blobs = migration_blobs("HEAD")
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
        _apply()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        sys.exit(1)


def _apply() -> None:
    _mode, _base, _base_ref, check_only = command_options(sys.argv[1:])
    retired = load_retired()
    files = list_migrations(ROOT)
    dupes = duplicate_prefix_line(files)
    if dupes:
        print(dupes, file=sys.stderr)
        sys.exit(1)

    applied = versions_on_target()
    blocked = checkout_block(files, retired, applied)
    if blocked:
        print(blocked, file=sys.stderr)
        sys.exit(1)
    pending = [(num, text, path) for num, text, path in files if text not in applied]
    if not pending:
        print("migrations are in sync")
        return

    for num, text, path in pending:
        reason = out_of_order(num, path.name, applied)
        if reason:
            print(reason, file=sys.stderr)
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
                "insert into supabase_migrations.schema_migrations (version) "
                "values ('" + text + "') on conflict do nothing",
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
