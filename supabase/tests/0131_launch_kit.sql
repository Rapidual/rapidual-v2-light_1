-- pgTAP for migration 0131. Local database only, with made-up people and orders.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
delete from public.app_settings where key = 'closed_dates';
create function public.sw(p_key text, p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = p_key $$;
create function public.oid(p text) returns uuid language sql immutable as $$ select ('b1310000-0000-4000-8000-0000000000' || p)::uuid $$;
create function public.book(p text, p_code text, p_bags integer default 2) returns text language sql as $$ insert into public.orders (id, user_id, address_id, stage, bag_count, estimated_bag_count, scheduled_for, promo_code) select public.oid(p), auth.uid(), (select id from public.addresses where user_id = auth.uid() limit 1), 'scheduled', p_bags, p_bags, min(starts_at), p_code from public.available_pickup_days((select id from public.addresses where user_id = auth.uid() limit 1), 14) returning promo_code $$;
create function public.report(p_code text) returns jsonb language sql as $$ select c from jsonb_array_elements(public.partner_report() -> 'codes') c where c ->> 'code' = p_code $$;
insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng) select public.t_user(n), 'Home', n || ' Test St', city, state, zip, lat, lng from public.addresses, unnest(array[3, 4, 5]) n where id = public.t_address();

-- ── Off, nothing changes ──
select is((select string_agg(key || value::text, ' ' order by key) from public.app_settings where key in ('partner_codes', 'apple_pay')), 'apple_pay{"enabled": false, "testers": []} partner_codes{"enabled": false, "testers": []}', 'both ship off');
select public.t_as(1); set local role authenticated;
select is(public.apple_pay(), false, 'nobody sees Apple Pay');
select throws_ok($$ select public.partner_report() $$, '42501', null, 'the report is for Admin');
select throws_ok($$ select public.make_partner_code('COAST', 'Coast', 'building', 15, null, true, null, null) $$, '42501', null, 'so is making a code');
select throws_ok($$ select public.change_partner_code('COAST', false, null, null, 0) $$, '42501', null, 'and changing one');
select throws_ok($$ select * from private.partner_codes $$, '42501', null, 'nobody can list them');
select throws_ok($$ select public.quote_laundry_charge(2, 'P15-COAST') $$, '42501', null, 'and pricing is still the server''s');
reset role;

-- ── Making one ──
select public.t_as(3); set local role authenticated;
select is(public.make_partner_code(' coast ', 'Coast Tower', 'building', 15, null, true, 2, null), 'COAST', 'a percent code');
select is(public.make_partner_code('DESK10', 'The front desk', 'concierge', null, 1000, false, null, current_date + 30), 'DESK10', 'an amount code');
select throws_ok($$ select public.make_partner_code('coast', 'Another', 'building', 10, null, true, null, null) $$, '22023', 'That code is taken. Pick another.', 'one of each');
select throws_ok($$ select public.make_partner_code('WELCOME15', 'Another', 'building', 10, null, true, null, null) $$, '22023', 'That code is taken. Pick another.', 'not one of ours');
select throws_ok($$ select public.make_partner_code('CR500', 'Another', 'building', 10, null, true, null, null) $$, '22023', 'That code is taken. Pick another.', 'nor one that looks like a credit');
select throws_ok($$ select public.make_partner_code('A-B', 'Another', 'building', 10, null, true, null, null) $$, '22023', 'Use 3 to 16 letters and numbers.', 'letters and numbers only');
select throws_ok($$ select public.make_partner_code('BOTH', 'Another', 'building', 10, 500, true, null, null) $$, '22023', 'Pick a percent or an amount.', 'one or the other');
select throws_ok($$ select public.make_partner_code('NONE', 'Another', 'building', null, null, true, null, null) $$, '22023', 'Pick a percent or an amount.', 'and not neither');
select throws_ok($$ select public.make_partner_code('FREE', 'Another', 'building', 100, null, true, null, null) $$, '22023', 'Use 5 to 50 percent.', 'nothing is free');
select throws_ok($$ select public.make_partner_code('BIG', 'Another', 'building', null, 9900, true, null, null) $$, '22023', 'Use $1 to $25.', 'or nearly');
select throws_ok($$ select public.make_partner_code('LATE', 'Another', 'building', 10, null, true, null, current_date - 2) $$, '22023', 'That day is over. Pick a later one.', 'or already over');
reset role;
select public.t_as(1); set local role authenticated;
select is(public.check_partner_code('COAST'), '{}'::jsonb, 'while it''s off, it''s a code we don''t know');
select throws_ok($$ select public.book('01', 'P15-COAST') $$, 'P0001', 'That code isn''t valid.', 'and nobody can write the priced one');
reset role;
select public.sw('partner_codes', '{"enabled": true}');

-- ── What it takes off is the same everywhere ──
select public.t_server();
select is((select string_agg(n || ':' || (public.quote_laundry_charge(n, 'P15-COAST') ->> 'discount_cents'), ' ' order by n) from generate_series(1, 6) n), '1:105 2:195 3:270 4:330 5:375 6:450', '15% off 1 to 6 bags');
select is((select string_agg(n || ':' || (public.quote_laundry_charge(n, 'D1000-DESK10') ->> 'discount_cents'), ' ' order by n) from generate_series(1, 3) n), '1:650 2:1000 3:1000', '$10 off, and one bag still leaves the least a card can take');
select is((select count(*)::int from unnest(array['P99-COAST', 'P00-COAST', 'P1-COAST', 'D9999-COAST', 'D0000-COAST', 'COAST', 'P15-', 'P15-C!']) c where (public.quote_laundry_charge(2, c) ->> 'discount_cents')::int <> 0), 0, 'terms outside the limits take off nothing');
select is(public.quote_laundry_charge(2, 'WELCOME15') ->> 'discount_cents', '195', 'the codes we had still work');

-- ── Using one ──
select public.t_as(1); set local role authenticated;
select is(public.check_partner_code('coast'), '{"code": "COAST", "priced": "P15-COAST"}'::jsonb, 'it''s good, and says nothing about whose it is');
select is(public.check_partner_code('NOPE'), '{}'::jsonb, 'one we don''t know');
select throws_ok($$ select public.book('01', 'P50-COAST') $$, 'P0001', 'That code isn''t valid.', 'nobody can make it bigger');
select throws_ok($$ select public.book('01', 'D2500-DESK10') $$, 'P0001', 'That code isn''t valid.', 'either kind');
select is(public.book('01', 'coast'), 'P15-COAST', 'the pickup keeps the terms');
select is(public.check_partner_code('COAST') ->> 'say', 'You already used that code.', 'once each');
select throws_ok($$ select public.book('02', 'COAST') $$, 'P0001', 'You already used that code.', 'the booking says so too');
select is(public.book('02', 'desk10'), 'D1000-DESK10', 'one that isn''t only for first pickups still works');
select is(public.book('03', 'WHATEVER'), 'WHATEVER', 'a code we don''t know is kept and takes off nothing, as before');
reset role;
select is((select string_agg(code || ' ' || first_order, ', ' order by order_id) from private.partner_uses), 'COAST true, DESK10 false', 'each use is written down');

-- The last one goes to one person.
select public.t_as(4); set local role authenticated;
select is(public.book('04', 'COAST'), 'P15-COAST', 'the second of two');
reset role;
select public.t_as(5); set local role authenticated;
select throws_ok($$ select public.book('05', 'COAST') $$, 'P0001', 'That code has been used up.', 'and there isn''t a third');
reset role;
select public.t_server();
delete from public.orders where id = public.oid('04');
select public.t_as(5); set local role authenticated;
select is(public.check_partner_code('COAST') ->> 'say', null, 'a canceled pickup gives it back');
select is(public.book('05', null), null, 'a first pickup without one');
select is(public.check_partner_code('COAST') ->> 'say', 'That code is for a first pickup.', 'so the next isn''t the first');
reset role;
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.change_partner_code('DESK10', true, null, current_date - 2, 0) $$, 'Admin ends one');
reset role;
select public.t_as(4); set local role authenticated;
select throws_ok($$ select public.book('06', 'DESK10') $$, 'P0001', 'That code has ended.', 'after its last day');
reset role;
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.change_partner_code('DESK10', false, null, null, 0) $$, 'Admin stops one');
select throws_ok($$ select public.change_partner_code('GONE', false, null, null, 0) $$, '22023', 'That code is gone.', 'only one that''s there');
select throws_ok($$ select public.change_partner_code('COAST', true, 0, null, 0) $$, '22023', 'Check the limit.', 'with a limit that makes sense');
reset role;
select public.t_as(4); set local role authenticated;
select throws_ok($$ select public.book('06', 'DESK10') $$, 'P0001', 'That code isn''t valid.', 'a stopped one is just not valid');
reset role;
select is((select promo_code from public.orders where id = public.oid('02')), 'D1000-DESK10', 'someone who already booked with it keeps their price');

-- ── What each one cost ──
select public.t_server();
set local session_replication_role = replica;
update public.orders set stage = 'delivered', counted_at = now(), bag_count = 2, amount_cents = 1105, paid = true, payment_status = 'charged' where id = public.oid('01');
insert into public.payments (order_id, status, amount_cents) values (public.oid('01'), 'succeeded', 1105);
update public.orders set stage = 'delivered', counted_at = now(), bag_count = 1, amount_cents = 700, paid = true, payment_status = 'charged', created_at = now() + interval '1 day' where id = public.oid('02');
insert into public.payments (order_id, status, amount_cents) values (public.oid('02'), 'succeeded', 700);
set local session_replication_role = origin;
select public.t_as(3); set local role authenticated;
select public.change_partner_code('COAST', true, 2, null, 2000);
select is((select jsonb_object_agg(key, value) from jsonb_each(public.report('COAST')) where key in ('uses', 'paid', 'new_customers', 'off_cents', 'charged_cents', 'unmatched', 'came_back', 'cost_each_cents', 'state')),
  '{"uses": 1, "paid": 1, "new_customers": 1, "off_cents": 195, "charged_cents": 1105, "unmatched": 0, "came_back": 1, "cost_each_cents": 2195, "state": "on"}'::jsonb, 'one new customer, $1.95 off and $20 to the building, who came back');
select is((select jsonb_object_agg(key, value) from jsonb_each(public.report('DESK10')) where key in ('uses', 'paid', 'new_customers', 'off_cents', 'unmatched', 'cost_each_cents', 'state')),
  '{"uses": 1, "paid": 1, "new_customers": 0, "off_cents": 650, "unmatched": 1, "cost_each_cents": null, "state": "stopped"}'::jsonb, 'a card charged the full price with a code on it shows as one that doesn''t match');
reset role;

-- ── Deleting an account ──
select public.t_server();
select is((select string_agg(public.account_deletion_block_reason(public.t_user(n)), '') from unnest(array[1]) n) is not null, true, 'an open pickup is in the way');
delete from public.orders where id = public.oid('03');
set local session_replication_role = replica;
update public.profiles set full_name = 'Zebulon Quillfeather', phone = '7145557731' where id = t_user(1);
update public.addresses set line1 = '77 Quillfeather Ln', line2='Unit Zq' where user_id = t_user(1);
insert into orders (id,user_id,address_id,stage,bag_count,scheduled_for,preferences,paid,payment_status,amount_cents,driver) values ('b1319000-0000-4000-8000-000000000001',t_user(1),t_address(),'delivered',2,now(),'{"notes":"Quillfeather gate 4471"}',true,'charged',1300,'{"name":"x"}');
insert into shop_orders (id,user_id,client_request_id,line1,line2,city,zip,lat,lng,instructions,gate_code,items_cents,delivery_cents,tax_bps,tax_cents,kind,state,delivery,rating_note) values ('d1310000-0000-4000-8000-000000000001',t_user(1),gen_random_uuid(),'77 Quillfeather Ln','Unit','Newport','92660',33.61234,-117.81234,'Quillfeather door','4471',100,100,775,1,'same_day','confirmed','delivered','Quillfeather was unhappy');
insert into stops (id,service_date,seq,kind,status,order_id,shop_order_id,customer_name,address_line,notes,proof_photo_path,lat,lng) values
 ('e1310000-0000-4000-8000-000000000001',current_date,1,'laundry_pickup','completed','b1319000-0000-4000-8000-000000000001',null,'Zebulon Quillfeather','77 Quillfeather Ln','n Quillfeather','a/Quillfeather.jpg',33.61234,-117.81234),
 ('e1310000-0000-4000-8000-000000000002',current_date,2,'retail_dropoff','completed',null,'d1310000-0000-4000-8000-000000000001','Zebulon Quillfeather','77 Quillfeather Ln','n Quillfeather','a/Quillfeather.jpg',33.61234,-117.81234);
insert into jobs (id,mode,state,user_id,address_id,zip,lat,lng,bags,handoff,instructions,preferences,return_mode,trip_fee_cents,night_fee_cents,order_id,driver_id,bag_cents,client_request_id) values ('f1310000-0000-4000-8000-000000000001','on_demand','delivered',t_user(1),t_address(),'92660',33.61234,-117.81234,2,'leave_at_door','Quillfeather buzz','{"notes":"Quillfeather"}','scheduled',0,0,'b1319000-0000-4000-8000-000000000001',t_user(4),1300,gen_random_uuid());
insert into ops_alerts (fingerprint,kind,issue,details,order_id,customer_name) values ('fp1','low_rating','other','Quillfeather said bad','b1319000-0000-4000-8000-000000000001','Zebulon Quillfeather'),('fp2','low_rating','other','Quillfeather said bad',null,'Zebulon Quillfeather');
update ops_alerts set shop_order_id='d1310000-0000-4000-8000-000000000001' where fingerprint='fp2';
insert into claims (user_id,order_id,issue,details) values (t_user(1),'b1319000-0000-4000-8000-000000000001','other','Quillfeather claim');
insert into notifications (user_id,title,body) values (t_user(1),'Hi','Zebulon Quillfeather');
insert into notifications (user_id,title,body,dedupe_key) values (t_user(3),'A driver needs a look','Zebulon Quillfeather''s insurance','adm1');
insert into push_dispatches (dedupe_key,user_id,title,body) values ('adm1',t_user(3),'x','Zebulon Quillfeather''s insurance'),('own1',t_user(1),'x','at 77 Quillfeather Ln');
insert into notification_outbox (idempotency_key,order_id,user_id,milestone,channel,facts) values ('aaaaaaaaaa',gen_random_uuid(),t_user(1),'delivered_with_pod','sms','{"x":"Quillfeather"}');
insert into ratings (order_id,user_id,timeliness,quality,comments) values ('b1319000-0000-4000-8000-000000000001',t_user(1),2,2,'Quillfeather');
insert into feedback (id,user_id,install_id,kind,message,screen,context) values (gen_random_uuid(),t_user(1),'i','problem','Quillfeather fb','x','{}');
insert into public.autopilots (user_id, address_id, weekday, starts, bags, card, agreed_to) values (public.t_user(1), public.t_address(), 2, '10:00', 2, 'pm_test_1', 'Every Tuesday');
insert into private.autopilot_agreements (user_id, words, bags, price_cents) values (public.t_user(1), 'Every Tuesday', 2, 1300);
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), public.t_user(1), now(), now()), (gen_random_uuid(), public.t_user(1), now(), now());
set local session_replication_role = origin;
select public.t_server();
create function public.scan(m text) returns table(at text, n bigint) language plpgsql as $$
declare r record; c bigint; begin
 for r in select n.nspname s, c.relname t, a.attname a from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace join pg_type y on y.oid=a.atttypid where c.relkind='r' and n.nspname in ('public','private') and a.attnum>0 and not a.attisdropped and (y.typcategory='S' or y.typname in ('jsonb','_text','float8','numeric')) loop
  execute format('select count(*) from %I.%I where %I::text ~ %L', r.s,r.t,r.a,m) into c; if c>0 then at:=r.s||'.'||r.t||'.'||r.a; n:=c; return next; end if; end loop; end $$;
select cmp_ok((select count(*)::int from public.scan('Quillfeather|7145557731|33\.61234|4471')), '>=', 20, 'their name, number, door, and notes are all over');
select public.t_as(1); set local role authenticated;
select is(public.account_closing(), '{"on_demand": null, "open_job": false, "hold": false, "driving": false, "weekly": true, "credit_cents": 0, "driver": false}'::jsonb, 'the screen says weekly pickups end too');
reset role;
-- A hold, a pickup in progress, and somebody's bags each wait.
select public.t_server();
create temp table was as select public.account_deletion_block_reason(public.t_user(1)) as r;
select is((select r from was), null, 'nothing is in the way');
set local session_replication_role = replica;
insert into public.job_charges (job_id, kind, status, amount_cents) values ('f1310000-0000-4000-8000-000000000001', 'hold', 'held', 1300);
set local session_replication_role = origin;
select is(public.begin_account_deletion(public.t_user(1)) ->> 'blocked', 'true', 'money still held is');
set local session_replication_role = replica;
update public.job_charges set status = 'released'; update public.jobs set state = 'en_route' where id = 'f1310000-0000-4000-8000-000000000001';
set local session_replication_role = origin;
select is(public.begin_account_deletion(public.t_user(1)) ->> 'blocked', 'true', 'so is a driver on the way');
select is(public.account_deletion_block_reason(public.t_user(4)) is not null, true, 'and that driver can''t leave either');
set local session_replication_role = replica;
update public.jobs set state = 'delivered' where id = 'f1310000-0000-4000-8000-000000000001';
update public.stops set assigned_driver_id = public.t_user(1), status = 'enroute' where id = 'e1310000-0000-4000-8000-000000000002';
set local session_replication_role = origin;
select is(public.begin_account_deletion(public.t_user(1)) ->> 'blocked', 'true', 'nor one on the way to a stop');
set local session_replication_role = replica;
update public.stops set assigned_driver_id = null, status = 'completed' where id = 'e1310000-0000-4000-8000-000000000002';
set local session_replication_role = origin;
select is(public.begin_account_deletion(public.t_user(1)) ->> 'ok', 'true', 'then it starts');
select is(public.anonymize_deleted_account(public.t_user(1)) ->> 'ok', 'true', 'and clears');
select is((select ended_by from private.autopilot_agreements where user_id = public.t_user(1)), 'deleted', 'weekly pickups ended, and what they agreed to is kept');
select is((select active from public.autopilots where user_id = public.t_user(1)), false, 'so nothing can be booked in between');
set local storage.allow_delete_query = 'true';
delete from auth.users where id = public.t_user(1);
select is((select count(*)::int from auth.sessions where user_id = public.t_user(1)), 0, 'every phone is signed out');
select is((select string_agg(at, ', ') from public.scan('Quillfeather|7145557731|33\.61234|4471')), null, 'nothing anywhere says who they were or where they lived');
select is((select body from public.notifications where dedupe_key = 'adm1'), 'Someone''s insurance', 'a message to staff keeps its sense');
select is((select string_agg(amount_cents || ' ' || paid, ', ' order by amount_cents) from public.orders where id in (public.oid('01'), public.oid('02'), 'b1319000-0000-4000-8000-000000000001')), '700 true, 1105 true, 1300 true', 'what was charged is kept');
select is((select count(*)::int from public.payments where order_id in (public.oid('01'), public.oid('02'))), 2, 'with Stripe''s record of it');
select is((select count(*)::int from public.shop_orders where id = 'd1310000-0000-4000-8000-000000000001' and tax_cents = 1), 1, 'and the sales tax');
select public.t_as(3); set local role authenticated;
select is(public.report('COAST') ->> 'paid', '1', 'the building''s count is kept, with nobody''s name on it');
reset role;

-- ── Undo and do again ──
\ir 0131_rollback_body.sqlinc
select hasnt_function('public', 'partner_report', 'undone');
select hasnt_table('private', 'partner_codes', 'with its tables');
select public.t_server();
select is(public.quote_laundry_charge(2, 'P15-COAST') ->> 'discount_cents', '0', 'its codes mean nothing');
select is(public.quote_laundry_charge(2, 'WELCOME15') ->> 'discount_cents', '195', 'ours still do');
\ir 0131_apply_body.sqlinc
\ir 0131_apply_body.sqlinc
select has_function('public', 'partner_report', 'and back, twice');
select is((select count(*)::int from public.app_settings where key in ('partner_codes', 'apple_pay') and value ->> 'enabled' = 'false'), 2, 'off again');
select * from finish();
rollback;
