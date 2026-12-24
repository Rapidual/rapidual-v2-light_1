#!/usr/bin/env bash
# 40 rounds of four bookings at once with the same code. One wins each time.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

USER_ID="a48a48a1-aaaa-4481-8481-4848484848aa"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q)

cleanup() {
  "${PSQL[@]}" -c "delete from public.orders where user_id = '${USER_ID}';" >/dev/null 2>&1 || true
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
  '00000000-0000-0000-0000-000000000000', '${USER_ID}',
  'authenticated', 'authenticated', 'promo-race@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
);
SQL

for i in $(seq 1 40); do
  for _ in 1 2 3 4; do
    # pg_sleep holds the winner's transaction open while the others arrive.
    "${PSQL[@]}" -c "begin; insert into public.orders (user_id, stage, bag_count, scheduled_for, promo_code) values ('${USER_ID}', 'delivered', 1, '2026-08-05T18:00:00Z', 'RACE${i}'); select pg_sleep(0.02); commit;" >/dev/null 2>&1 &
  done
  wait
done
WRONG="$("${PSQL[@]}" -tA -c "
  select 40 - count(*) filter (where n = 1)
  from (select promo_code, count(*) as n from public.orders where user_id = '${USER_ID}' group by promo_code) x")"
if [[ "$WRONG" != "0" ]]; then
  echo "${WRONG} of 40 codes were not used exactly once" >&2
  exit 1
fi
echo "race-promo ok"
