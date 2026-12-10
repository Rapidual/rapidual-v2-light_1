#!/usr/bin/env bash
# pgTAP in CI runs as postgres, which cannot rename net.http_post.
# This step runs the same file as supabase_admin so the failure path is
# executed: 10 ok, 0 skipped.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

ADMIN_URL="$(printf '%s' "$DB_URL" | sed -E 's#//[^:]+:[^@]*@#//supabase_admin:postgres@#')"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -X -q >"$OUT" <<SQL
create extension if not exists pgtap;
set search_path to public, extensions, net;
\i supabase/tests/0012_dispatch_coverage.sql
SQL

python3 - "$OUT" <<'PY'
import re
import sys
text = open(sys.argv[1], encoding="utf-8", errors="replace").read()
print(text)
oks = re.findall(r"(?im)^[ \t]*ok \d+\b", text)
skips = re.findall(r"(?im)^[ \t]*ok \d+.*#\s*skip\b", text)
fails = re.findall(r"(?im)^[ \t]*not ok\b", text)
print(f"dispatch coverage as supabase_admin: {len(oks) - len(skips)} ok, {len(skips)} skipped, {len(fails)} failed")
if fails or skips or len(oks) != 10 or len(skips) != 0:
    sys.exit(1)
PY
