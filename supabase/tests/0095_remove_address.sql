-- pgTAP for migration 0095. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a5500000-0000-4000-8000-0000000000bb', public.t_user(1), 'Old', '2 Demand St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
/* What its owner's app sees. */
create function public.there(p uuid) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform public.t_as(1); set local role authenticated;
  select exists (select 1 from public.addresses where id = p) into v;
  reset role; return v;
end $$;
select ok(not has_function_privilege('anon', 'public.remove_address(uuid)', 'execute'), 'signed out: no');

select public.t_as(2);
set local role authenticated;
select lives_ok($$ select public.remove_address('a5500000-0000-4000-8000-0000000000bb') $$, 'someone else''s: nothing happens');
reset role;
select ok(public.there('a5500000-0000-4000-8000-0000000000bb'), 'and it''s still there');

select public.t_as(1);
select public.t_scheduled('f9500000-0000-4000-8000-000000000001');
select public.t_as(1);
set local role authenticated;
select throws_ok(format('select public.remove_address(%L)', public.t_address()), 'P0001', 'An order is still using this address. You can remove it once that''s done.', 'not while a pickup is on its way');
select lives_ok($$ select public.remove_address('a5500000-0000-4000-8000-0000000000bb') $$, 'one nothing uses');
select lives_ok($$ select public.remove_address('a5500000-0000-4000-8000-0000000000bb') $$, 'twice is fine');
reset role;
select ok(not public.there('a5500000-0000-4000-8000-0000000000bb') and public.there(public.t_address()), 'only that one is gone');

select public.t_server();
set local session_replication_role = replica;
update public.orders set stage = 'delivered' where address_id = public.t_address();
update public.stops set status = 'completed' where address_id = public.t_address();
update public.jobs set state = 'delivered' where address_id = public.t_address(); -- A trigger does this for a real one.
set local session_replication_role = origin;
select public.t_as(1);
set local role authenticated;
select lives_ok(format('select public.remove_address(%L)', public.t_address()), 'and once it''s delivered, that one too');
reset role;
select ok(not public.there(public.t_address()), 'gone from their list');
select is((select count(*)::int from public.addresses a join public.orders o on o.address_id = a.id where a.id = public.t_address()), 1, 'and their old order still knows where it went');

\ir 0095_rollback_body.sqlinc
select ok(to_regprocedure('public.remove_address(uuid)') is null and public.there(public.t_address()), 'rolled back, and it shows again');
\ir 0095_apply_body.sqlinc
\ir 0095_apply_body.sqlinc
select ok(to_regprocedure('public.remove_address(uuid)') is not null, 'and applied twice');
select * from finish();
rollback;
