#!/usr/bin/env bash
# Two sessions. One holds the sweep lock. The other must not lease the
# PaymentIntent. After the lock is released, one settle plus a retry leaves
# a single live charge.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

USER_ID="a19a19a1-aaaa-4191-8191-1919191919aa"
ORDER_ID="b19b19b1-bbbb-4191-8191-1919191919bb"
PAYMENT_ID="c19c19c1-cccc-4191-8191-1919191919cc"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q)

cleanup() {
  "${PSQL[@]}" -c "select pg_advisory_unlock(4815162343);" >/dev/null 2>&1 || true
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
  'authenticated', 'authenticated', 'sweep-race@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);
insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  '${ORDER_ID}', '${USER_ID}', 'delivered', 2, '2026-08-03T18:00:00Z', false, 'charging', 1200
);
insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, created_at
) values (
  '${PAYMENT_ID}', '${ORDER_ID}', 'processing', 1200, 2, 'pi_race_sweep', now() - interval '30 minutes'
);
SQL

"${PSQL[@]}" <<'SQL' &
begin;
select pg_advisory_lock(4815162343);
select pg_sleep(4);
select pg_advisory_unlock(4815162343);
commit;
SQL
HOLDER=$!
sleep 1

BLOCKED="$("${PSQL[@]}" -tA -c "select public.claim_stuck_laundry_payments(now() + interval '1 hour')->>'acquired';")"
wait "$HOLDER"

if [[ "$BLOCKED" != "false" ]]; then
  echo "sweep claim acquired the lock while another session held it (${BLOCKED})" >&2
  exit 1
fi

CLAIMED="$("${PSQL[@]}" -tA -c "select public.claim_stuck_laundry_payments(now() + interval '1 hour')->'rows'->0->>'payment_id';")"
if [[ "$CLAIMED" != "$PAYMENT_ID" ]]; then
  echo "sweep claimed ${CLAIMED}, expected ${PAYMENT_ID}" >&2
  exit 1
fi

AGAIN="$("${PSQL[@]}" -tA -c "select jsonb_array_length(public.claim_stuck_laundry_payments(now() + interval '1 hour')->'rows');")"
if [[ "$AGAIN" != "0" ]]; then
  echo "second sweep leased ${AGAIN} rows" >&2
  exit 1
fi

FIRST="$("${PSQL[@]}" -tA -c "select public.settle_bag_charge('${ORDER_ID}', 'pi_race_sweep', 'succeeded', '${PAYMENT_ID}')->>'applied';")"
SECOND="$("${PSQL[@]}" -tA -c "select public.settle_bag_charge('${ORDER_ID}', 'pi_race_sweep', 'succeeded', '${PAYMENT_ID}')->>'already_settled';")"
LIVE="$("${PSQL[@]}" -tA -c "select count(*) from public.payments where order_id = '${ORDER_ID}' and status in ('processing', 'succeeded');")"

if [[ "$FIRST" != "true" || "$SECOND" != "true" || "$LIVE" != "1" ]]; then
  echo "settle retry was not a single charge (applied=${FIRST} already=${SECOND} live=${LIVE})" >&2
  exit 1
fi

echo "overlapping sweep left one live charge"
