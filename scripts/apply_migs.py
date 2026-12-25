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
import re
import select
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

from migration_checksum import (
    LEDGER_FROM,
    checksum_table_sql,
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
    load_reserved,
    load_retired,
    reserved_at_ref,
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
        ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", "-"],
        input="select version from supabase_migrations.schema_migrations",
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        err = _redact(proc.stderr.strip() or "could not read schema_migrations")
        print(err, file=sys.stderr)
        sys.exit(proc.returncode)
    return {line.strip() for line in proc.stdout.splitlines() if line.strip()}


def command_options(argv: list[str]) -> tuple[str, str | None, str | None, bool, int | None, bool]:
    mode = "apply"
    base = None
    base_ref = None
    check_only = False
    to_version = None
    fail_on_warning = False
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg == "--check-only":
            check_only = True
        elif arg == "--fail-on-warning":
            fail_on_warning = True
        elif arg == "--mode" and index + 1 < len(argv):
            index += 1
            mode = argv[index]
        elif arg.startswith("--mode="):
            mode = arg.split("=", 1)[1]
        elif arg == "--to" and index + 1 < len(argv):
            index += 1
            to_version = int(argv[index])
        elif arg.startswith("--to="):
            to_version = int(arg.split("=", 1)[1])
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
    return mode, base, base_ref, check_only, to_version, fail_on_warning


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
    reason, warning = pr_mode(head, base_files, retired, load_reserved(), reserved_at_ref(sha))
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
        mode, base, base_ref, _check_only, to_version, _fail_on_warning = command_options(sys.argv[1:])
        os.chdir(ROOT)
        if mode == "pr":
            _pr(base, base_ref)
            return
        if mode == "verify":
            _verify(to_version)
            return
        _apply()
    except CatalogError as exc:
        print(exc.message, file=sys.stderr)
        sys.exit(1)


_NON_TX = re.compile(
    r"\b(?:create|drop)\s+index\s+concurrently\b|\breindex\b[^;]*\bconcurrently\b",
    re.I,
)


def _sql_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _redact(text: str) -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        return text
    text = text.replace(url, "[DATABASE_URL]")
    parts = urlparse(url)
    if parts.password:
        text = text.replace(parts.password, "[redacted]")
    if parts.username:
        text = text.replace(parts.username, "[user]")
    database = parts.path.lstrip("/")
    if database:
        text = text.replace(database, "[database]")
    return text


def _psql_error(stderr: str) -> str:
    err = [
        line
        for line in _redact(stderr).splitlines()
        if line.strip() and not line.strip().startswith("^")
    ]
    line = next((item for item in err if "ERROR:" in item or item.startswith(("FATAL", "refuse:"))), "")
    if not line:
        line = err[-1] if err else "psql failed"
    if not line.startswith("refuse:"):
        line = "refuse: " + line
    return line


def _psql(sql: str, tuples_only: bool = False) -> str:
    """Run SQL on stdin. A large script must not be a command-line argument."""
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise CatalogError("refuse: Set DATABASE_URL")
    cmd = ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"]
    if tuples_only:
        cmd.insert(-2, "-At")
    proc = subprocess.run(cmd, input=sql, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise CatalogError(_psql_error(proc.stderr))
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
    """Refuse 0017 unless the Vault name push_dispatch_secret already exists.

    0017 creates public.push_dispatch_secret(), and send-push reads the secret
    through that function. The secret is created first, 0017 is applied second,
    and send-push is deployed third. This check counts the name only.
    """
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


def _statements_sql(data: bytes) -> str:
    statements = split_and_trim(data.decode("utf-8"))
    if not statements:
        return "ARRAY[]::text[]"
    return "ARRAY[" + ", ".join(_sql_quote(item) for item in statements) + "]::text[]"


def _refuses_transaction(sql: str) -> bool:
    stripped = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    stripped = re.sub(r"--[^\n]*", "", stripped)
    return _NON_TX.search(stripped) is not None


def _ledger_sql(version: str, path: Path, data: bytes, columns: set[str]) -> str:
    """INSERT-only ledger statements. A stored mismatch raises and rolls back."""
    quoted = _sql_quote(version)
    if int(version) < LEDGER_FROM or "statements" not in columns or "name" not in columns:
        history = (
            "insert into supabase_migrations.schema_migrations (version) values ("
            + quoted
            + ") on conflict (version) do nothing;"
        )
    else:
        history = (
            "insert into supabase_migrations.schema_migrations (version, name, statements) values ("
            + ", ".join([quoted, _sql_quote(migration_name(path.name)), _statements_sql(data)])
            + ") on conflict (version) do nothing;\n"
            "do $rapldgr$\n"
            "declare got text[]; want text[] := "
            + _statements_sql(data)
            + ";\nbegin\n"
            "  select statements into got from supabase_migrations.schema_migrations where version = "
            + quoted
            + ";\n"
            "  if got is not null and cardinality(got) > 0 and got is distinct from want then\n"
            "    raise exception 'refuse: ledger statements mismatch for version "
            + version
            + "';\n"
            "  end if;\n"
            "end $rapldgr$;"
        )
    if int(version) < LEDGER_FROM:
        return history
    digest = file_sha256(data)
    return (
        history
        + "\ninsert into private.migration_checksums (version, name, sha256) values ("
        + ", ".join([quoted, _sql_quote(migration_name(path.name)), _sql_quote(digest)])
        + ") on conflict (version) do nothing;\n"
        "do $rapldgr$\ndeclare got text;\nbegin\n"
        "  select sha256 into got from private.migration_checksums where version = "
        + quoted
        + ";\n"
        "  if got is not null and got is distinct from "
        + _sql_quote(digest)
        + " then\n"
        "    raise exception 'refuse: ledger sha256 mismatch for version "
        + version
        + "';\n"
        "  end if;\nend $rapldgr$;"
    )


def _psql_cmd(url: str) -> list[str]:
    """Unbuffered psql. SQL is stdin, never a command-line argument."""
    cmd = ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", "-"]
    stdbuf = shutil.which("stdbuf")
    if stdbuf:
        return [stdbuf, "-o0", "-e0", *cmd]
    return cmd


def _run_sql_transaction(script: bytes, fail_on_warning: bool) -> None:
    """One file, one transaction. A WARNING can still roll the transaction back."""
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise CatalogError("refuse: Set DATABASE_URL")
    proc = subprocess.Popen(
        _psql_cmd(url),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    err = bytearray()

    def _drain() -> None:
        assert proc.stderr is not None
        fd = proc.stderr.fileno()
        while True:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            err.extend(chunk)

    def _send(payload: bytes) -> None:
        assert proc.stdin is not None
        try:
            proc.stdin.write(payload)
            proc.stdin.flush()
        except BrokenPipeError:
            pass

    drain = threading.Thread(target=_drain)
    drain.start()
    body = b"BEGIN;\n" + script
    if not script.endswith(b"\n"):
        body += b"\n"
    body += b"SELECT 'RAPIDUAL_APPLY_READY';\n"
    writer = threading.Thread(target=_send, args=(body,))
    writer.start()
    assert proc.stdout is not None
    out = b""
    fd = proc.stdout.fileno()
    while b"RAPIDUAL_APPLY_READY" not in out:
        ready, _, _ = select.select([fd], [], [], 60)
        if not ready:
            proc.kill()
            writer.join(timeout=2)
            drain.join(timeout=2)
            raise CatalogError("refuse: psql produced no result")
        chunk = os.read(fd, 65536)
        if not chunk:
            break
        out += chunk
    writer.join(timeout=5)
    for _ in range(20):
        if b"WARNING:" in err or proc.poll() is not None:
            break
        threading.Event().wait(0.01)
    warning = b"WARNING:" in bytes(err)
    failed = b"RAPIDUAL_APPLY_READY" not in out
    if failed:
        if proc.stdin is not None:
            proc.stdin.close()
        drain.join(timeout=5)
        proc.wait(timeout=5)
        message = _psql_error(err.decode(errors="replace"))
        print(_redact(err.decode(errors="replace")), file=sys.stderr)
        raise CatalogError(message)
    ending = b"ROLLBACK;\n" if fail_on_warning and warning else b"COMMIT;\n"
    _send(ending)
    assert proc.stdin is not None
    proc.stdin.close()
    drain.join(timeout=10)
    code = proc.wait(timeout=10)
    text = err.decode(errors="replace")
    if text.strip():
        print(_redact(text), file=sys.stderr)
    if fail_on_warning and warning:
        raise CatalogError("refuse: migration raised a WARNING")
    if code != 0:
        raise CatalogError(_psql_error(text))


def _audit_ledger(files: list[tuple[int, str, Path]], applied: set[str], columns: set[str]) -> None:
    """Insert a missing checksum row. Never update sha256, statements, or applied_at."""
    if not _checksum_ready():
        return
    for num, version, path in files:
        if num < LEDGER_FROM or version not in applied or not path.is_file():
            continue
        _psql(_ledger_sql(version, path, path.read_bytes(), columns))


def _verify(to_version: int | None = None) -> None:
    """Read hosted checksums and compare them to the repo files, up to --to. No writes."""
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
        if num < LEDGER_FROM or (to_version is not None and num > to_version):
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
    _mode, base, _base_ref, check_only, to_version, fail_on_warning = command_options(sys.argv[1:])
    retired = load_retired()
    files = list_migrations(ROOT)
    if to_version is not None:
        files = [item for item in files if item[0] <= to_version]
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
            _ensure_checksum_table()
            _audit_ledger(files, applied, _history_columns())
        print("migrations are in sync")
        return
    if not check_only:
        _ensure_checksum_table()
    columns = _history_columns() if not check_only else set()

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
        data = path.read_bytes()
        if _refuses_transaction(data.decode("utf-8", "replace")):
            raise CatalogError(
                f"refuse: {path.name} cannot run inside a transaction (CREATE INDEX CONCURRENTLY)"
            )
        script = data if data.endswith(b"\n") else data + b"\n"
        script += _ledger_sql(text, path, data, columns).encode()
        _run_sql_transaction(script, fail_on_warning)
        applied.add(text)
        print(f"applied {path.name}")


def _ensure_checksum_table() -> None:
    """Create the checksum table before the first pending file. Same bytes as 0036."""
    _psql(checksum_table_sql().decode("utf-8"))


if __name__ == "__main__":
    main()
