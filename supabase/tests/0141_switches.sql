-- pgTAP for migration 0141: the switches in Admin, and that everything ships off and stays off when its row is gone. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.state_of(k text) returns text language sql as $$ select r ->> 'state' from jsonb_array_elements(public.switch_board()) r where r ->> 'key' = k $$;
create function public.flip(k text, v text) returns text language sql as $$ select public.set_switch(k, v) ->> 'state' $$;
/* Every gate a server call goes through, for one person. */
create function public.gates(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(k, ' ' order by k), 'none') from (
    select k from unnest(array['books', 'money_watch', 'bag_checks', 'order_help', 'building_portal', 'buyer_queue', 'ops_room', 'order_updates', 'impact_card', 'plant_station']) k where private.switch_on(k, p_user)
    union all select 'same_day' where private.same_day_on(p_user) union all select 'public_tracking_links' where public.public_tracking_links_enabled() union all select 'link_tips' where public.public_tracking_links_enabled() and private.link_tips_on()
    union all select 'founder_ops' where public.founder_ops_enabled() union all select 'retailer_ops' where public.retailer_ops()) g $$;
update public.profiles set is_admin = true where id = public.t_user(3);

-- ── Off, however it's off ──
select is(public.gates(public.t_user(1)), 'none', 'everything ships off');
savepoint gone;
delete from public.app_settings where key in (select key from private.switch_list());
select is(public.gates(public.t_user(1)), 'none', 'a row that isn''t there is off');
select public.t_as(3);
select is((select string_agg(distinct r ->> 'state', ' ') from jsonb_array_elements(public.switch_board()) r), 'off', 'and the list still opens');
select public.t_server();
rollback to gone;
update public.app_settings set value = '{"enabled": "true"}' where key in ('books', 'order_help', 'bag_checks', 'ops_room');
select is(private.switch_on('order_help', public.t_user(1)), false, 'typed wrong by hand is off too, and nothing breaks');
rollback to gone;

-- ── Who ──
select ok(not has_function_privilege('anon', 'public.set_switch(text, text)', 'execute') and not has_function_privilege('anon', 'public.switch_board()', 'execute'), 'no visitor');
select ok(not has_table_privilege('authenticated', 'private.switch_log', 'select'), 'and nobody reads the log');
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.switch_board() $$, '42501', null, 'a customer can''t see them');
select throws_ok($$ select public.set_switch('books', 'on') $$, '42501', null, 'or change one');
reset role; select public.t_as(2); set local role authenticated;
select throws_ok($$ select public.set_switch('bag_checks', 'off') $$, '42501', null, 'neither can a driver');
reset role; select public.t_as(3); set local role authenticated;

-- ── The list ──
select is((select count(*)::int from jsonb_array_elements(public.switch_board())), 17, 'every one is here');
select is((select string_agg(distinct r ->> 'state', ' ') from jsonb_array_elements(public.switch_board()) r), 'off', 'and off');
select is((select string_agg(r ->> 'key', ' ' order by r ->> 'key') from jsonb_array_elements(public.switch_board()) r where r -> 'missing' <> '[]'), 'building_portal buyer_queue impact_card link_tips money_watch order_help same_day', 'these need something first');

-- ── Not before it's ready ──
select throws_like($$ select public.set_switch('order_help', 'on') $$, 'Not yet. Turn on the war room.%', 'it says what''s missing');
select throws_like($$ select public.set_switch('money_watch', 'you') $$, 'Not yet. Turn on the war room.%stripe_watch_url%', 'all of it, and for one person too');
select throws_like($$ select public.set_switch('impact_card', 'on') $$, '%real address%', 'no impact card without WashHQ''s address');
select throws_like($$ select public.set_switch('link_tips', 'on') $$, '%tracking links%', 'no tips without links');
select throws_ok($$ select public.set_switch('laundry_payment', 'off') $$, '22023', 'That isn''t a switch.', 'only what''s on the list');
select throws_ok($$ select public.set_switch('founder_ops', 'you') $$, '22023', null, 'and no trying one that''s for everyone');
select throws_ok($$ select public.set_switch('books', 'yes') $$, '22023', null, 'or a word it doesn''t know');

-- ── Trying it, then everyone, then off ──
select is(public.flip('ops_room', 'you'), 'you', 'just me');
select is(public.flip('order_help', 'you'), 'you', 'and now the next one can go');
reset role;
select is(public.gates(public.t_user(3)) || ' | ' || public.gates(public.t_user(1)), 'ops_room order_help | none', 'only for me');
select is((select value ->> 'amber_minutes' from public.app_settings where key = 'ops_room'), '45', 'its other settings stay');
select public.t_as(3); set local role authenticated;
select is(public.flip('ops_room', 'you') || ' ' || public.flip('order_help', 'on'), 'you on', 'twice is once');
reset role;
select is((select jsonb_array_length(value -> 'testers') from public.app_settings where key = 'ops_room'), 1, 'one of me');
select is(public.gates(public.t_user(1)), 'order_help', 'everyone has it');
select is((select string_agg(key, ' ' order by id) from private.switch_log), 'ops_room order_help order_help', 'each change is kept, and a repeat isn''t one');
select is((select count(distinct by_id)::int from private.switch_log where by_id = public.t_user(3)), 1, 'with who');
select public.t_as(3); set local role authenticated;
select is(public.flip('order_help', 'off') || ' ' || public.flip('ops_room', 'off'), 'off off', 'off');
reset role;
select is(public.gates(public.t_user(3)), 'none', 'for me too');

-- ── Money is its own switch ──
select public.t_as(3); set local role authenticated;
select is(public.flip('public_tracking_links', 'on') || ' ' || public.state_of('link_tips'), 'on off', 'links go on without tips');
select is(public.flip('link_tips', 'on'), 'on', 'then tips');
select is(public.flip('public_tracking_links', 'on') || ' ' || public.state_of('link_tips'), 'on on', 'and turning on what''s on doesn''t undo them');
select is(public.flip('public_tracking_links', 'off') || ' ' || public.state_of('link_tips'), 'off off', 'links off takes tips with it');
select is(public.flip('public_tracking_links', 'on') || ' ' || public.state_of('link_tips'), 'on off', 'and tips don''t come back by themselves');
select is(public.flip('txn_notify', 'on'), 'on', 'one with no row yet');
reset role;
select is((select value from public.app_settings where key = 'txn_notify'), '{"push": true, "email": true, "enabled": true}'::jsonb, 'gets one');
select is((select value -> 'ttl_days_after_delivery' from public.app_settings where key = 'public_tracking_links'), '7', 'and nothing else moved');

-- ── Once what it needs is there ──
insert into private.buildings (id, name, line1, city, zip, door_key) values ('b1410000-0000-4000-8000-000000000001', 'Test Tower', '1 Test St', 'Newport Beach', '92660', '1 test st|92660');
insert into private.building_members (building_id, user_id) values ('b1410000-0000-4000-8000-000000000001', public.t_user(1));
select vault.create_secret('https://example.test/w', 'stripe_watch_url'); select vault.create_secret('test-only', 'stripe_watch_secret');
update public.depots set lat = 33.7, lng = -117.8, address_line = 'fixture only', is_placeholder = false where id = 'washhq';
select public.t_as(3); set local role authenticated;
select is(public.flip('saved_details', 'you'), 'you', 'saved details, for me');
select throws_like($$ select public.set_switch('building_portal', 'you') $$, '%for everyone%', 'a front desk needs it on for everyone');
select is(public.flip('saved_details', 'on') || ' ' || public.flip('building_portal', 'on') || ' ' || public.flip('ops_room', 'on') || ' ' || public.flip('money_watch', 'on') || ' ' || public.flip('impact_card', 'on'), 'on on on on on', 'ready is ready');
select is(public.state_of('buyer_queue') || ' ' || (select r -> 'changed' ->> 'by' is not null from jsonb_array_elements(public.switch_board()) r where r ->> 'key' = 'money_watch'), 'off true', 'and it shows who did it');
reset role;

-- ── The website, and the app: WashHQ's address is all it takes ──
set local role anon;
select is(public.measuring_miles(), true, 'the website hears the address is real');
select throws_ok($$ select * from public.depots $$, '42501', null, 'but not where it is');
reset role;
update public.depots set is_placeholder = true where id = 'washhq';
select is(public.measuring_miles(), false, 'and a stand-in isn''t');

-- ── Undo, and again ──
\ir 0141_rollback_body.sqlinc
select hasnt_function('public', 'set_switch', 'undone');
select is(private.switch_on('ops_room', public.t_user(1)), true, 'and what was on stays on');
\ir 0141_apply_body.sqlinc
select has_function('public', 'set_switch', 'and back');
select * from finish();
rollback;
