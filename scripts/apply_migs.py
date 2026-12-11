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
    list_migrations,
    load_retired,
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


def command_options(argv: list[str]) -> tuple[str, str | None, bool]:
    mode = "apply"
    base = None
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
        else:
            raise CatalogError(f"refuse: unknown argument: {arg}")
        index += 1
    if mode not in ("apply", "pr"):
        raise CatalogError(f"refuse: unknown mode: {mode}")
    return mode, base, check_only


def resolve_base(explicit: str | None) -> str:
    if explicit:
        return explicit
    branch = os.environ.get("GITHUB_BASE_REF", "").strip()
    if branch:
        return branch if branch.startswith("origin/") else f"origin/{branch}"
    return "origin/main"


def _pr(base: str | None) -> None:
    ref = resolve_base(base)
    retired = load_retired()
    head = list_migrations(ROOT)
    base_files = migrations_at_ref(ref)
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
        mode, base, _check_only = command_options(sys.argv[1:])
        os.chdir(ROOT)
        if mode == "pr":
            _pr(base)
            return
        _apply()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        sys.exit(1)


def _apply() -> None:
    _mode, _base, check_only = command_options(sys.argv[1:])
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
