-- pgTAP for migration 0090. Local database only.

begin;
select plan(9);
\ir on_demand_fixture.sqlinc
create function public.o() returns uuid language sql immutable as $$ select 'd9000000-0000-4000-8000-000000000001'::uuid $$;
create function public.door() returns uuid language sql security definer as $$ select id from public.stops where order_id = public.o() and kind = 'laundry_pickup' $$;
create function public.pt() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
select public.t_server();
select public.t_scheduled(public.o());
do $$ begin
  if to_regclass('public.route_plans') is null then
    create table public.route_plans (id uuid primary key default gen_random_uuid(), driver_id uuid, service_date date, depot_lat float8, depot_lng float8, matrix_source text, distance_m int, duration_s int, drive_s int, service_s int, wait_s int, late_stops int, on_time_stops int, feasible boolean, computed_at timestamptz default now());
    create table public.route_plan_stops (plan_id uuid, stop_id uuid, seq integer, kind text, eta_min numeric, wait_min numeric not null default 0, leg_meters int, leg_seconds int, load_bags int, load_parcels int);
  end if;
end $$;
update public.app_settings set value = value || '{"eta": true}' where key = 'delight';
update public.stops set assigned_driver_id = public.t_user(5), service_date = public.pt() where id = public.door();
set local session_replication_role = replica;
update public.stops set accepted_at = now() where id = public.door();
with p as (insert into public.route_plans (driver_id, service_date, depot_lat, depot_lng, matrix_source, distance_m, duration_s, drive_s, service_s, wait_s, late_stops, on_time_stops, feasible)
  values (public.t_user(5), public.pt(), 33.68, -117.83, 'mapbox', 1, 1, 1, 1, 0, 0, 1, true) returning id)
insert into public.route_plan_stops (plan_id, stop_id, seq, kind, eta_min, wait_min, leg_meters, leg_seconds, load_bags, load_parcels) select id, public.door(), 1, 'laundry_pickup', 1400, 39, 1, 1, 1, 0 from p;
set local session_replication_role = origin;

select public.t_as(1);
select is((public.laundry_tracking(public.o()) ->> 'eta_min')::numeric, 1439::numeric, 'a time from Mapbox shows');
select isnt(private.stop_eta_words(public.door()), null, 'and goes in the message');
select public.t_server();
update public.route_plans set matrix_source = 'fallback';
select public.t_as(1);
select is(public.laundry_tracking(public.o()) -> 'eta_min', 'null'::jsonb, 'a time from a straight line doesn''t');
select is(public.laundry_tracking(public.o()) -> 'stops_ahead', '0'::jsonb, 'how many are first still does');
select is(private.stop_eta_words(public.door()), null, 'and the message leaves it out');
select ok(position('''mapbox''' in pg_get_functiondef('public.shop_tracking(uuid)'::regprocedure)) > 0, 'the same for a store order');

\ir 0090_rollback_body.sqlinc
select is((public.laundry_tracking(public.o()) ->> 'eta_min')::numeric, 1439::numeric, 'rolled back: as it was');
\ir 0090_apply_body.sqlinc
\ir 0090_apply_body.sqlinc
select is(public.laundry_tracking(public.o()) -> 'eta_min', 'null'::jsonb, 'applied twice: the same');
select ok(has_function_privilege('authenticated', 'public.shop_tracking(uuid)', 'execute') and not has_function_privilege('anon', 'public.shop_tracking(uuid)', 'execute'), 'and only a signed-in customer can ask');
select * from finish();
rollback;
