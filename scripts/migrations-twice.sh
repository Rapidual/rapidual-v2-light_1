#!/usr/bin/env bash
# Proves that every migration from 0050 on can run twice, and that rolling all of
# them back and applying them again ends where it started.
#
# Local database only. It resets the local database to 0049, adds a few orders, and
# leaves it at the newest migration. Nothing here reads the hosted project.
set -euo pipefail
cd "$(dirname "$0")/.."
FROM=50
DB="$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -1)"
[ -n "$DB" ] || { echo "Start the local database first: supabase db start" >&2; exit 1; }
OUT="$(mktemp -d)"
run() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$DB" psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 --single-transaction -f - < "$1" > /dev/null; }
# Tables, functions, policies, grants, and triggers, then the settings and rows a migration seeds.
snap() {
  docker exec "$DB" pg_dump -U postgres -d postgres --schema-only --no-comments -n public -n private | grep -vE '^(--|\\(un)?restrict|SELECT pg_catalog.set_config)' | sed '/^$/d' > "$OUT/$1.all"
  # The same grants, given again, are listed in another order. Sorted, a missing one still shows.
  grep -vE '^GRANT ' "$OUT/$1.all" > "$OUT/$1"; grep -E '^GRANT ' "$OUT/$1.all" | LC_ALL=C sort >> "$OUT/$1"
  docker exec -i "$DB" psql -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 >> "$OUT/$1" <<'SQL'
select 'setting ' || key || ' ' || value from public.app_settings order by key;
select 'bucket ' || id || ' ' || public || ' ' || coalesce(file_size_limit::text, '-') from storage.buckets order by id;
select 'storage policy ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '-') || ' ' || coalesce(with_check, '-') from pg_policies where schemaname = 'storage' order by policyname;
select 'cron ' || jobname || ' ' || schedule || ' ' || command from cron.job order by jobname;
select 'realtime ' || schemaname || '.' || tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1;
select 'orders ' || count(*) || ' stops ' || (select count(*) from public.stops) || ' addresses ' || (select count(*) from public.addresses) from public.orders;
SQL
  for t in jobs job_events on_demand_areas; do
    docker exec "$DB" psql -U postgres -d postgres -qAtc "select case when to_regclass('public.$t') is null then '$t absent' else (xpath('/row/n/text()', query_to_xml('select count(*) n from public.$t', false, true, '')))[1]::text || ' $t' end" >> "$OUT/$1"
  done
}
same() { diff -u "$OUT/$1" "$OUT/$2" > "$OUT/diff" || { echo "FAIL: $3"; head -60 "$OUT/diff"; exit 1; }; }

supabase db reset --version 0049 --local > "$OUT/reset.log" 2>&1 || { tail -20 "$OUT/reset.log"; exit 1; }
run supabase/tests/hosted_shaped_rows.sqlinc
snap at0049
files=()
for f in supabase/migrations/*.sql; do n="$(basename "$f")"; [ "$((10#${n%%_*}))" -ge "$FROM" ] && files+=("$f"); done
for f in "${files[@]}"; do
  echo "$(basename "$f")"; run "$f"; snap once
  run "$f"; snap twice
  same once twice "$(basename "$f") changes something the second time"
done
snap newest
echo "ok: ${#files[@]} migrations each ran twice and changed nothing the second time"
for ((i = ${#files[@]} - 1; i >= 0; i--)); do run "supabase/rollbacks/$(basename "${files[$i]}")"; done
snap back
same at0049 back "rolling back to 0049 left something behind"
echo "ok: rolled back to 0049, and the database matches one that never had them"
for f in "${files[@]}"; do run "$f"; done
snap again
same newest again "applying again ended somewhere else"
for job in dispatch-tick settle-job-holds shop-orders; do grep -q "^cron $job " "$OUT/again" || { echo "FAIL: the $job timer is missing"; exit 1; }; done
echo "ok: applied again, and it matches"
