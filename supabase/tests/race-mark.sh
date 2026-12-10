#!/usr/bin/env bash
# 150 overlapping mark/settle pairs. A 3DS mark that loses the race must not
# leave the order on authentication_required after the payment has succeeded.
set -euo pipefail

DB_URL="${DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  DB_URL="$(supabase status -o env | sed -n 's/^DB_URL=//p' | tr -d '"')"
fi
if [[ -z "$DB_URL" ]]; then
  echo "DB_URL is not set and supabase status did not print one" >&2
  exit 1
fi

USER_ID="a25a25a1-aaaa-4251-8251-2525252525aa"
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
  '00000000-0000-0000-0000-000000000000',
  '${USER_ID}',
  'authenticated', 'authenticated', 'mark-race@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);
SQL

for i in $(seq 1 150); do
  n=$(printf '%012d' "$i")
  ORDER="b25b25b1-bbbb-4251-8251-${n}"
  PAY="c25c25c1-cccc-4251-8251-${n}"
  INTENT="pi_mark_race_${i}"
  "${PSQL[@]}" <<SQL
insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  '${ORDER}', '${USER_ID}', 'delivered', 2, '2026-08-05T18:00:00Z', false, 'charging', 1200
);
insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id
) values (
  '${PAY}', '${ORDER}', 'processing', 1200, 2, '${INTENT}'
);
SQL
  "${PSQL[@]}" -c "select public.mark_laundry_authentication_required('${ORDER}', '${INTENT}');" >/dev/null &
  "${PSQL[@]}" -c "select public.settle_bag_charge('${ORDER}', '${INTENT}', 'succeeded', '${PAY}');" >/dev/null &
  wait
  STRANDED="$("${PSQL[@]}" -tA -c "
    select count(*) from public.orders o
    where o.id = '${ORDER}'
      and (
        (o.payment_status = 'authentication_required' and o.paid is true)
        or (
          o.payment_status = 'authentication_required'
          and not exists (
            select 1 from public.payments p
            where p.order_id = o.id and p.status = 'processing'
          )
        )
      );
  ")"
  if [[ "$STRANDED" != "0" ]]; then
    echo "run ${i} stranded an order" >&2
    exit 1
  fi
  "${PSQL[@]}" -c "delete from public.orders where id = '${ORDER}';" >/dev/null
done

echo "150 mark/settle races left zero stranded orders"
