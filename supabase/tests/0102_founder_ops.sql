-- pgTAP for migration 0102. Local database only. Volume numbers are checked as a
-- before-and-after difference so rows already in the database cannot hide a miss.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a5500000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', 'od-' || n || '@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', 'Person ' || n), now(), now(), '', '', '', '', false, false
from generate_series(8, 9) n;

create function public.t_today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.o(n int) returns uuid language sql immutable as $$ select ('d9400000-0000-4000-8000-00000000abc' || n)::uuid $$;
create function public.sw(p jsonb) returns void language sql security definer as $$
  update public.app_settings set value = value || p where key = 'founder_ops' $$;
create function public.kpis() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform public.t_as(3);
  v := public.founder_ops_kpis(public.t_today());
  perform public.t_server();
  return v;
end $$;

select is((select (value ->> 'enabled') from public.app_settings where key = 'founder_ops'), 'false', 'founder ops stays off');
select is((select (value ->> 'auto_digest') from public.app_settings where key = 'founder_ops'), 'false', 'automatic digest stays off');
select is(public.founder_ops_enabled(), false, 'the flag function agrees');

select public.t_as(1);
set local role authenticated;
select throws_ok('select public.founder_ops_kpis()', '42501', 'Admins only', 'a customer cannot read KPIs');
select throws_ok('select public.founder_ops_daily()', '42501', null, 'or the daily series');
select throws_ok('select public.generate_founder_ops_digest()', '42501', null, 'or write a digest');
select throws_ok('select * from private.founder_ops_digests', '42501', null, 'or the digest table');
reset role;

select public.t_as(3);
set local role authenticated;
select throws_ok('select public.founder_ops_kpis()', 'P0001', 'Founder ops is off', 'an admin cannot read them while the flag is off');
select is(public.founder_ops_enabled(), false, 'and sees the flag off');
reset role;

select public.sw('{"enabled": true}');
select is(public.founder_ops_enabled(), true, 'turning the flag on');

create temporary table before_k as select public.kpis() as v;
select ok((select (v -> 'on_time' ->> 'pct') is null or (v -> 'on_time' ->> 'timed')::int > 0 from before_k), 'on-time pct is blank until a timed stop exists');
select ok((select (v -> 'washhq_turnaround' ->> 'median_hours') is null or (v -> 'washhq_turnaround' ->> 'orders')::int > 0 from before_k), 'turnaround stays blank until a real return exists');

-- Laundry and retail volume, from real orders placed today.
select public.t_scheduled(public.o(1));
insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, confirm_by)
values ('e9400000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 4000, 599, 775, 310, 'placed', now(), now() - interval '5 minutes');
insert into public.retail_orders (id, user_id, status, subtotal_cents)
values ('f9400000-0000-4000-8000-000000000001', public.t_user(1), 'paid', 2500);

create temporary table after_vol as select public.kpis() as v;
select is(((select v ->> 'laundry_orders' from after_vol)::int - (select v ->> 'laundry_orders' from before_k)::int), 1, 'one laundry order booked today');
select is(((select v ->> 'retail_orders' from after_vol)::int - (select v ->> 'retail_orders' from before_k)::int), 2, 'one shop order and one paid cart order');

-- On time: one pickup inside its window, one after it.
alter table public.orders disable trigger user;
update public.orders set scheduled_for = (public.t_today() + time '09:00') at time zone 'America/Los_Angeles' where id = public.o(1);
alter table public.orders enable trigger user;
select public.t_scheduled(public.o(2));
alter table public.orders disable trigger user;
update public.orders set scheduled_for = (public.t_today() + time '09:00') at time zone 'America/Los_Angeles' where id = public.o(2);
alter table public.orders enable trigger user;
alter table public.stops disable trigger user;
-- Same driver and day needs a different seq on each stop.
update public.stops set assigned_driver_id = public.t_user(4), service_date = public.t_today(), seq = 940, status = 'completed',
  completed_at = (public.t_today() + time '10:30') at time zone 'America/Los_Angeles'
  where order_id = public.o(1) and kind = 'laundry_pickup';
update public.stops set assigned_driver_id = public.t_user(4), service_date = public.t_today(), seq = 941, status = 'completed',
  completed_at = (public.t_today() + time '11:30') at time zone 'America/Los_Angeles'
  where order_id = public.o(2) and kind = 'laundry_pickup';
alter table public.stops enable trigger user;

create temporary table after_time as select public.kpis() as v;
select is(((select v -> 'on_time' ->> 'timed' from after_time)::int - (select v -> 'on_time' ->> 'timed' from before_k)::int), 2, 'two timed pickups');
select is(((select v -> 'on_time' ->> 'on_time' from after_time)::int - (select v -> 'on_time' ->> 'on_time' from before_k)::int), 1, 'one of them on time');
select ok((select (v -> 'on_time' ->> 'pct') is not null from after_time), 'on-time pct is a real ratio once there are timed stops');

-- WashHQ intake to return: bag scanned in, then the return finished two hours later.
-- Clock times stay on the Pacific day, so a run just after midnight still counts.
insert into public.bag_events (bag_id, from_status, to_status, created_at)
select id, 'picked_up', 'at_washhq', (public.t_today() + time '08:00') at time zone 'America/Los_Angeles'
from public.bags where order_id = public.o(1);
alter table public.stops disable trigger user;
update public.stops set status = 'completed', service_date = public.t_today(),
  completed_at = (public.t_today() + time '10:00') at time zone 'America/Los_Angeles'
  where order_id = public.o(1) and kind = 'laundry_return';
alter table public.stops enable trigger user;
create temporary table after_turn as select public.kpis() as v;
select is(((select v -> 'washhq_turnaround' ->> 'orders' from after_turn)::int - (select v -> 'washhq_turnaround' ->> 'orders' from before_k)::int), 1, 'one intake-to-return pair');
select ok((select (v -> 'washhq_turnaround' ->> 'median_hours') is not null from after_turn), 'median hours comes from those timestamps');

-- Unmet store searches: two people stay hidden, three people show the store name only.
insert into public.store_leads (key, name) values
  ('founder ops books', 'Founder Ops Books'),
  ('quiet lead', 'Quiet Lead');
insert into public.store_suggestions (key, user_id, note) values
  ('founder ops books', public.t_user(1), 'call me at 9495550100'),
  ('founder ops books', public.t_user(2), 'secret note'),
  ('founder ops books', public.t_user(8), null),
  ('quiet lead', public.t_user(1), 'only me'),
  ('quiet lead', public.t_user(2), null);
insert into private.shop_searches (user_id, term, day, found) values
  (public.t_user(1), 'birthday candles', public.t_today(), 0),
  (public.t_user(2), 'birthday candles', public.t_today(), 0),
  (public.t_user(8), 'birthday candles', public.t_today(), 0),
  (public.t_user(1), 'rare tea', public.t_today(), 0),
  (public.t_user(2), 'rare tea', public.t_today(), 0);

create temporary table after_search as select public.kpis() as v;
select ok((select v -> 'unmet_store_searches' @> '[{"name":"Founder Ops Books","people":3}]' from after_search), 'three shoppers asking for a store');
select ok((select not (v -> 'unmet_store_searches' @> '[{"name":"Quiet Lead"}]') from after_search), 'two shoppers stay hidden');
select ok((select v -> 'unmet_product_searches' @> '[{"term":"birthday candles","people":3}]' from after_search), 'three shoppers searched and found nothing');
select ok((select not (v -> 'unmet_product_searches' @> '[{"term":"rare tea"}]') from after_search), 'two product searchers stay hidden');
select ok((select v::text !~ '9495550100' and v::text !~ 'secret note' and v::text !~ 'a5500000' from after_search), 'no phone, note, or shopper id');

-- Open problem reports, counted by issue. Resolved ones drop out.
insert into public.claims (id, user_id, issue, details, status)
values
  ('c9400000-0000-4000-8000-000000000001', public.t_user(1), 'late', 'driver was late', 'open'),
  ('c9400000-0000-4000-8000-000000000002', public.t_user(1), 'damage', 'torn shirt', 'resolved');
create temporary table after_claims as select public.kpis() as v;
select is(((select v -> 'open_problem_reports' ->> 'total' from after_claims)::int - (select v -> 'open_problem_reports' ->> 'total' from before_k)::int), 1, 'one open report');
select ok((select (v -> 'open_problem_reports' -> 'by_issue' ->> 'late')::int >= 1 from after_claims), 'the open late report is in the issue counts');
select ok((select v::text !~ 'torn shirt' and v::text !~ 'driver was late' from after_claims), 'report details stay out of the digest');

-- SLA: an on-demand search that has waited more than three minutes, and a shop confirm that is overdue.
insert into public.jobs (id, mode, state, user_id, address_id, zip, bags, bag_cents, client_request_id, search_started_at, updated_at)
values ('b9400000-0000-4000-8000-000000000001', 'on_demand', 'offering', public.t_user(9), public.t_address(), '92660', 2, 1300, 'c9400000-0000-4000-8000-000000000099', now() - interval '10 minutes', now() - interval '10 minutes');
create temporary table after_sla as select public.kpis() as v;
select ok((select v -> 'sla_breaches' @> '[{"kind":"on_demand","reason":"no_match","ref":"b9400000-0000-4000-8000-000000000001"}]' from after_sla), 'a search with no driver is an SLA breach');
select ok((select v -> 'sla_breaches' @> '[{"kind":"shop_confirm","reason":"confirm_overdue","ref":"e9400000-0000-4000-8000-000000000001"}]' from after_sla), 'a shop order past its confirm time is an SLA breach');
select ok((select v::text !~ 'Person 9' and v::text !~ 'Demand St' from after_sla), 'SLA rows carry no name or address');

-- Digest: live numbers, stored only when asked, and the automatic tick stays off.
select public.t_as(3);
set local role authenticated;
select is((public.founder_ops_digest(public.t_today()) ->> 'stored')::boolean, false, 'no stored digest yet');
select is((public.generate_founder_ops_digest(public.t_today()) ->> 'laundry_orders'), (public.founder_ops_kpis(public.t_today()) ->> 'laundry_orders'), 'the digest matches the live laundry count');
select is((public.founder_ops_digest(public.t_today()) ->> 'stored')::boolean, true, 'and is stored');
select throws_ok('select public.founder_ops_daily(0)', '22023', null, 'zero days is not a range');
reset role;
select is((public.founder_ops_digest_tick() ->> 'written')::boolean, false, 'the tick writes nothing while auto_digest is off');
select public.sw('{"auto_digest": true}');
select is((public.founder_ops_digest_tick() ->> 'written')::boolean, true, 'and writes yesterday once auto_digest is on');
select public.sw('{"enabled": false, "auto_digest": false}');

select public.t_as(3);
set local role authenticated;
select throws_ok('select public.founder_ops_kpis()', 'P0001', 'Founder ops is off', 'turning the flag off hides the numbers again');
reset role;

select * from finish();
rollback;
