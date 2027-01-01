-- Driver shifts and route acceptance. Only the two functions write a shift, and
-- a stop is accepted by the driver it is assigned to, at the server's time.

begin;
select plan(39);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('a4300000-0000-4000-8000-00000000000' || n)::uuid,
  'authenticated', 'authenticated', 'shift-' || n || '@rapidual.test', 'test-not-a-login', now(),
  '{}', '{"full_name":"Test"}', now(), now(), '', '', '', '', false, false
from generate_series(1, 4) n;

-- 1 and 2 drive, 3 is a customer, 4 is an admin.
update public.profiles set is_driver = true where id in ('a4300000-0000-4000-8000-000000000001', 'a4300000-0000-4000-8000-000000000002');
update public.profiles set is_admin = true where id = 'a4300000-0000-4000-8000-000000000004';
insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
  ('b4300000-0000-4000-8000-000000000001', 'a4300000-0000-4000-8000-000000000003', 'scheduled', 1, now() + interval '3 days'),
  ('b4300002-0000-4000-8000-000000000002', 'a4300000-0000-4000-8000-000000000003', 'scheduled', 1, now() + interval '3 days');
update public.stops set service_date = date '2030-01-07', assigned_driver_id = 'a4300000-0000-4000-8000-000000000001', seq = 91
  where order_id = 'b4300000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
update public.stops set service_date = date '2030-01-07', assigned_driver_id = 'a4300000-0000-4000-8000-000000000002', seq = 92
  where order_id = 'b4300002-0000-4000-8000-000000000002' and kind = 'laundry_pickup';

create function pg_temp.act_as(p text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p, true), set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.stop_of(p text) returns uuid language sql as $$
  select id from public.stops where order_id = p::uuid and kind = 'laundry_pickup' $$;
create function pg_temp.no_user() returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true); end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ── Grants ─────────────────────────────────────────────────
select is(has_table_privilege(r, 'public.driver_shifts', p), e, format('%s %s on driver_shifts is %s', r, p, e))
from (values ('authenticated', 'select', true), ('authenticated', 'insert', false), ('authenticated', 'update', false),
  ('authenticated', 'delete', false), ('authenticated', 'truncate', false), ('anon', 'select', false)) v(r, p, e);
select is(has_function_privilege(r, f, 'execute'), e, format('%s execute %s is %s', r, f, e))
from (values ('anon', 'public.go_online()', false), ('anon', 'public.go_offline()', false), ('anon', 'public.accept_route(date)', false),
  ('authenticated', 'public.go_online()', true), ('authenticated', 'public.go_offline()', true), ('authenticated', 'public.accept_route(date)', true),
  ('authenticated', 'public.keep_stop_acceptance()', false)) v(r, f, e);
select is((select relrowsecurity from pg_class where oid = 'public.driver_shifts'::regclass), true, 'RLS is on for driver_shifts');

-- ── Online and offline ─────────────────────────────────────
select pg_temp.act_as('a4300000-0000-4000-8000-000000000003');
set local role authenticated;
select throws_ok('select public.go_online()', '42501', 'Only a driver can go online', 'a customer cannot go online');
select lives_ok('select public.go_offline()', 'going offline with no shift is not an error');
reset role;
select is_empty('select 1 from public.driver_shifts', 'and it writes nothing');

select pg_temp.act_as('a4300000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.go_online(), now(), 'a driver goes online now');
select is(public.go_online(), now(), 'a second tap keeps the same shift');
select is((select count(*)::int from public.driver_shifts), 1, 'one open shift');
select throws_ok($$insert into public.driver_shifts (driver_id) values (auth.uid())$$, '42501', null, 'a driver cannot write a shift directly');
select throws_ok($$update public.driver_shifts set started_at = now() - interval '9 hours'$$, '42501', null, 'or add hours to one');
reset role;
select pg_temp.act_as('a4300000-0000-4000-8000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.driver_shifts), 0, 'another driver does not see it');
reset role;
select pg_temp.act_as('a4300000-0000-4000-8000-000000000004');
set local role authenticated;
select is((select count(*)::int from public.driver_shifts where ended_at is null), 1, 'dispatch sees who is online');
reset role;
select pg_temp.act_as('a4300000-0000-4000-8000-000000000001');
set local role authenticated;
select public.go_offline();
select is((select count(*)::int from public.driver_shifts where ended_at is null), 0, 'going offline ends the shift');
reset role;

-- A switch left on overnight.
delete from public.driver_shifts;
insert into public.driver_shifts (driver_id, started_at) values
  ('a4300000-0000-4000-8000-000000000001', timestamptz '2026-03-02 17:00:00-08');
set local role authenticated;
select is(public.go_online(), now(), 'a new day starts a new shift');
select is((select ended_at from public.driver_shifts where ended_at is not null), timestamptz '2026-03-03 00:00:00-08', 'the forgotten one ends at its own midnight');
reset role;
delete from public.driver_shifts;
insert into public.driver_shifts (driver_id, started_at) values
  ('a4300000-0000-4000-8000-000000000001', timestamptz '2026-03-02 17:00:00-08');
select pg_temp.no_user();
update public.profiles set is_driver = false where id = 'a4300000-0000-4000-8000-000000000001';
select pg_temp.act_as('a4300000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok('select public.go_offline()', 'a shift can end after the driver role is removed');
select is((select ended_at from public.driver_shifts), timestamptz '2026-03-03 00:00:00-08', 'with no more than that day of hours');
reset role;
select pg_temp.no_user();
update public.profiles set is_driver = true where id = 'a4300000-0000-4000-8000-000000000001';
select pg_temp.act_as('a4300000-0000-4000-8000-000000000001');

-- ── Acceptance ─────────────────────────────────────────────
set local role authenticated;
select is(public.accept_route(date '2030-01-07'), 1, 'a driver accepts their own stops for the day');
select is(public.accept_route(date '2030-01-07'), 0, 'accepting twice changes nothing');
select is((select accepted_at from public.stops where id = pg_temp.stop_of('b4300000-0000-4000-8000-000000000001')), now(), 'the time is the server''s');
update public.stops set accepted_at = null where id = pg_temp.stop_of('b4300000-0000-4000-8000-000000000001');
select isnt((select accepted_at from public.stops where id = pg_temp.stop_of('b4300000-0000-4000-8000-000000000001')), null, 'a driver cannot take acceptance back quietly');
reset role;
select is((select accepted_at from public.stops where id = pg_temp.stop_of('b4300002-0000-4000-8000-000000000002')), null, 'the other driver''s stop is untouched');

select pg_temp.act_as('a4300000-0000-4000-8000-000000000004');
set local role authenticated;
update public.stops set accepted_at = now() where id = pg_temp.stop_of('b4300002-0000-4000-8000-000000000002');
select is((select accepted_at from public.stops where id = pg_temp.stop_of('b4300002-0000-4000-8000-000000000002')), null, 'dispatch cannot accept for a driver');
update public.stops set assigned_driver_id = 'a4300000-0000-4000-8000-000000000002', seq = 93 where id = pg_temp.stop_of('b4300000-0000-4000-8000-000000000001');
select is((select accepted_at from public.stops where id = pg_temp.stop_of('b4300000-0000-4000-8000-000000000001')), null, 'a new driver has to accept it again');
reset role;

-- ── Rollback ───────────────────────────────────────────────
select throws_ok($q$do $x$ begin if exists (select 1 from public.driver_shifts) and coalesce(current_setting('rapidual.drop_driver_shifts', true), '') <> 'yes' then raise exception 'has rows'; end if; end $x$$q$,
  'P0001', 'has rows', 'the rollback refuses while there are hours to lose');
select set_config('rapidual.drop_driver_shifts', 'yes', true);
\ir 0041_rollback_body.sqlinc
select ok(to_regclass('public.driver_shifts') is null and not exists (
  select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stops' and column_name = 'accepted_at'), 'the rollback removes both');
\ir 0041_apply_body.sqlinc
select ok(to_regprocedure('public.go_online()') is not null, 'and the migration applies again');

select * from finish();
rollback;
