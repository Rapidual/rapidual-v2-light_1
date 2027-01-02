-- pgTAP for migration 0151. Local database only, with a made-up driver and rates.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.rate(p_from date) returns void language sql security definer as $$ insert into private.driver_pay_rules (effective_from, laundry_stop_cents, store_stop_cents, bundled_store_cents, mile_cents) values (p_from, 400, 400, 300, 38) $$;
create function public.no_rates() returns void language sql security definer as $$ delete from private.driver_pay_rules $$;

select is((select count(*)::int from private.driver_pay_rules), 0, 'no rates ship with the app');
update public.app_settings set value = value || '{"enabled": true}' where key = 'driver_pay';
select public.t_as(4);
set local role authenticated;
select is(public.driver_pay(), false, 'the switch alone shows a driver nothing');
select throws_ok($$ select public.my_earnings(public.tod(), public.tod()) $$, '42501', 'This isn''t open yet.', 'not even a $0.00 day');
select public.rate(public.tod() + 1);
select is(public.driver_pay(), false, 'rates that start tomorrow wait for tomorrow');
select public.rate(public.tod());
select is(public.driver_pay(), true, 'rates that started today turn it on');
select is(public.my_earnings(public.tod(), public.tod()) #>> '{rates,laundry_stop_cents}', '400', 'and the driver sees the ones that were saved');
select public.t_as(1);
select is(public.driver_pay(), false, 'a customer never does');
reset role;
update public.app_settings set value = value || '{"enabled": false}' where key = 'driver_pay';
select public.t_as(4);
set local role authenticated;
select is(public.driver_pay(), false, 'and the switch still turns it off');
reset role;

-- ── Undo, and again ──
update public.app_settings set value = value || '{"enabled": true}' where key = 'driver_pay';
select public.no_rates();
\ir 0151_rollback_body.sqlinc
select public.t_as(4);
select is(public.driver_pay(), true, 'the rollback puts back what was there');
\ir 0151_apply_body.sqlinc
\ir 0151_apply_body.sqlinc
select is(public.driver_pay(), false, 'and it can go on twice');
select is(has_function_privilege('authenticated', 'public.driver_pay()', 'execute') and not has_function_privilege('anon', 'public.driver_pay()', 'execute'), true, 'the same people can ask');
select * from finish();
rollback;
