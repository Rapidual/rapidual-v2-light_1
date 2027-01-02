-- pgTAP for migration 0055. Local database only.

begin;
select no_plan();
\ir 0152_rollback_body.sqlinc
\ir on_demand_fixture.sqlinc

-- ── Every move, and nothing else ───────────────────────────
create temporary table legal (f public.job_state, t public.job_state, m text);
insert into legal select a::public.job_state, b::public.job_state, m from (values
  ('requested','offering'),('requested','accepted'),('requested','expired'),('requested','canceled'),('offering','accepted'),('offering','no_driver'),('offering','canceled'),
  ('no_driver','offering'),('no_driver','expired'),('no_driver','canceled'),('accepted','en_route'),('accepted','canceled'),('en_route','arrived'),('en_route','canceled'),
  ('arrived','picked_up'),('arrived','canceled'),('picked_up','at_washhq'),('at_washhq','counted'),('counted','ready'),('ready','out_for_delivery'),('out_for_delivery','delivered'),('out_for_delivery','ready')
) v(a, b), unnest(array['on_demand','scheduled']) m
union all values ('accepted'::public.job_state,'offering'::public.job_state,'on_demand'),('en_route','offering','on_demand'),('accepted','requested','scheduled'),('en_route','accepted','scheduled');
select is((select count(*)::int from unnest(enum_range(null::public.job_state)) a, unnest(enum_range(null::public.job_state)) b, unnest(array['on_demand','scheduled']) way
  where private.job_move_allowed(a, b, way) <> exists (select 1 from legal l where l.f = a and l.t = b and l.m = way)), 0, 'all 392 pairs: the design''s moves are allowed and no others');

-- ── The switch ─────────────────────────────────────────────
select is(public.on_demand_status(public.t_address()) ->> 'reason', 'off', 'off to start');
select throws_ok($$ select public.t_open() $$, 'P0001', 'Pick up now is not open here', 'so nobody can ask');
update public.app_settings set value = value || jsonb_build_object('testers', jsonb_build_array(public.t_user(1))) where key = 'on_demand';
select is(public.on_demand_status(public.t_address()) ->> 'reason', 'open', 'a tester can, before it''s on');
update public.app_settings set value = value || '{"testers": [], "enabled": true}' where key = 'on_demand';
select is((public.on_demand_status(public.t_address(), '2027-01-05 23:30-08') ->> 'night_fee_cents')::int, 500, 'the night fee starts at 10 PM');
select is((public.on_demand_status(public.t_address(), '2027-01-06 05:59-08') ->> 'night_fee_cents')::int, 500, 'runs until 6 AM');
select is((public.on_demand_status(public.t_address(), '2027-01-06 06:00-08') ->> 'night_fee_cents')::int, 0, 'and stops');
select is(public.on_demand_status(public.t_address(), '2027-01-08 23:00-08') ->> 'ready_by', '2027-01-11', 'Friday night comes back Monday');
insert into public.app_settings (key, value) values ('closed_dates', '[{"date": "2027-01-01", "name": "New Year''s Day"}]') on conflict (key) do update set value = excluded.value;
select is(public.on_demand_status(public.t_address(), '2027-01-01 12:00-08') ->> 'closed_for', 'New Year''s Day', 'closed dates apply');
select results_eq($$ select count(*)::int, count(*) filter (where opens = '08:00' and closes = '20:00')::int, count(*) filter (where enabled)::int from public.on_demand_areas $$, $$ values (21, 20, 21) $$, 'all 21 pilot ZIPs, 8 to 8. The fixture opens one all day');
update public.on_demand_areas set opens = default, closes = default where zip = '92660';
select is((public.on_demand_status(public.t_address(), '2027-01-01 12:00-08') ->> 'opens_at')::timestamptz, '2027-01-02 08:00-08'::timestamptz, 'and it says when it opens');
select is((select string_agg(public.on_demand_status(public.t_address(), ('2027-01-05 ' || t || '-08')::timestamptz) ->> 'reason', ' ' order by t) from unnest(array['07:59', '08:00', '19:59', '20:00']) t), 'hours open open hours', '8 AM to 8 PM');
select is((public.on_demand_status(public.t_address(), '2027-01-05 20:00-08') ->> 'opens_at')::timestamptz, '2027-01-06 08:00-08'::timestamptz, 'after hours, it opens at 8 the next day');
update public.on_demand_areas set opens = '18:00', closes = '02:00' where zip = '92660';
select is(public.on_demand_status(public.t_address(), '2027-01-05 01:30-08') ->> 'reason', 'open', 'hours can pass midnight');
select is(public.on_demand_status(public.t_address(), '2027-01-05 12:00-08') ->> 'reason', 'hours', 'and close');
update public.on_demand_areas set enabled = false, opens = '00:00', closes = '24:00' where zip = '92660';
select is(public.on_demand_status(public.t_address()) ->> 'reason', 'area', 'a ZIP can be switched off');
update public.on_demand_areas set enabled = true where zip = '92660';
delete from public.app_settings where key = 'closed_dates';

-- ── Asking ─────────────────────────────────────────────────
select throws_ok($$ select public.t_open(p_seen => 100) $$, 'P0001', 'The price changed', 'the price has to be the one they saw');
select throws_ok($$ select public.t_open(p_bags => 1) $$, '22023', null, 'two bags at least, since one loses money');
select throws_ok($$ select public.t_open(p_bags => 11) $$, '22023', null, 'ten bags at most');
select public.t_scheduled('b5500000-0000-4000-8000-000000000009');
update public.orders set payment_status = 'payment_needed', payment_failed_at = now(), counted_at = now() where id = 'b5500000-0000-4000-8000-000000000009';
select is(public.on_demand_status(public.t_address()) ->> 'reason', 'unpaid', 'an unpaid pickup is named as the reason');
select throws_ok($$ select public.t_open(p_seen => 2799) $$, 'P0001', 'Pick up now is not open here', 'someone who owes for a pickup settles that first');
delete from public.orders where id = 'b5500000-0000-4000-8000-000000000009';
delete from public.jobs where mode = 'scheduled' and user_id = public.t_user(1);
update public.profiles set deletion_pending_at = now() where id = public.t_user(1);
select throws_ok($$ select public.t_open() $$, 'P0001', 'This account is being deleted', 'and a closing account can''t ask');
update public.profiles set deletion_pending_at = null where id = public.t_user(1);
create temporary table j as select * from public.t_open();
grant select on j to authenticated;
select is((select state from j), 'requested', 'asked');
select is((public.t_open()).id, (select id from j), 'the same request twice is one job');
select throws_ok($$ select public.t_open(p_request => gen_random_uuid()) $$, 'P0001', 'You already have a pickup on the way', 'one at a time');
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 0, 'no order until a driver says yes');
select is((public.confirm_job_hold((select id from j))).state, 'offering', 'the hold starts the search');
select is((public.confirm_job_hold((select id from j))).state, 'offering', 'and a second message about it changes nothing');
select results_eq(format('select to_state::text from public.job_events where job_id = %L order by id', (select id from j)), $$ values ('requested'), ('offering') $$, 'one row for each move');

-- ── Who can touch it ───────────────────────────────────────
select public.t_as(1);
set local role authenticated;
select is((select count(*)::int from public.jobs), 1, 'a customer reads their own job');
select throws_ok($$ update public.jobs set state = 'delivered' $$, '42501', null, 'and can''t write it');
select throws_ok($$ insert into public.job_events (job_id, to_state, actor) select id, 'delivered', 'customer' from public.jobs $$, '42501', null, 'or its history');
select throws_ok($$ delete from public.job_events $$, '42501', null, 'which nobody can erase');
select throws_ok($$ select public.cancel_job((select id from public.jobs), 'server', null) $$, '42501', null, 'or cancel around the fee');
select is(public.cancel_quote((select id from public.jobs)), 0, 'free before a match');
reset role;
select public.t_as(2);
set local role authenticated;
select is((select count(*)::int from public.jobs), 0, 'nobody else sees it');
select throws_ok(format('select public.cancel_quote(%L)', (select id from j)), '42501', null, 'or its price');
reset role;
select public.t_server();
select throws_ok(format('select public.cancel_job(%L, ''customer'', %L)', (select id from j), public.t_user(2)), '42501', null, 'or cancels it');
select is((public.cancel_job((select id from j), 'customer', public.t_user(1))).state, 'canceled', 'the customer can');
select is((public.cancel_job((select id from j), 'customer', public.t_user(1))).state, 'canceled', 'twice is once');

-- ── Scheduled orders have jobs too, and follow the bags ────
select public.t_scheduled('b5500000-0000-4000-8000-000000000001');
create temporary table s as select id from public.jobs where order_id = 'b5500000-0000-4000-8000-000000000001';
select is((select mode || ' ' || state from public.jobs where id = (select id from s)), 'scheduled requested', 'booking makes one');
update public.stops set assigned_driver_id = public.t_user(5) where order_id = 'b5500000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
select is((select state || ' ' || (driver_id = public.t_user(5)) from public.jobs where id = (select id from s)), 'accepted true', 'assigning a driver accepts it');
update public.stops set assigned_driver_id = null where order_id = 'b5500000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
select is((select state::text from public.jobs where id = (select id from s)), 'requested', 'taking them off puts it back');
update public.stops set assigned_driver_id = public.t_user(5), status = 'enroute' where order_id = 'b5500000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
update public.orders set updated_at = now() where id = 'b5500000-0000-4000-8000-000000000001';
select is((select state::text from public.jobs where id = (select id from s)), 'en_route', 'on the way');
update public.bags set custody = 'picked_up' where order_id = 'b5500000-0000-4000-8000-000000000001';
update public.bags set custody = 'at_washhq' where order_id = 'b5500000-0000-4000-8000-000000000001';
select is((select state::text from public.jobs where id = (select id from s)), 'at_washhq', 'scans carry it to WashHQ');
update public.bags set custody = 'counted' where order_id = 'b5500000-0000-4000-8000-000000000001';
update public.bags set custody = 'washing' where order_id = 'b5500000-0000-4000-8000-000000000001';
update public.bags set custody = 'ready' where order_id = 'b5500000-0000-4000-8000-000000000001';
update public.bags set custody = 'out_for_delivery' where order_id = 'b5500000-0000-4000-8000-000000000001';
update public.bags set custody = 'delivered' where order_id = 'b5500000-0000-4000-8000-000000000001';
select is((select state::text from public.jobs where id = (select id from s)), 'delivered', 'and home');
select ok((select bool_and(private.job_move_allowed(e.from_state, e.to_state, 'scheduled')) from public.job_events e where e.job_id = (select id from s) and e.from_state is not null), 'with every step on the record');
select public.t_scheduled('b5500000-0000-4000-8000-000000000002');
delete from public.orders where id = 'b5500000-0000-4000-8000-000000000002';
select ok((select bool_and(state = 'canceled') from public.jobs where user_id = public.t_user(1) and mode = 'scheduled' and order_id is null), 'canceling a scheduled pickup keeps its job, canceled');

-- ── Deleting an account ────────────────────────────────────
delete from auth.users where id = public.t_user(1);
select is((select count(*)::int from public.jobs where lat is not null or instructions is not null or address_id is not null), 0, 'leaves no person and no place behind');

select * from finish();
rollback;
