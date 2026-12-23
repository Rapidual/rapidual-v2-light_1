#!/usr/bin/env bash
# 0025 rollback is one transaction. A failure before commit leaves 0025 in place.
# A clean rollback maps the new payment_status values, then 0025 can be applied again.
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -X -q)
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

shape() {
  "${PSQL[@]}" -t -A -c "select 'fns='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('mark_laundry_authentication_required','claim_stuck_laundry_payments','wake_laundry_payment_sweep','finish_laundry_charge','release_stuck_laundry_payment','claim_laundry_3ds_confirm'))||' paid='||(select (pg_get_constraintdef(oid) like '%''paid''%')::text from pg_constraint where conname='orders_payment_status_check')"
}

U1=a35bfee1-0000-4000-8000-0000000000b1
U2=a35bfee2-0000-4000-8000-0000000000b2
U3=a35bfee3-0000-4000-8000-0000000000b3
U4=a35bfee4-0000-4000-8000-0000000000b4
U5=a35bfee5-0000-4000-8000-0000000000b5
O1=c35bfee1-0000-4000-8000-000000000001
O2=c35bfee2-0000-4000-8000-000000000002
O3=c35bfee3-0000-4000-8000-000000000003
O4=c35bfee4-0000-4000-8000-000000000004
O5=c35bfee5-0000-4000-8000-000000000005
P5=c35bfee5-0000-4000-8000-000000000015
NONCE=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee

cleanup() {
  "${PSQL[@]}" -c "delete from public.orders where id in ('$O1','$O2','$O3','$O4','$O5');" >/dev/null 2>&1 || true
  "${PSQL[@]}" -c "delete from auth.users where id in ('$U1','$U2','$U3','$U4','$U5');" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

for pair in "$U1:$O1:paid" "$U2:$O2:processing" "$U3:$O3:none" "$U4:$O4:canceled" "$U5:$O5:authentication_required"; do
  user="${pair%%:*}"
  rest="${pair#*:}"
  order="${rest%%:*}"
  status="${rest##*:}"
  "${PSQL[@]}" -c "insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous) values ('00000000-0000-0000-0000-000000000000','$user','authenticated','authenticated','$user@rapidual.test','x',now(),'{}','{}',now(),now(),'','','','',false,false)"
  "${PSQL[@]}" -c "insert into public.orders (id,user_id,stage,bag_count,scheduled_for) values ('$order','$user','delivered',1,now())"
  "${PSQL[@]}" -c "update public.orders set counted_at=now(), amount_cents=600, paid=false, payment_status='$status' where id='$order'"
done
"${PSQL[@]}" -c "update public.orders set paid=true where id='$O1'"
"${PSQL[@]}" -c "insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, confirm_claim_nonce) values ('$P5','$O5','processing',600,1,'pi_rollback_nonce','$NONCE')"
seeded="$("${PSQL[@]}" -t -A -c "select confirm_claim_nonce::text from public.payments where id='$P5'")"
if [[ "$seeded" != "$NONCE" ]]; then
  echo "confirm_claim_nonce was not seeded: $seeded" >&2
  exit 1
fi

before="$(shape)"
echo "before: $before"

python3 - << PY
from pathlib import Path
text = Path("$ROOT/supabase/rollbacks/0025_laundry_charge_followups.sql").read_text()
text = text.replace("commit;", "select 1/0;\n")
Path("/tmp/0025-rollback-fail.sql").write_text(text)
PY
set +e
"${PSQL[@]}" -f /tmp/0025-rollback-fail.sql >/tmp/0025-rollback-fail.out 2>&1
fail_code=$?
set -e
if [[ "$fail_code" -eq 0 ]]; then
  echo "forced rollback failure did not fail" >&2
  exit 1
fi
after_fail="$(shape)"
paid_still="$("${PSQL[@]}" -t -A -c "select payment_status from public.orders where id='$O1'")"
nonce_still="$("${PSQL[@]}" -t -A -c "select confirm_claim_nonce::text from public.payments where id='$P5'")"
if [[ "$after_fail" != "$before" || "$paid_still" != "paid" || "$nonce_still" != "$NONCE" ]]; then
  echo "mid-rollback failure changed the database: $after_fail status=$paid_still nonce=$nonce_still" >&2
  exit 1
fi
echo "forced failure left the database unchanged"

"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/0025_laundry_charge_followups.sql"
mapped="$("${PSQL[@]}" -t -A -c "select string_agg(payment_status, ',' order by id) from public.orders where id in ('$O1','$O2','$O3','$O4','$O5')")"
if [[ "$mapped" != "charged,charging,unpaid,failed,payment_needed" ]]; then
  echo "mapped statuses were $mapped" >&2
  exit 1
fi
echo "rollback mapped the new statuses"
nonce_gone="$("${PSQL[@]}" -t -A -c "select count(*) from information_schema.columns where table_schema='public' and table_name='payments' and column_name='confirm_claim_nonce'")"
if [[ "$nonce_gone" != "0" ]]; then
  echo "rollback left confirm_claim_nonce in place" >&2
  exit 1
fi
echo "rollback dropped confirm_claim_nonce"

"${PSQL[@]}" -f "$ROOT/supabase/migrations/0025_laundry_charge_followups.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/0025_laundry_charge_followups.sql"
restored="$(shape)"
echo "after reapply: $restored"
case "$restored" in
  *fns=6*paid=true*) ;;
  *) echo "0025 did not come back: $restored" >&2; exit 1 ;;
esac
nonce_back="$("${PSQL[@]}" -t -A -c "select count(*) from information_schema.columns where table_schema='public' and table_name='payments' and column_name='confirm_claim_nonce'")"
if [[ "$nonce_back" != "1" ]]; then
  echo "reapply did not restore confirm_claim_nonce" >&2
  exit 1
fi
echo "0025 rollback round trip passed"
