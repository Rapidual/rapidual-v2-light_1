#!/usr/bin/env bash
# Every *_apply_body.sqlinc and *_rollback_body.sqlinc in supabase/tests must be the
# same bytes as the migration or rollback it stands for. Every migration from 0050 on
# must have both.
set -euo pipefail
cd "$(dirname "$0")/.."
bad=0 checked=0
one() { # one KIND FOLDER
  local copy n real
  for copy in supabase/tests/[0-9][0-9][0-9][0-9]_"$1"_body.sqlinc; do
    n=$(basename "$copy" | cut -c1-4)
    real=$(ls "$2/$n"_*.sql 2>/dev/null || true)
    if [ -z "$real" ]; then echo "$copy has no $2/${n}_*.sql" >&2; bad=1; continue; fi
    diff -u "$real" "$copy" || { echo "stale copy: cp $real $copy" >&2; bad=1; }
    checked=$((checked + 1))
  done
}
one apply supabase/migrations
one rollback supabase/rollbacks
for file in supabase/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=$(basename "$file" | cut -c1-4)
  [[ "$n" < "0050" ]] && continue
  for kind in apply rollback; do
    [ -f "supabase/tests/${n}_${kind}_body.sqlinc" ] || { echo "$file has no $kind copy in supabase/tests" >&2; bad=1; }
  done
done
[ "$checked" -gt 0 ] || { echo "nothing was compared" >&2; exit 1; }
[ "$bad" -eq 0 ] || exit 1
echo "$checked copies match"
