#!/usr/bin/env bash
# Copies the local Supabase database (every migration applied) into one file, for a machine that can't run Docker.
# Run it after `supabase start`. It holds a local test database and nothing else.
#   bash e2e/native/dump.sh OUT_DIR
set -euo pipefail
out=${1:?where to put it}; mkdir -p "$out"
db=$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -1)
in_db() { docker exec -e PGPASSWORD=postgres "$db" "$@"; }
# These need Supabase's own build of Postgres. restore.sql has small stand-ins.
own=(supabase_vault pg_graphql pg_net pg_cron pgsodium pg_stat_statements)
schemas=(vault graphql graphql_public net cron pgbouncer _realtime supabase_functions _analytics extensions)
in_db pg_dumpall -h 127.0.0.1 -U supabase_admin --roles-only | grep -vE 'preload_libraries|^(CREATE|ALTER) ROLE supabase_admin' > "$out/roles.sql"
in_db pg_dump -h 127.0.0.1 -U supabase_admin -d postgres --no-publications --no-subscriptions \
  "${own[@]/#/--exclude-extension=}" "${schemas[@]/#/--exclude-schema=}" | grep -vE '^(SET transaction_timeout|\\(un)?restrict|CREATE EXTENSION|COMMENT ON EXTENSION|(GRANT|REVOKE) .* extensions\.)' | sed 's/,MAINTAIN//' > "$out/database.sql"
ls -la "$out"
