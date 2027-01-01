-- pgTAP for migration 0143. Local database only. Every route and distance here is made up for the test.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.story() returns jsonb language sql as $$ select public.impact_story() $$;
update public.app_settings set value = value || '{"enabled": true}' where key = 'impact_card';
update public.depots set is_placeholder = false where id = 'washhq';
select public.t_server();
set local session_replication_role = replica;
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, counted_at) values ('b1430000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'delivered', 2, '2026-06-01 16:00Z', '2026-06-01 20:00Z'), ('b1430000-0000-4000-8000-000000000002', public.t_user(2), public.t_address(), 'delivered', 1, '2026-06-01 16:00Z', '2026-06-01 20:00Z');
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, kind) values ('d1430000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '92660', 2000, 399, 775, 155, 'same_day'), ('d1430000-0000-4000-8000-000000000002', public.t_user(1), gen_random_uuid(), '92660', 2000, 399, 775, 155, 'same_day');
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, completed_at) select d.day, s.seq, (case when s.kind = 'laundry' then d.laundry when s.kind = 'store' then 'retail_store_pickup' else 'retail_dropoff' end)::public.stop_kind, 'completed', public.t_user(4), s.order_id, case when s.order_id is null then d.shop end, 'a', d.day + time '17:00'
  from (values (date '2026-06-01', 'laundry_pickup', 'd1430000-0000-4000-8000-000000000001'::uuid), (date '2026-06-02', 'laundry_return', 'd1430000-0000-4000-8000-000000000002')) d(day, laundry, shop)
  cross join (values (1, 'laundry', 'b1430000-0000-4000-8000-000000000001'::uuid), (2, 'laundry', 'b1430000-0000-4000-8000-000000000002'), (3, 'store', null), (4, 'door', null)) s(seq, kind, order_id);
set local session_replication_role = origin;

-- ── The table keeps the two apart ──
select throws_ok($$ insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total, provider) values (public.t_user(4), '2026-06-01', 16093, 14484, 9656, 4, 4, 'straight_line_x1.3') $$, '23514', null, 'straight lines can''t be saved as measured');
select throws_ok($$ insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total, status, error) values (public.t_user(4), '2026-06-01', 16093, 14484, 9656, 4, 4, 'estimated', 'combined:error') $$, '23514', null, 'and a measured route can''t be saved as an estimate');
select throws_ok($$ insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total, status, provider) values (public.t_user(4), '2026-06-01', 16093, 14484, 9656, 4, 4, 'estimated', 'straight_line_x1.3') $$, '23514', null, 'an estimate says why it is one');

-- ── Only an estimate ──
insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total, status, provider, error) values (public.t_user(4), '2026-06-01', 16093, 14484, 9656, 4, 4, 'estimated', 'straight_line_x1.3', 'combined:error');
select public.t_as(1); set local role authenticated;
select is(coalesce(public.story() #>> '{mine,miles_saved}', 'none') || ' ' || (public.story() #>> '{mine,dual_days_pending_distance}'), 'none 2', 'it isn''t in their measured miles');
select is(public.story() -> 'estimate', '{"trips": 1, "miles": 3.75, "co2_kg": 1.50}'::jsonb, 'it has its own number: three of the four stops are theirs');
select is((public.story() #>> '{trips,1,state}') || ' ' || (public.story() #>> '{trips,1,miles}') || ' ' || (public.story() #>> '{trips,0,state}'), 'estimated 3.75 waiting', 'and the trip says which it is');
select public.t_as(5);
select is(public.story() -> 'estimate', 'null'::jsonb, 'someone who wasn''t on it has none');
reset role;
select is(public.impact_metrics(null, null, null, null) ->> 'miles_saved', null, 'and it isn''t in everyone''s');

-- ── One measured, one estimated ──
insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total) values (public.t_user(4), '2026-06-02', 16093, 14484, 8047, 4, 4);
select public.t_as(1); set local role authenticated;
select is((public.story() #>> '{mine,miles_saved}') || ' ' || (public.story() #>> '{estimate,miles}'), '3.00 3.75', 'the two are never added together');
select public.t_as(3);
select is((select (p ->> 'adds_up') || ' ' || (p #>> '{total,miles_saved}') || ' ' || (p #>> '{rows,1,state}') || ' ' || coalesce(p #>> '{rows,1,saved_miles}', 'none') from public.impact_proof('2026-06-01', '2026-06-30') p), 'true 4.00 estimated none', 'Ops sees the measured total, and the estimate beside it');
reset role;

-- ── No address, no numbers of any kind ──
update public.depots set is_placeholder = true where id = 'washhq';
select public.t_as(1); set local role authenticated;
select is(public.story() -> 'estimate', 'null'::jsonb, 'nothing is estimated from a stand-in address');
reset role;

-- ── Undo, and again ──
\ir 0143_rollback_body.sqlinc
select is((select string_agg(status, ' ') from public.route_day_distances), 'ok', 'the rollback drops estimates and keeps what was measured');
\ir 0143_apply_body.sqlinc
\ir 0143_apply_body.sqlinc
select has_function('public', 'impact_story', 'it goes back on, twice is fine');
select * from finish();
rollback;
