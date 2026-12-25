#!/usr/bin/env bash
# Races real connections against each other on the LOCAL database. It checks that a
# job gets exactly one driver and one order when:
#   1. two drivers accept at the same instant (one holds the offer, one doesn't),
#   2. one driver's phone sends the same tap 8 times,
#   3. the driver accepts while the customer cancels,
#   4. 6 dispatch ticks run at once.
# Everything it adds is removed at the end.
set -euo pipefail
export PGPASSWORD="${PGPASSWORD:-postgres}"
DB=(psql -h 127.0.0.1 -p "${DB_PORT:-54322}" -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt)
ROUNDS="${ROUNDS:-15}"
C=e5700000-0000-4000-8000-000000000001; D1=e5700000-0000-4000-8000-000000000004; D2=e5700000-0000-4000-8000-000000000005; A=e5700000-0000-4000-8000-0000000000aa
claims() { echo "select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', '$1', false), set_config('request.jwt.claim.role', 'authenticated', false);"; }
server="select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false), set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false);"
one() { "${DB[@]}" -c "$1" | tail -1; }

BEFORE=$(one "select value from public.app_settings where key = 'on_demand'")
CLOSED=$(one "select replace(value::text, '''', '''''') from public.app_settings where key = 'closed_dates'")
HAD_CRON=$(one "select count(*) from cron.job where jobname = 'dispatch-tick'" 2>/dev/null || echo 0)
cleanup() {
  "${DB[@]}" >/dev/null <<SQL || true
$server
delete from public.jobs where user_id = '$C';
delete from public.orders where user_id = '$C';
delete from auth.users where id in ('$C', '$D1', '$D2');
update public.app_settings set value = '$BEFORE' where key = 'on_demand';
update public.app_settings set value = '$CLOSED' where key = 'closed_dates';
update public.on_demand_areas set opens = '08:00', closes = '20:00';
SQL
  [ "$HAD_CRON" = 1 ] && "${DB[@]}" -c "select cron.schedule('dispatch-tick', '5 seconds', 'select public.dispatch_tick()')" >/dev/null || true
}
trap cleanup EXIT
[ "$HAD_CRON" = 1 ] && "${DB[@]}" -c "select cron.unschedule('dispatch-tick')" >/dev/null
"${DB[@]}" >/dev/null <<SQL
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', 'race-' || right(id, 1) || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Race Test"}', now(), now(), '', '', '', '', false, false
from unnest(array['$C', '$D1', '$D2']) id;
update public.profiles set is_driver = true where id in ('$D1', '$D2');
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values ('$A', '$C', 'Home', '1 Race St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
insert into public.driver_shifts (driver_id) values ('$D1'), ('$D2');
update public.app_settings set value = value || jsonb_build_object('enabled', true, 'driver_offers', 'test', 'offer_drivers', jsonb_build_array('$D1', '$D2')) where key = 'on_demand';
-- This runs at night and on Christmas too.
update public.on_demand_areas set opens = '00:00', closes = '24:00';
update public.app_settings set value = '[]' where key = 'closed_dates';
SQL

new_job() { # a job in "offering", with both drivers online and free
  "${DB[@]}" <<SQL | tail -1
$server
delete from public.jobs where user_id = '$C';
delete from public.orders where user_id = '$C';
insert into public.driver_locations (driver_id, spot, lat, lng) select id::uuid, extensions.st_setsrid(extensions.st_makepoint(-117.87, 33.62), 4326)::extensions.geography, 33.62, -117.87 from unnest(array['$D1', '$D2']) id on conflict (driver_id) do update set seen_at = now();
select (public.confirm_job_hold((public.open_job('$C', '$A', 2, 1300, 1300 + 1499 + (public.on_demand_status('$A') ->> 'night_fee_cents')::int, gen_random_uuid(), 'leave_at_door', null, 'scheduled')).id)).id;
SQL
}
offer_of() { one "$server select id || ' ' || driver_id from public.job_offers where job_id = '$1' and state = 'open'"; }
check() { # job, wanted accepted offers, label
  local got; got=$(one "select (select count(*) from public.job_offers where job_id = '$1' and state = 'accepted') || ' ' || (select count(*) from public.orders where user_id = '$C') || ' ' || (select count(*) from public.job_events where job_id = '$1' and to_state = 'accepted') || ' ' || (select count(*) from public.job_offers where job_id = '$1' and state = 'open')")
  [ "$got" = "$2" ] || { echo "FAIL $3: accepted, orders, moves, open = $got, wanted $2"; exit 1; }
}

for i in $(seq "$ROUNDS"); do
  j=$(new_job)
  for _ in 1 2 3 4 5 6; do "${DB[@]}" -c "$server select public.dispatch_tick();" >/dev/null & done; wait
  n=$(one "select count(*) from public.job_offers where job_id = '$j' and state = 'open'")
  [ "$n" = 1 ] || { echo "FAIL ticks: $n open offers"; exit 1; }
  read -r o d <<<"$(offer_of "$j")"
  other=$([ "$d" = "$D1" ] && echo "$D2" || echo "$D1")
  for _ in 1 2 3 4 5 6 7 8; do "${DB[@]}" -c "$(claims "$d") select public.accept_offer('$o');" >/dev/null & done
  "${DB[@]}" -c "$(claims "$other") select public.accept_offer('$o');" >/dev/null 2>&1 &
  wait
  check "$j" "1 1 1 0" "accept"
done
echo "PASS  $ROUNDS rounds: 6 ticks at once make one offer. 9 taps at once make one driver, one order."

before=0; after=0; ERR=$(mktemp)
for i in $(seq "$ROUNDS"); do
  j=$(new_job); "${DB[@]}" -c "$server select public.dispatch_tick();" >/dev/null
  read -r o d <<<"$(offer_of "$j")"
  # Half the rounds give the driver a small head start, so both orders of events happen.
  "${DB[@]}" -c "$(claims "$d") select public.accept_offer('$o');" >/dev/null 2>>"$ERR" &
  [ $((i % 2)) = 0 ] && sleep 0.02
  "${DB[@]}" -c "$server select public.cancel_job('$j', 'customer', '$C');" >/dev/null 2>>"$ERR" &
  wait
  # A match can still be canceled, so the job always ends canceled, with no order and no offer left.
  r=$(one "select state || ' ' || (select count(*) from public.orders where user_id = '$C') || ' ' || (select count(*) from public.job_offers where job_id = '$j' and state = 'open') from public.jobs where id = '$j'")
  [ "$r" = "canceled 0 0" ] || { echo "FAIL cancel against accept: state, orders, open = $r"; cat "$ERR"; exit 1; }
  if [ "$(one "select count(*) from public.job_events where job_id = '$j' and to_state = 'accepted'")" = 1 ]; then after=$((after + 1)); else before=$((before + 1)); fi
done
[ -s "$ERR" ] && { echo "FAIL cancel against accept: errors"; cat "$ERR"; exit 1; }
echo "PASS  $ROUNDS rounds: cancel against accept leaves no order and no offer ($before canceled first, $after accepted first)."
