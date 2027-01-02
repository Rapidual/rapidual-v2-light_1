-- pgTAP for migration 0126. Local database only, with made-up people.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
-- 0128 changes what they agree to and how it stops, and has its own test. This one is 0126's.
-- 0152 makes every day bookable. This test rewinds to one pickup day a week.
\ir 0152_rollback_body.sqlinc
\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
\ir 0130_rollback_body.sqlinc
\ir 0129_rollback_body.sqlinc
\ir 0128_rollback_body.sqlinc
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key in ('shop', 'pickup_windows');
create function public.sw(p_key text, p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = p_key $$;
create function public.slot(n int default 1) returns timestamptz language sql security definer as $$ select starts_at from (select d.starts_at, row_number() over (order by d.service_date) as r from (select distinct on (service_date) service_date, starts_at from public.available_pickup_days(public.t_address(), 14) order by service_date, starts_at) d) q where r = n $$;
create function public.sday(n int default 1) returns date language sql security definer as $$ select (public.slot(n) at time zone 'America/Los_Angeles')::date $$;
-- 9:05 in the morning, or 4:05 in the afternoon, some days before a pickup.
create function public.before(n int, p_days int, p_at time default '9:05') returns timestamptz language sql security definer as $$ select (public.sday(n) - p_days + p_at) at time zone 'America/Los_Angeles' $$;
create function public.agree(p_n int default 1, p_bags int default 2, p_card text default 'pm_test_1') returns void language sql as $$ select public.save_autopilot(public.t_address(), public.slot(p_n), p_bags, p_card, 'We pick up every week and charge your card after we count the bags.') $$;

-- ── Off ──
select public.t_as(1);
set local role authenticated;
select is(public.my_autopilot(), '{"on": false}'::jsonb, 'it ships off');
select throws_ok($$ select public.agree() $$, '42501', 'This isn''t open yet.', 'and nobody can start it');
reset role;
select public.sw('autopilot', '{"enabled": true}');

-- ── Turning it on ──
set local role authenticated;
select is(public.my_autopilot() -> 'plan', 'null'::jsonb, 'nobody is on it until they ask');
select throws_ok($$ select public.save_autopilot(public.t_address(), now(), 2, 'pm_test_1', 'We pick up every week and charge your card.') $$, 'P0001', 'That time isn''t open anymore. Pick another.', 'only a time they could book');
select throws_ok($$ select public.agree(1, 40) $$, '22023', 'Choose 1 to 10 bags.', 'a sane number of bags');
select throws_ok($$ select public.agree(1, 2, 'card') $$, '22023', 'Add a card first.', 'with a card');
select throws_ok($$ select public.save_autopilot(public.t_address(), public.slot(), 2, 'pm_test_1', '') $$, '22023', null, 'and only after agreeing');
select throws_ok($$ insert into public.autopilots (user_id, weekday, starts, bags, card, agreed_to) values (auth.uid(), 1, '08:00', 2, 'pm_x_1', 'yes') $$, '42501', null, 'by no other road');
reset role;
create temporary table one_off as select d::date as day from generate_series(current_date + 3, current_date + 9, interval '1 day') d where extract(dow from d) <> extract(dow from public.sday()) limit 1;
grant select on one_off to authenticated;
create function public.once() returns date language sql stable as $$ select day from one_off $$;
insert into public.app_settings (key, value) select 'extra_pickup_days', jsonb_build_array(jsonb_build_object('date', public.once(), 'route', z.route_id)) from public.service_area_zips z where z.zip = '92660' on conflict (key) do update set value = excluded.value;
-- Every weekday is a weekly day now. Take this one off the week so the extra date is the only way to book it.
update public.app_settings set value = coalesce((select jsonb_agg(e) from jsonb_array_elements(value) e where (e ->> 'weekday')::int <> extract(dow from public.once())::int), '[]'::jsonb) where key = 'pickup_weekdays';
update public.routes set service_day = case when service_day = extract(dow from public.once())::int then (service_day + 1) % 7 else service_day end where id = (select route_id from public.service_area_zips where zip = '92660');
set local role authenticated;
select throws_ok($$ select public.save_autopilot(public.t_address(), (select starts_at from public.available_pickup_days(public.t_address(), 14) where service_date = public.once() limit 1), 2, 'pm_test_1', 'We pick up every week and charge your card.') $$, 'P0001', 'We only pick up that day once. Pick a day we come every week.', 'a one-off day isn''t a weekly one');
reset role;
delete from public.app_settings where key = 'extra_pickup_days';
set local role authenticated;
select lives_ok($$ select public.agree() $$, 'yes');
select is((select length(agreed_to) > 20 and agreed_at = now() from public.autopilots), true, 'we keep what they agreed to, and when');
select is(public.my_autopilot() #>> '{next,0,state}', 'planned', 'the next ones are on the screen');
select is((public.my_autopilot() #>> '{next,0,day}')::date, public.sday(), 'from the first open day');
select public.t_as(2);
select throws_ok($$ select public.save_autopilot(public.t_address(), now(), 2, 'pm_test_1', 'We pick up every week and charge your card.') $$, '22023', 'Pick one of your addresses.', 'not at someone else''s address');
select is((select count(*)::int from public.autopilots), 0, 'or read their plan');
reset role;
select is((select count(*)::int from public.notifications where title = 'Weekly pickups are on'), 1, 'it says what they agreed to');

-- ── Booking ──
select public.t_server();
select is(public.autopilot_tick(public.before(1, 3)), 0, 'not three days before');
select is(public.autopilot_tick((public.sday() - 2 + time '7:00') at time zone 'America/Los_Angeles'), 0, 'not at 7 in the morning');
select is(public.autopilot_tick(public.before(1, 2)), 1, 'two days before, it books');
select is(public.autopilot_tick(public.before(1, 2)), 0, 'once');
select is((select bag_count || ' ' || payment_status || ' ' || stripe_payment_method_id || ' ' || stage || ' ' || (scheduled_for = public.slot()) from public.orders where user_id = public.t_user(1)), '2 method_saved pm_test_1 scheduled true', 'a real pickup, with their card, not charged');
select is((select count(*)::int from public.stops s join public.orders o on o.id = s.order_id where o.user_id = public.t_user(1)), 2, 'on the route, both ways');
select is((select body from public.notifications where dedupe_key = 'autopilot-' || public.t_user(1) || '-' || public.sday()), 'Leave 2 bags out. Not this week? Skip it in one tap.', 'and they hear about it');
select public.autopilot_tick(public.before(1, 1, '15:00'));
select is((select count(*)::int from public.notifications where dedupe_key like 'autopilot-eve-%'), 0, 'not yet the next morning');
select public.autopilot_tick(public.before(1, 1, '16:05'));
select is((select body from public.notifications where dedupe_key like 'autopilot-eve-%'), 'Leave 2 bags out.', 'the afternoon before, with no offer they didn''t ask for');

-- ── Skipping, pausing, stopping ──
select public.t_as(1);
set local role authenticated;
select lives_ok($$ select public.skip_autopilot(public.sday(), true) $$, 'one tap');
select is((select count(*)::int from public.orders), 0, 'takes the pickup off');
select is(public.my_autopilot() #>> '{next,0,state}', 'skipped', 'and it shows');
reset role;
select public.t_server();
select is(public.autopilot_tick(public.before(1, 2)), 0, 'a skipped week isn''t booked again');
select public.t_as(1);
set local role authenticated;
select public.skip_autopilot(public.sday(), false);
reset role;
select public.t_server();
select is(public.autopilot_tick(public.before(1, 2)), 1, 'unless they take it back');
delete from public.orders;
select is(public.autopilot_tick(public.before(1, 2)), 0, 'one they canceled in Orders stays canceled');
select public.t_as(1);
set local role authenticated;
select is(public.my_autopilot() #>> '{next,0,state}', 'skipped', 'and shows as skipped');
select public.skip_autopilot(public.sday(), false);
select throws_ok($$ select public.skip_autopilot(current_date + 400, true) $$, 'P0001', 'That pickup isn''t on your plan.', 'only their own weeks');
select throws_ok($$ select public.pause_autopilot(52) $$, '22023', 'Pause for up to 12 weeks.', 'a pause has an end');
reset role;
select public.t_server();
select public.autopilot_tick(public.before(1, 2));
select public.t_as(1);
set local role authenticated;
select public.pause_autopilot(4);
select is((select count(*)::int from public.orders), 0, 'pausing takes off what''s booked');
select is((public.my_autopilot() #>> '{next,0,day}')::date >= (now() at time zone 'America/Los_Angeles')::date + 28, true, 'and starts again after');
select public.pause_autopilot(null);
select is((public.my_autopilot() #>> '{next,0,day}')::date, public.sday(), 'or sooner');
select public.stop_autopilot();
select is(public.my_autopilot() -> 'plan', 'null'::jsonb, 'stopping is one tap too');
reset role;
select public.t_server();
delete from public.autopilot_days;
select is(public.autopilot_tick(public.before(1, 2)), 0, 'and nothing is booked after');

-- ── When it can't ──
select public.t_as(1); set local role authenticated; select public.agree(); reset role;
select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) values ('b1260000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'scheduled', 1, public.slot());
select is(public.autopilot_tick(public.before(1, 2)), 1, 'a pickup they booked themselves');
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 1, 'is that week''s. Not two');
delete from public.orders; delete from public.autopilot_days;
set local session_replication_role = replica;
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, counted_at, paid, payment_status, amount_cents) values ('b1260000-0000-4000-8000-000000000002', public.t_user(1), public.t_address(), 'delivered', 1, now() - interval '9 days', now() - interval '8 days', false, 'failed', 700);
set local session_replication_role = origin;
select is(public.autopilot_tick(public.before(1, 2)), 0, 'nothing is booked over an unpaid one');
select is((select state || ': ' || problem from public.autopilot_days), 'failed: Your last laundry still needs to be paid for.', 'and it says why');
select public.autopilot_tick(public.before(1, 2));
select is((select count(*)::int from public.notifications where dedupe_key like 'autopilot-no-%'), 1, 'once');
delete from public.orders;
delete from public.addresses where id = public.t_address();
select public.t_as(1); set local role authenticated;
select is(public.my_autopilot() -> 'plan', 'null'::jsonb, 'removing the address ends it');
reset role;

-- ── Neighbors ──
select public.t_server();
select public.sw('referrals', '{"enabled": true, "friend_cents": 500, "credit_cents": 700}');
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a5500000-0000-4000-8000-0000000000aa', public.t_user(1), 'Home', '1 Demand St', 'Newport Beach', 'CA', '92660', 33.62, -117.87),
  ('a5500000-0000-4000-8000-0000000000b2', public.t_user(2), 'Home', '3 Demand St', 'Newport Beach', 'CA', '92660', 33.6202, -117.87),
  ('a5500000-0000-4000-8000-0000000000b4', public.t_user(4), 'Home', '1 demand st ', 'Newport Beach', 'CA', '92660', 33.62, -117.87),
  ('a5500000-0000-4000-8000-0000000000b5', public.t_user(5), 'Home', '5 Demand St', 'Newport Beach', 'CA', '92660', 33.6204, -117.87),
  ('a5500000-0000-4000-8000-0000000000b6', public.t_user(6), 'Home', '6 Demand St', 'Newport Beach', 'CA', '92660', 33.6205, -117.87),
  ('a5500000-0000-4000-8000-0000000000b7', public.t_user(7), 'Home', '7 Demand St', 'Newport Beach', 'CA', '92660', 33.6206, -117.87);
insert into public.referrals (user_id, code) values (public.t_user(1), 'ABC234');
insert into public.referrals (user_id, code, referred_by, thanks_cents) select public.t_user(n), 'FRND' || n || 'A', public.t_user(1), 700 from unnest(array[2, 4, 5, 6, 7]) n;
update public.profiles set phone = '949-555-0101' where id = public.t_user(1);
update public.profiles set phone = '+1 (949) 555-0101' where id = public.t_user(6);
select public.note_card_print(public.t_user(1), 'print_one'); select public.note_card_print(public.t_user(2), 'print_two'); select public.note_card_print(public.t_user(4), 'print_four'); select public.note_card_print(public.t_user(5), 'print_one'); select public.note_card_print(public.t_user(6), 'print_six');
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select ('b1260000-0000-4000-8000-0000000000' || n)::uuid, public.t_user(right(n::text, 1)::int), ('a5500000-0000-4000-8000-0000000000b' || right(n::text, 1))::uuid, 'scheduled', 2, public.slot() from unnest(array[12, 14, 15, 16, 17]) n;
-- Home and paid for, in one step.
create function public.finish(p_n int, p_paid boolean default true) returns void language plpgsql security definer as $$
begin
  set local session_replication_role = replica;
  update public.bags set custody = 'delivered' where order_id = ('b1260000-0000-4000-8000-00000000001' || p_n)::uuid;
  update public.orders set paid = p_paid, payment_status = case when p_paid then 'charged' else 'failed' end, amount_cents = 1300, counted_at = now() where id = ('b1260000-0000-4000-8000-00000000001' || p_n)::uuid;
  set local session_replication_role = origin;
  update public.orders set stage = 'delivered' where id = ('b1260000-0000-4000-8000-00000000001' || p_n)::uuid;
end $$;
create function public.earned() returns bigint language sql stable security definer as $$ select coalesce(sum(cents), 0)::bigint from public.customer_credits where user_id = public.t_user(1) and reason = 'thanks' $$;
create function public.became(p_n int) returns text language sql stable security definer as $$ select outcome || coalesce(' ' || reason, '') from private.referral_results where friend_id = public.t_user(p_n) $$;
select is(public.earned(), 0::bigint, 'nothing for signing up, or for booking');
select public.finish(2, false);
select is(public.earned(), 0::bigint, 'nothing while it isn''t paid for');
update public.orders set paid = true, payment_status = 'charged' where id = 'b1260000-0000-4000-8000-000000000012';
select is(public.earned(), 700::bigint, 'home and paid for: earned');
select is(public.became(2), 'paid', 'on the record');
select public.finish(4); select is(public.became(4), 'refused same_home', 'not for the same home');
select public.finish(6); select is(public.became(6), 'refused same_phone', 'or the same phone, however it''s typed');
select public.finish(5); select is(public.became(5), 'refused same_card', 'or the same card');
select public.finish(7); select is(public.became(7), 'waiting no_card_check', 'and when we never saw the card, it waits for a person');
select is(public.earned(), 700::bigint, 'one credit, for the one real neighbor');
select public.t_as(1);
set local role authenticated;
select is(public.neighbor_link(), null, 'no page is linked until we have one');
select throws_ok($$ select public.neighbor_board() $$, '42501', null, 'the board is for Ops');
select throws_ok($$ select public.decide_neighbor(public.t_user(7), true) $$, '42501', null, 'and so is deciding');
select throws_ok($$ select public.note_card_print(public.t_user(1), 'print_x') $$, '42501', null, 'nobody notes their own card');
reset role;
select public.sw('referrals', '{"link": "https://rapidual.com/r/"}');
select public.t_as(1);
select is(public.neighbor_link(), 'https://rapidual.com/r/ABC234', 'then it''s theirs');
select public.t_as(3);
set local role authenticated;
select is((select (b ->> 'joined') || ' ' || (b ->> 'ordered') || ' ' || (b ->> 'given_cents') || ' ' || (b ->> 'close') || ' ' || (b #>> '{zips,0,zip}') || ' ' || jsonb_array_length(b -> 'waiting') || ' ' || jsonb_array_length(b -> 'refused') from public.neighbor_board() b), '5 5 700 5 92660 1 3', 'what it cost, how close they are, and who''s waiting');
select public.decide_neighbor(public.t_user(7), true);
select throws_ok($$ select public.decide_neighbor(public.t_user(7), true) $$, 'P0001', 'Someone already decided this one.', 'decided once');
reset role;
select is(public.earned(), 1400::bigint, 'a person said yes, so it''s earned');
select public.t_as(1); set local role authenticated; select public.agree(1, 1, 'pm_test_2'); reset role;
select public.t_server();
delete from public.autopilot_days; delete from public.notifications; delete from public.push_dispatches;
select is(public.autopilot_tick(public.before(1, 2)), 1, 'their next weekly pickup');
select is((select c.cents from public.orders o join public.customer_credits c on c.code = o.promo_code where o.user_id = public.t_user(1) and o.stage = 'scheduled'), 700, 'uses a credit by itself');
select matches((select string_agg(body, '|') from public.notifications where user_id = public.t_user(1)), 'Leave 1 bag out\. Your \$7\.00 credit is on it\.', 'and says so');
select public.t_as(3);
select is((select decided_by from private.referral_results where friend_id = public.t_user(7)), public.t_user(3), 'and we know who');

-- ── Undo, and again ──
\ir 0127_rollback_body.sqlinc
\ir 0126_rollback_body.sqlinc
select hasnt_table('public', 'autopilots', 'the rollback takes it all out');
select doesnt_match(pg_get_functiondef('private.earn_referral()'::regprocedure), 'card_prints', 'and a friend''s credit works as it did');
select is(public.earned(), 1400::bigint, 'credits given stay given');
\ir 0126_apply_body.sqlinc
\ir 0126_apply_body.sqlinc
select has_function('public', 'my_autopilot', 'it goes back on, twice is fine');
select * from finish();
rollback;
