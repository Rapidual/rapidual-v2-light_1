#!/usr/bin/env bash
# Prove 0024's duplicate check runs before it changes the guard.
#
# The setup commits the short guard and two live charges. The migration file
# then runs with autocommit, the way a statement-by-statement apply would.
# A second session reads the guard after the file stops. Rolling back to a
# savepoint cannot hide a change that already committed, so this fails if the
# opening check is removed and the guard reinstall runs first.
#
# DATABASE_URL is the connection. It is not printed.
# MIGRATION_FILE overrides the file under test (default: 0024).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIGRATION_FILE="${MIGRATION_FILE:-$ROOT/supabase/migrations/0024_live_charge_duplicates.sql}"
ORDER_ID="e24b0000-0000-4000-8000-0000000000b1"
USER_ID="e24c0000-0000-4000-8000-0000000000c1"
ADDRESS_ID="e24a0000-0000-4000-8000-0000000000a1"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "Set DATABASE_URL" >&2
  exit 2
fi

psqlq() {
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"
}

workdir=$(mktemp -d)
cleanup() {
  rm -rf "$workdir"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c \
    "delete from public.payments where order_id = '${ORDER_ID}';
     delete from public.orders where id = '${ORDER_ID}';
     delete from public.addresses where id = '${ADDRESS_ID}';
     delete from auth.users where id = '${USER_ID}';" >/dev/null || true
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -f "$ROOT/supabase/migrations/0024_live_charge_duplicates.sql" >/dev/null
}
trap cleanup EXIT

psqlq -f "$ROOT/scripts/0024-order-setup.sql" >/dev/null

# Session A: the committed short guard.
psqlq -At -c "select pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)" \
  > "$workdir/guard-before.txt"

set +e
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f "$MIGRATION_FILE" >"$workdir/order.out" 2>"$workdir/order.err"
status=$?
set -e

if [[ "$status" -eq 0 ]]; then
  echo "0024 applied despite duplicate live charges" >&2
  exit 1
fi
if ! grep -F "payments_one_live_charge cannot be rebuilt: orders with more than one live charge: ${ORDER_ID}" "$workdir/order.err" >/dev/null; then
  echo "0024 did not name the duplicate order" >&2
  cat "$workdir/order.err" >&2
  exit 1
fi

# Session B: a new connection. A committed guard reinstall is visible here.
psqlq -At -c "select pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)" \
  > "$workdir/guard-after.txt"

if ! cmp -s "$workdir/guard-before.txt" "$workdir/guard-after.txt"; then
  echo "guard changed before the duplicate check raised" >&2
  exit 1
fi

echo "0024 duplicate check raised before any guard change"
