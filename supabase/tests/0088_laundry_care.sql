-- pgTAP for migration 0088. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.o(n int) returns uuid language sql immutable as $$ select ('d880000' || n || '-0000-4000-8000-000000000001')::uuid $$;
create function public.care(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'laundry_care' $$;
create function public.home(p_id uuid, p_ago interval) returns void language plpgsql security definer as $$
begin
  -- Straight to the end. The scans that get it there have their own tests.
  execute 'set local session_replication_role = replica';
  delete from public.bags where order_id = p_id;
  update public.stops set status = 'completed', completed_at = now() - p_ago where order_id = p_id;
  update public.orders set stage = 'delivered', paid = true, payment_status = 'paid', amount_cents = 1300, counted_at = now() - p_ago, stripe_payment_intent_id = 'pi_' || p_id where id = p_id;
  execute 'set local session_replication_role = origin';
end $$;
create function public.slot() returns timestamptz language sql security definer as $$ select d.starts_at from public.available_pickup_days(public.t_address(), 3) d order by 1 limit 1 $$;
create function public.claim(p_order uuid, p_wants text) returns uuid language sql security definer as $$ select id from public.claims where order_id = p_order and wants = p_wants order by created_at desc limit 1 $$;
create function public.dmg(p_cents int, p_photo text default null, p_n int default 2) returns void language sql as $$ select public.claim_damage(public.o(p_n), 'Blue wool coat', p_cents, 'Torn sleeve', coalesce(p_photo, public.t_user(1) || '/x.jpg')) $$;
create function public.opt(n int, k text) returns text language sql as $$ select public.care_options(public.o(n)) ->> k $$;
update public.app_settings set value = value || '{"enabled": true}' where key = 'admin_console';
select public.t_scheduled(public.o(n)) from generate_series(1, 5) n;
select public.home(public.o(1), '2 hours'), public.home(public.o(2), '49 hours'), public.home(public.o(3), '3 hours'), public.home(public.o(4), '31 days');

-- ── Off ──
select public.t_as(1);
set local role authenticated;
select is(public.care_options(public.o(1)), null, 'off');
select throws_ok(format('select public.ask_refund(%L, ''stained'')', public.o(1)), 'P0001', 'You can''t ask for this in the app yet. Call us and we''ll help.', 'and it says to call');
reset role;
select public.care('{"enabled": true}');

-- ── Who can ask, and for how long ──
select public.t_as(2);
set local role authenticated;
select throws_ok(format('select public.care_options(%L)', public.o(1)), 'P0002', null, 'not someone else''s order');
reset role;
select public.t_as(1);
set local role authenticated;
select is(public.opt(1, 'can_rewash') || public.opt(1, 'can_refund') || public.opt(1, 'can_claim_damage'), 'truetruetrue', 'two hours after');
select is(public.opt(2, 'can_rewash') || public.opt(2, 'can_refund') || public.opt(2, 'can_claim_damage'), 'falsefalsetrue', 'two days after, only damage');
select is(public.opt(4, 'can_claim_damage'), 'false', 'and not after a month');
select throws_ok(format('select public.ask_refund(%L, ''stained'')', public.o(5)), 'P0001', 'You can ask once your laundry is home.', 'not before it''s home');
select throws_ok(format('select public.book_rewash(%L, public.slot(), 1, ''stained'')', public.o(2)), 'P0001', 'A free rewash is for the first 48 hours. Call us and we''ll see what we can do.', 'too late');

-- ── Rewash ──
select throws_ok(format('select public.book_rewash(%L, public.slot(), 3, ''stained'')', public.o(1)), 'P0001', 'Send back up to 2 bags.', 'no more bags than they sent');
select throws_ok(format('select public.book_rewash(%L, public.slot() + interval ''7 minutes'', 1, ''stained'')', public.o(1)), 'P0001', null, 'a real time');
select lives_ok(format('select public.book_rewash(%L, public.slot(), 1, ''Stain on two collars'')', public.o(1)), 'booked');
select is(public.book_rewash(public.o(1), public.slot(), 1, 'again'), (select id from public.orders where rewash_of = public.o(1)), 'twice is one pickup');
select results_eq(format('select paid, payment_status, amount_cents, bag_count from public.orders where rewash_of = %L', public.o(1)), $$ values (true, 'paid'::text, 0, 1) $$, 'with nothing to pay');
select is((select count(*)::int from public.stops s join public.orders r on r.id = s.order_id where r.rewash_of = public.o(1)), 2, 'a pickup and a return, like any other');
select is((select count(*)::int from public.orders where user_id = public.t_user(1) and id = public.o(3) and rewash_of is null), 1, 'nothing else changed');
update public.orders set rewash_of = public.o(3), paid = true, amount_cents = 0 where id = public.o(5);
select is((select rewash_of::text || paid from public.orders where id = public.o(5)), null, 'nobody makes their own pickup free');
select is((select paid from public.orders where id = public.o(5)), false, 'or paid');
select is(public.opt(1, 'can_rewash') || public.opt(1, 'can_refund'), 'falsefalse', 'one rewash, and no refund while it''s on its way');
select throws_ok(format('select public.ask_refund(%L, ''stained'')', public.o(1)), 'P0001', 'Your rewash is on its way. If it still isn''t right, you can ask then.', 'and it says why');
select throws_ok('select * from public.count_rewash(public.o(1), 1)', '42501', null, 'a customer can''t count');
select is((select count(*)::int from public.rewash_notes()), 0, 'or read WashHQ''s list');
reset role;

select public.t_server();
update public.profiles set is_washhq = true where id = public.t_user(7);
select public.t_as(7);
set local role authenticated;
select is((select note from public.rewash_notes()), 'Stain on two collars', 'WashHQ sees what to look for');
select lives_ok($$ select public.count_rewash((select order_id from public.rewash_notes()), 1) $$, 'and counts it');
select throws_ok(format('select public.count_rewash(%L, 1)', public.o(3)), 'P0001', 'This one isn''t a rewash', 'but only a rewash');
reset role;
select public.t_server();
select is((select counted_at is not null and amount_cents = 0 and paid from public.orders where rewash_of = public.o(1)), true, 'counted, still free');
create function public.again(p_ago interval) returns void language plpgsql security definer as $$
declare v uuid := (select id from public.orders where rewash_of = public.o(1));
begin
  execute 'set local session_replication_role = replica';
  delete from public.bags where order_id = v;
  update public.stops set status = 'completed', completed_at = now() - p_ago where order_id = v;
  update public.orders set stage = 'delivered' where id = v;
  update public.stops set completed_at = now() - interval '5 days' where order_id = public.o(1);
  execute 'set local session_replication_role = origin';
end $$;
select public.again('1 hour');
select public.t_as(1);
set local role authenticated;
select is(public.opt(1, 'can_rewash') || public.opt(1, 'can_refund'), 'falsetrue', 'still not right: the clock starts over, and now it''s a refund');
select is((select public.care_options(id) ->> 'can_rewash' from public.orders where rewash_of = public.o(1)), 'false', 'a rewash isn''t washed again for free');

-- ── Full refund ──
select throws_ok(format('select public.ask_refund(%L, '''')', public.o(3)), 'P0001', 'Tell us what was wrong.', 'with a reason');
select lives_ok(format('select public.ask_refund(%L, ''Everything smells'')', public.o(3)), 'asked');
select lives_ok(format('select public.ask_refund(%L, ''Everything smells'')', public.o(3)), 'twice');
select is((select count(*)::int from public.claims where order_id = public.o(3)), 1, 'is once');
select is((select asked_cents from public.claims where order_id = public.o(3)), 1300, 'for all of it');
select throws_ok(format('insert into public.claims (user_id, order_id, issue, wants, asked_cents) values (%L, %L, ''redo'', ''refund'', 9999)', public.t_user(1), public.o(1)), '42501', null, 'not by writing the row');
select throws_ok(format('select public.care_case(%L)', public.claim(public.o(3), 'refund')), '42501', null, 'the case is for an admin');
reset role;
select public.t_as(3);
set local role authenticated;
select is((public.care_case(public.claim(public.o(3), 'refund')) ->> 'card_cents')::int, 1300, 'who sees what can go back');
reset role;
select public.t_server();
create function public.send(p_claim uuid, p_cents int, p_reason text, p_status text) returns void language plpgsql security definer as $$
declare r record;
begin
  for r in select * from public.start_order_refund((select order_id from public.claims where id = p_claim), p_cents, p_reason, 'From a report', public.t_user(3), p_claim) loop
    perform public.finish_order_refund(r.refund_id, r.attempt, p_status, 're_' || r.refund_id || r.attempt, case when p_status = 'failed' then 'No' end);
  end loop;
end $$;
select public.send(public.claim(public.o(3), 'refund'), 1300, 'quality', 'failed');
select is((select status from public.claims where order_id = public.o(3)), 'reviewing', 'a refund that failed is still open');
select public.send(public.claim(public.o(3), 'refund'), 1300, 'quality', 'pending');
select is((select status from public.claims where order_id = public.o(3)), 'resolved', 'sent, so it''s done');
select is((select sum(amount_cents)::int from private.order_refunds where order_id = public.o(3) and status <> 'failed'), 1300, 'once');
select public.t_as(1);
set local role authenticated;
select is(public.opt(3, 'can_refund') || public.opt(3, 'can_rewash') || public.opt(3, 'refund_cents'), 'falsefalse0', 'nothing left to ask for');

-- ── Damage ──
select throws_ok($$ select public.dmg(6000, ' ') $$, 'P0001', 'Add a photo of the damage.', 'a photo');
select throws_ok($$ select public.dmg(6000, public.t_user(2) || '/x.jpg') $$, 'P0001', 'Add a photo of the damage.', 'of their own');
select throws_ok($$ select public.dmg(10001) $$, 'P0001', 'We cover up to $100.00 on this order.', 'up to $100');
select lives_ok($$ select public.dmg(6000) $$, 'asked');
select throws_ok($$ select public.dmg(1000) $$, 'P0001', 'We''re already looking at a claim on this order.', 'one at a time');
reset role;
select public.t_as(3);
set local role authenticated;
select throws_ok(format('select public.pay_damage_by_hand(%L, ''check'')', public.claim(public.o(2), 'damage')), 'P0001', 'Decide the amount first', 'an amount first');
select throws_ok(format('select public.decide_damage(%L, 10001)', public.claim(public.o(2), 'damage')), 'P0001', 'Damage is covered up to $100 an order', 'inside the limit');
select lives_ok(format('select public.decide_damage(%L, 5000)', public.claim(public.o(2), 'damage')), 'less than they asked');
select throws_ok(format('select public.pay_damage_by_hand(%L, ''check'')', public.claim(public.o(2), 'damage')), 'P0001', 'Send what you can to their card first', 'the card first');
reset role;
select public.t_server();
select public.send(public.claim(public.o(2), 'damage'), 1300, 'damage', 'succeeded');
select is((select status from public.claims where order_id = public.o(2)), 'reviewing', '$13 of $50, so it stays open');
select public.t_as(3);
set local role authenticated;
select is(public.pay_damage_by_hand(public.claim(public.o(2), 'damage'), 'check'), 3700, 'the rest is worked out, not typed');
select is(public.pay_damage_by_hand(public.claim(public.o(2), 'damage'), 'check'), 3700, 'and paid once');
reset role;
select is((select status || by_hand_how from public.claims where order_id = public.o(2)), 'resolvedcheck', 'done');
select is((select body from public.notifications where title = 'We paid you $37.00'), 'For your Blue wool coat, by check. We''re sorry it happened.', 'and they''re told');
select is(private.damage_paid(public.o(2)), 5000, 'both count');
update public.claims set created_at = created_at - interval '1 day' where order_id = public.o(2);
select public.t_as(1);
set local role authenticated;
select is(public.opt(2, 'damage_left_cents'), '5000', 'so $50 is left on this order');
select lives_ok($$ select public.dmg(5000) $$, 'for something else');
reset role;
select public.t_as(3);
set local role authenticated;
select lives_ok(format('select public.decline_care(%L, ''The photo shows wear from before. Call us if we missed something.'')', public.claim(public.o(2), 'damage')), 'an admin can say no');
select throws_ok(format('select public.decline_care(%L, ''No'')', public.claim(public.o(2), 'damage')), 'P0001', 'This one is already answered', 'once');
reset role;
select public.t_as(1);
set local role authenticated;
select is((public.care_options(public.o(2)) -> 'damage' -> 0 ->> 'answer'), 'The photo shows wear from before. Call us if we missed something.', 'and they can read why');
reset role;

-- Back, and forward again.
select public.t_server();
\ir 0088_rollback_body.sqlinc
select hasnt_column('public', 'orders', 'rewash_of', 'rolls back');
select ok(position('damage_paid' in pg_get_functiondef('public.start_order_refund(uuid, integer, text, text, uuid, uuid)'::regprocedure)) = 0, 'and so does the limit');
\ir 0088_apply_body.sqlinc
\ir 0088_apply_body.sqlinc
select has_column('public', 'orders', 'rewash_of', 'and forward again, twice');
select * from finish();
rollback;
