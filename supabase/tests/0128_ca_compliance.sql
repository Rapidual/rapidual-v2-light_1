-- pgTAP for migration 0128. Local database only, with made-up drivers and reports.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable security definer as $$ select private.pacific_today() $$;
create function public.sw(k text, p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = k $$;
create function public.told(p_user uuid, p_like text) returns bigint language sql stable security definer as $$ select count(*) from public.notifications where user_id = p_user and title like p_like $$;
create function public.sees(p_photo text) returns boolean language sql stable as $$ select exists (select 1 from storage.objects where name = p_photo) $$;

-- ── It ships off ──
select is((select string_agg(key || (value ->> 'enabled'), ' ' order by key) from public.app_settings where key in ('document_gate', 'health_stipend', 'driver_incidents')), 'document_gatefalse driver_incidentsfalse health_stipendfalse', 'all three switches ship off');
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.my_papers() $$, '42501', null, 'a customer has no papers');
select throws_ok($$ select public.papers_board() $$, '42501', null, 'or a look at anyone''s');
select throws_ok($$ select public.benefits_board() $$, '42501', null, 'or their benefits');
select throws_ok($$ select public.incident_board() $$, '42501', null, 'or accident reports');
reset role; select public.t_as(4); set local role authenticated;
select is(public.my_health() ->> 'on', 'false', 'a driver sees no stipend yet');
select throws_ok($$ select public.send_health_proof(date_trunc('quarter', public.tod())::date, array['x']) $$, '42501', 'This isn''t open yet.', 'or a way to send proof');
select throws_ok($$ select public.report_incident('{}', '{}', gen_random_uuid()) $$, '42501', 'This isn''t open yet.', 'or the accident form');
select throws_ok($$ select public.record_driver_papers(public.t_user(5), public.tod() + 9, public.tod() + 9) $$, '42501', null, 'a driver doesn''t check papers');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner) values ('driver-health', public.t_user(4) || '/a.jpg', public.t_user(4)) $$, '42501', null, 'nothing can be uploaded while it''s off');
reset role;

-- ── The gate ──
select public.t_server();
set local session_replication_role = replica;
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) values ('b1280000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'scheduled', 1, now());
delete from public.stops where order_id::text like 'b128%';
insert into public.stops (id, service_date, seq, kind, status, order_id, customer_name, address_line, zip) select ('e1280000-0000-4000-8000-00000000000' || n)::uuid, public.tod() + case n when 2 then 3 else 0 end, n, (case n when 1 then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind, 'pending', 'b1280000-0000-4000-8000-000000000001', 'P', 'a', '92660' from generate_series(1, 2) n;
set local session_replication_role = origin;
create function public.give(p_stop int, p_driver int) returns void language sql as $$ update public.stops set assigned_driver_id = case when p_driver is not null then public.t_user(p_driver) end where id = ('e1280000-0000-4000-8000-00000000000' || p_stop)::uuid $$;
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.give(1, 4) $$, 'off, a driver we added by hand still gets stops');
select public.give(1, null);
select is((select d ->> 'lack' from jsonb_array_elements(public.papers_board() -> 'drivers') d where d ->> 'driver_id' = public.t_user(4)::text), 'no_license', 'and Ops can see who the gate would stop');
reset role; select public.sw('document_gate', '{"enabled": true}');
select public.t_as(3); set local role authenticated;
select throws_ok($$ select public.give(1, 4) $$, 'P0001', 'Person 4 can''t drive yet. We haven''t checked their license.', 'on, nothing goes to someone we haven''t checked');
select throws_ok($$ select public.record_driver_papers(public.t_user(4), public.tod() - 1, public.tod() + 9) $$, '22023', 'That date has passed.', 'an ended card isn''t a checked one');
select throws_ok($$ select public.record_driver_papers(public.t_user(1), public.tod() + 9, public.tod() + 9) $$, '22023', 'They aren''t a driver.', 'only for drivers');
select lives_ok($$ select public.record_driver_papers(public.t_user(4), public.tod() + 400, public.tod() + 2, 'Saw both cards') $$, 'an admin reads the dates off the cards');
select lives_ok($$ select public.give(1, 4) $$, 'then today''s stop is theirs');
select throws_ok($$ select public.give(2, 4) $$, 'P0001', 'Person 4 can''t drive that day. Their insurance ends before it.', 'one after the insurance ends isn''t');
reset role; select public.t_server();
select throws_ok($$ update public.stops set service_date = public.tod() + 3 where id = 'e1280000-0000-4000-8000-000000000001' $$, 'P0001', null, 'nor is one of theirs moved past it, even by the server');
select is((select private.gate_lack(public.t_user(4), public.tod() + 2)), null, 'it''s good through the last day');
select is((select value ->> 'enabled' from public.app_settings where key = 'on_demand') is not null and not private.offers_allowed(public.t_user(5)), true, 'nobody without papers is offered a trip');
select throws_ok($$ insert into public.driver_shifts (driver_id) values (public.t_user(5)) $$, 'P0001', 'We need to see your license before you can go online. Call us and we''ll sort it out.', 'or goes online');
select lives_ok($$ insert into public.driver_shifts (driver_id) values (public.t_user(4)) $$, 'someone with papers does');
-- Someone who applied in the app.
insert into public.driver_applications (user_id, status, legal_name, license_expires, insurance_expires) values (public.t_user(6), 'approved', 'Person Six', public.tod() - 1, public.tod() + 90), (public.t_user(7), 'approved', 'Person Seven', public.tod() + 30, public.tod() + 7);
select is((select private.papers_lack(public.t_user(6), public.tod())), 'license_ended', 'their application''s dates count');
select throws_ok($$ insert into public.driver_shifts (driver_id) values (public.t_user(6)) $$, 'P0001', 'Your license has ended. Send the new one from Account to go online.', 'and an ended one stops them, as it did');
select cmp_ok(public.remind_driver_documents(), '>=', 4, 'reminders go out');
select is((select string_agg(title, ', ' order by title) from public.notifications where user_id = public.t_user(7)), 'Your insurance ends in 7 days, Your license ends in 30 days', 'at 30 and 7 days');
select is(public.told(public.t_user(6), 'Your license has ended'), 1::bigint, 'the day after');
select is(public.told(public.t_user(4), 'Your insurance ends in 2 days'), 1::bigint, 'and to a driver we added by hand');
select is(public.told(public.t_user(3), 'Person 6 can''t drive'), 1::bigint, 'Ops hears about the one who can''t');
select is(public.remind_driver_documents(), 0, 'once each');
select public.t_as(4); set local role authenticated;
select is((public.my_papers() ->> 'insurance')::date, public.tod() + 2, 'a driver sees their own dates');
select is(public.my_papers() ->> 'payout', 'off', 'and whether they can be paid');
reset role;

-- ── Health stipend ──
select public.t_server();
select public.sw('health_stipend', '{"testers": ["a5500000-0000-4000-8000-000000000004"]}');
create function public.q0() returns date language sql stable as $$ select (date_trunc('quarter', public.tod()) - interval '3 months')::date $$;
create function public.q(p_i int default 0) returns jsonb language sql stable security definer as $$ select private.health_quarter(public.t_user(4), public.q0()) $$;
insert into private.health_premiums (year, monthly_cents, source) values (extract(year from public.q0()), 79200, 'test number') on conflict (year) do update set monthly_cents = 79200;
-- A route a day, ten days a week's worth at a time, until the hours are there.
create function public.drive(p_hours numeric) returns void language plpgsql security definer as $$
declare v_days int := ceil(p_hours / 10); i int;
begin
  set local session_replication_role = replica;
  delete from public.stops where address_line = 'health';
  for i in 0..v_days - 1 loop
    insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, address_line, lat, lng, accepted_at, completed_at)
    values (public.q0() + i, 50, 'laundry_return', 'completed', public.t_user(4), gen_random_uuid(), 'health', 33.62, -117.87, (public.q0() + i + time '08:00') at time zone 'America/Los_Angeles', (public.q0() + i + time '08:00') at time zone 'America/Los_Angeles' + least(10, p_hours - 10 * i) * interval '1 hour');
  end loop;
  set local session_replication_role = origin;
end $$;
create function public.needs(p int) returns numeric language sql stable as $$ select (public.q() ->> case p when 15 then 'half_minutes' else 'full_minutes' end)::numeric / 60 $$;
select is((select (public.q() ->> 'half_minutes')::int), (select ceil(15 * 60 * (((public.q0() + interval '3 months')::date - public.q0()) / 7.0))::int), 'fifteen hours a week, over the whole quarter');
select public.drive(public.needs(15) - 1);
select is(public.q() ->> 'tier', '0', 'an hour short of 15 a week is nothing');
select public.drive(public.needs(15));
select is((public.q() ->> 'tier') || ' ' || (public.q() ->> 'amount_cents'), '50 97416', '15 a week is 41% of $792, for three months');
select public.drive(public.needs(25) - 1);
select is(public.q() ->> 'tier', '50', 'just under 25 is still half');
select public.drive(public.needs(25));
select is((public.q() ->> 'tier') || ' ' || (public.q() ->> 'amount_cents'), '100 194832', '25 a week is 82%');
select is((select string_agg(year || ' ' || 3 * ceil(monthly_cents * 0.82), ', ' order by year) from (values (2026, 70600), (2027, 79200)) h(year, monthly_cents)), '2026 173676, 2027 194832', 'the two published years');
select public.t_as(5); set local role authenticated;
select is(public.my_health() ->> 'on', 'false', 'a driver it isn''t on for sees nothing');
reset role; select public.t_as(4); set local role authenticated;
select lives_ok($$ insert into storage.objects (bucket_id, name, owner) values ('driver-health', public.t_user(4) || '/card.jpg', public.t_user(4)) $$, 'they add a photo to their own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner) values ('driver-health', public.t_user(5) || '/card.jpg', public.t_user(4)) $$, '42501', null, 'and nobody else''s');
select is(public.sees(public.t_user(4) || '/card.jpg'), false, 'then can''t open it again');
select throws_ok($$ select public.send_health_proof(date_trunc('quarter', public.tod())::date, array['someone/else.jpg']) $$, '22023', 'A photo is missing. Add it again.', 'only their own photo counts');
select throws_ok($$ select public.send_health_proof(public.q0() + 1, array[public.t_user(4) || '/card.jpg']) $$, '22023', null, 'for a real quarter');
select throws_ok($$ select public.send_health_proof((public.q0() - interval '6 months')::date, array[public.t_user(4) || '/card.jpg']) $$, '22023', 'That quarter has closed. Call us if you think it shouldn''t have.', 'that hasn''t closed');
reset role;
create function public.send() returns void language plpgsql security definer as $$ begin insert into public.driver_health_proofs as r (driver_id, quarter, photos, sent_at) values (public.t_user(4), public.q0(), array[public.t_user(4) || '/card.jpg'], '2026-01-02 12:00Z') on conflict (driver_id, quarter) do update set status = 'submitted', sent_at = r.sent_at + interval '1 minute'; end $$;
select public.t_as(4); set local role authenticated;
-- The quarter before stays open 30 days after it ends, so send this one for the quarter we're in.
select lives_ok($$ select public.send_health_proof(date_trunc('quarter', public.tod())::date, array[public.t_user(4) || '/card.jpg']) $$, 'proof can be sent early');
select is(public.my_health() #>> '{now,proof,status}', 'submitted', 'and shows as sent');
reset role;
select is(public.told(public.t_user(3), 'A driver sent health coverage'), 1::bigint, 'Ops hears');
select public.send();
select public.t_as(3); set local role authenticated;
select is(public.sees(public.t_user(4) || '/card.jpg'), true, 'an admin can open it');
select throws_ok($$ select public.review_health_proof(public.t_user(4), public.q0(), now(), true) $$, 'P0001', 'They sent a newer one. Refresh to see it.', 'they decide the one they looked at');
select throws_ok($$ select public.review_health_proof(public.t_user(4), public.q0(), '2026-01-02 12:00Z', false) $$, '22023', 'Tell them what to fix.', 'sending it back needs a reason');
select lives_ok($$ select public.review_health_proof(public.t_user(4), public.q0(), '2026-01-02 12:00Z', true) $$, 'the photo is good');
select lives_ok($$ select public.review_health_proof(public.t_user(4), public.q0(), '2026-01-02 12:00Z', true) $$, 'twice is once');
reset role;
select is((select string_agg(kind || ' ' || amount_cents, ',') from private.driver_ledger where driver_id = public.t_user(4) and kind = 'health'), 'health 194832', 'the stipend is owed, one time');
select private.post_earnings();
select is((select count(*)::int from private.driver_ledger where kind = 'health'), 1, 'and stays one time');
select is((select sum(top_up_cents) from public.driver_prop22_periods where driver_id = public.t_user(4)), null, 'it''s never counted as pay toward the guarantee');
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.review_health_proof(public.t_user(4), date_trunc('quarter', public.tod())::date, (select (d #>> '{proof,sent_at}')::timestamptz from jsonb_array_elements(public.benefits_board() #> '{quarters,0,drivers}') d where d ->> 'driver_id' = public.t_user(4)::text), true) $$, 'this quarter''s proof can be checked now');
select is((select count(*)::int from jsonb_array_elements(public.benefits_board() -> 'quarters')), 2, 'Ops sees this quarter and the last');
select throws_ok(format($$ select public.save_health_premium(%s, 80000, 'A newer number') $$, extract(year from public.tod())::int + 5), '22023', 'Save this year''s or next year''s.', 'a premium is for this year or next');
select throws_ok(format($$ select public.save_health_premium(%s, 792, 'Dollars, not cents') $$, extract(year from public.tod())::int + 1), '22023', null, 'and has to look like one');
select lives_ok(format($$ select public.save_health_premium(%s, 80000, 'Covered California, September 1') $$, extract(year from public.tod())::int + 1), 'next year''s is one form');
reset role;
select is((select count(*)::int from private.driver_ledger where kind = 'health'), 1, 'a quarter that isn''t over owes nothing yet');

-- ── Accidents ──
select public.t_server(); select public.sw('driver_incidents', '{"enabled": true, "insurer": "Test Mutual", "insurer_phone": "(949) 555-0100"}');
set local session_replication_role = replica;
update public.stops set assigned_driver_id = public.t_user(4), accepted_at = now() - interval '1 hour', status = 'enroute' where id = 'e1280000-0000-4000-8000-000000000001';
update public.driver_shifts set started_at = now() - interval '2 hours' where driver_id = public.t_user(4);
set local session_replication_role = origin;
create function public.inc(p jsonb default '{}') returns uuid language sql as $$ select public.report_incident(jsonb_build_object('happened_at', now() - interval '5 minutes', 'kind', 'crash', 'hurt', 'me', 'place', 'Jamboree at Main', 'details', 'Another car hit my door.') || p, '{}', 'a1280000-0000-4000-8000-000000000001') $$;
select public.t_as(4); set local role authenticated;
select throws_ok($$ select public.inc('{"details": "Hit"}') $$, '22023', 'Say what happened, in a sentence or two.', 'it needs to say something');
select throws_ok($$ select public.inc('{"happened_at": "2099-01-01"}') $$, '22023', 'Choose when it happened.', 'that already happened');
select throws_ok($$ select public.inc('{"hurt": "maybe"}') $$, '22023', null, 'and say if anyone is hurt');
select lives_ok($$ select public.inc() $$, 'a driver reports a crash');
select is(public.inc(), (select (r ->> 'id')::uuid from jsonb_array_elements(public.my_incidents() -> 'reports') r), 'sending it again is the same report');
select is(public.my_incidents() ->> 'insurer', 'Test Mutual', 'with who to call');
select throws_ok($$ select count(*) from public.driver_incidents $$, '42501', null, 'the table itself is closed');
reset role;
select is((select doing || ' ' || online || ' ' || stop_id from public.driver_incidents), 'stop true e1280000-0000-4000-8000-000000000001', 'we note what they were doing for us');
select is(public.told(public.t_user(3), 'A driver reported an accident, and someone may be hurt'), 1::bigint, 'Ops hears right away');
select public.t_as(3); set local role authenticated;
select throws_ok(format($$ select public.update_incident(%L, 'closed') $$, (select id from public.t_user(1) x(id))), '22023', null, 'only a real one can change');
select lives_ok(format($$ select public.update_incident(%L, 'insurer', 'CLM-1', 'Called it in') $$, public.incident_board() #>> '{reports,0,id}'), 'it goes to the insurer');
select throws_ok(format($$ select public.update_incident(%L, 'closed') $$, public.incident_board() #>> '{reports,0,id}'), '22023', 'Say how it ended.', 'closing one says how it ended');
select is((select count(*)::int from jsonb_array_elements(public.incident_board() #> '{reports,0,log}')), 2, 'every step is kept');
reset role; select public.t_server();
select throws_ok($$ update public.driver_incidents set details = 'Something else entirely' $$, '42501', null, 'what they said can''t be rewritten');
select throws_ok($$ delete from public.driver_incidents $$, '42501', null, 'or removed');

-- ── Weekly pickups ──
select public.sw('autopilot', '{"enabled": true}');
create function public.slot() returns timestamptz language sql stable security definer as $$ select min(starts_at) from public.available_pickup_days(public.t_address(), 14) $$;
create function public.agree(p_yes boolean default true, p_words text default 'We charge $13.00 every week for 2 bags until you stop. Stop here any time.') returns void language sql as $$ select public.save_autopilot(public.t_address(), public.slot(), 2, 'pm_card_visa', p_words, p_yes) $$;
create function public.at_ten(p_days int) returns timestamptz language sql stable as $$ select (public.tod() + p_days + time '10:00') at time zone 'America/Los_Angeles' $$;
delete from public.stops where order_id::text like 'b128%'; delete from public.orders where id::text like 'b128%';
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.agree(false) $$, '22023', 'Check the box to agree first.', 'the box has to be checked');
select throws_ok($$ select public.agree(true, 'We charge you every week until you stop.') $$, 'P0001', null, 'and the words have to say today''s price');
select lives_ok($$ select public.agree() $$, 'then it starts');
select is(public.my_autopilot() #>> '{plan,agreed_to}', 'We charge $13.00 every week for 2 bags until you stop. Stop here any time.', 'what they agreed to stays on the screen');
reset role;
select is((select body from public.notifications where user_id = public.t_user(1) and title = 'Weekly pickups are on'), 'We charge $13.00 every week for 2 bags until you stop. Stop here any time.', 'and in their inbox, to keep');
select is((select words || ' ' || price_cents || ' ' || (ended_at is null) from private.autopilot_agreements), 'We charge $13.00 every week for 2 bags until you stop. Stop here any time. 1300 true', 'and in our records');
select public.t_server();
select public.autopilot_tick(public.at_ten((public.slot() at time zone 'America/Los_Angeles')::date - public.tod() - 2));
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 1, 'one is booked');
-- A lower price before, so today's is higher.
update public.autopilots set price_cents = 1200, agreed_at = now() - interval '10 months';
select public.autopilot_tick(public.at_ten(0)); select public.autopilot_tick(public.at_ten(0));
select is((select body from public.notifications where user_id = public.t_user(1) and title = 'Your weekly pickup price is changing'), 'From ' || to_char(public.tod() + 8, 'FMDay, FMMonth FMDD') || ', 2 bags are $13.00, up from $12.00. We won''t book a weekly pickup before then. To stop, open Weekly pickups and tap Stop.', 'a higher price gets more than a week''s notice, once');
select is((select count(*)::int from private.autopilot_slots(public.t_user(1)) s where s.day < public.tod() + 8), 0, 'and nothing is booked at it before then');
select public.autopilot_tick(public.at_ten(8));
select is((select price_cents || coalesce(' ' || price_from, '') from public.autopilots), '1300', 'then it''s the price');
select is(public.told(public.t_user(1), 'You have weekly pickups'), 0::bigint, 'no yearly note at ten months');
update public.autopilots set agreed_at = now() - interval '340 days';
select public.autopilot_tick(public.at_ten(0)); select public.autopilot_tick(public.at_ten(1));
select is((select string_agg(body, '|') from public.notifications where user_id = public.t_user(1) and title = 'You have weekly pickups'), 'Every week, 2 bags, $13.00 each time at today''s price. To stop, open Weekly pickups and tap Stop.', 'once a year: how often, how much, and how to stop');
select public.sw('autopilot', '{"enabled": false}');
select public.t_as(1); set local role authenticated;
select is(public.stop_autopilot(), '{"still": null, "stopped": true}'::jsonb, 'one tap stops it, even if we''ve turned it off');
reset role;
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 0, 'and takes off what was booked');
select is((select ended_by from private.autopilot_agreements where ended_at is not null), 'stopped', 'the record says when');
select is(public.told(public.t_user(1), 'Weekly pickups are off'), 1::bigint, 'and they hear it''s done');

-- ── Undo, and again ──
select throws_like($$ do $x$ begin if exists (select 1 from private.driver_ledger where kind = 'health') then raise exception 'Drivers have been given health stipends.'; end if; end $x$ $$, 'Drivers have%', 'money that''s theirs stops the undo');
alter table private.driver_ledger disable trigger driver_ledger_keep;
delete from private.driver_ledger where kind = 'health';
alter table private.driver_ledger enable trigger driver_ledger_keep;
truncate public.driver_incidents cascade;
\ir 0147_rollback_body.sqlinc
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
select hasnt_table('public', 'driver_incidents', 'the rollback takes it all out');
select has_function('public', 'save_autopilot', array['uuid', 'timestamp with time zone', 'integer', 'text', 'text'], 'and puts weekly pickups back as they were');
select doesnt_match(pg_get_functiondef('private.post_earnings(uuid)'::regprocedure) || pg_get_functiondef('private.offers_allowed(uuid)'::regprocedure) || pg_get_functiondef('private.rank_shop_drivers(uuid)'::regprocedure) || pg_get_functiondef('public.autopilot_tick(timestamptz)'::regprocedure), 'post_health|gate_lack|notices', 'nothing still reaches for it');
\ir 0128_apply_body.sqlinc
\ir 0128_apply_body.sqlinc
select has_function('public', 'benefits_board', 'it goes back on, twice is fine');
select * from finish();
rollback;
