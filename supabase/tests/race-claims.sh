#!/usr/bin/env bash
# Two real sessions. pgTAP runs as a non-superuser, and dblink from that role
# cannot open a second connection on the CI database. This script holds the
# order row in one psql session and claims it from another.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

USER_ID="d16d16d1-6d16-4161-8161-161616161619"
ORDER_ID="e16e16e1-6e16-4161-8161-161616161620"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q)

cleanup() {
  "${PSQL[@]}" -c "delete from public.orders where id = '${ORDER_ID}';" >/dev/null 2>&1 || true
  "${PSQL[@]}" -c "delete from auth.users where id = '${USER_ID}';" >/dev/null 2>&1 || true
}
trap cleanup EXIT

cleanup

"${PSQL[@]}" <<SQL
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  '${USER_ID}',
  'authenticated', 'authenticated', 'race@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);
insert into public.orders (id, user_id, stage, bag_count, scheduled_for, paid, payment_status)
values (
  '${ORDER_ID}',
  '${USER_ID}',
  'delivered', 3, '2026-06-03T18:00:00Z', false, 'method_saved'
);
SQL

"${PSQL[@]}" <<SQL &
begin;
select id from public.orders where id = '${ORDER_ID}' for update;
insert into public.payments (order_id, status, amount_cents, bag_count)
values ('${ORDER_ID}', 'processing', 1800, 3);
select pg_sleep(4);
commit;
SQL
HOLDER=$!

sleep 1

ACTION="$("${PSQL[@]}" -tA -c "set statement_timeout = '15s'; select public.claim_laundry_payment('${ORDER_ID}', 1800, 3)->>'action';")"
wait "$HOLDER"

LIVE="$("${PSQL[@]}" -tA -c "select count(*) from public.payments where order_id = '${ORDER_ID}' and status in ('processing', 'succeeded');")"

if [[ "$ACTION" != "in_flight" ]]; then
  echo "overlapping claim returned ${ACTION}, expected in_flight" >&2
  exit 1
fi
if [[ "$LIVE" != "1" ]]; then
  echo "overlapping claim left ${LIVE} live charges, expected 1" >&2
  exit 1
fi

echo "overlapping claim saw in_flight and left one live charge"
