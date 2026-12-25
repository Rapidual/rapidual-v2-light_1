-- pgTAP for migration 0062. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-62@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values ('a6200000-0000-4000-8000-000000000001', 'one'), ('a6200000-0000-4000-8000-000000000002', 'two'), ('a6200000-0000-4000-8000-000000000003', 'boss')) v(id, name);
update public.profiles set is_admin = true where id = 'a6200000-0000-4000-8000-000000000003';
create function public.test_as(p_user int, p_role text default 'authenticated') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a6200000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', p_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a6200000-0000-4000-8000-00000000000' || p_user, 'role', p_role)::text, true);
end $$;
create function public.test_order(n int) returns uuid language sql immutable as $$ select ('b6200000-0000-4000-8000-00000000000' || n)::uuid $$;

select public.test_as(3, 'service_role');
insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for, counted_at, paid, payment_status, amount_cents, stripe_payment_intent_id) values
  (public.test_order(1), 'a6200000-0000-4000-8000-000000000001', 'washing', 3, 2, now(), now(), true, 'charged', 1800, 'pi_62_1'),
  (public.test_order(2), 'a6200000-0000-4000-8000-000000000001', 'washing', 3, 3, now(), now(), true, 'charged', 1800, 'pi_62_2'),
  (public.test_order(4), 'a6200000-0000-4000-8000-000000000001', 'scheduled', 3, 3, now(), null, false, 'method_saved', null, null),
  (public.test_order(3), 'a6200000-0000-4000-8000-000000000001', 'washing', 3, 3, now(), now(), false, 'payment_needed', 1800, null);
create function public.test_claim(n int) returns uuid language sql stable security definer as $$ select id from public.claims where order_id = public.test_order(n) and issue = 'bag_count' $$;

-- ── Reporting ──────────────────────────────────────────────
select public.test_as(1);
set local role authenticated;
select lives_ok($$ insert into public.claims (order_id, user_id, issue, claimed_bags) select public.test_order(n), auth.uid(), 'bag_count', 2 from generate_series(1, 3) n $$, 'a customer says they sent fewer');
select throws_ok($$ insert into public.claims (order_id, user_id, issue, claimed_bags) values (public.test_order(1), auth.uid(), 'bag_count', 1) $$, '23505', null, 'once per order');
select throws_ok($$ insert into public.claims (order_id, user_id, issue, claimed_bags) values (public.test_order(4), auth.uid(), 'bag_count', 2) $$, '42501', null, 'not before we count');
select throws_ok($$ insert into public.claims (order_id, user_id, issue) values (public.test_order(4), auth.uid(), 'bag_count') $$, '42501', null, 'not without a number');
select throws_ok($$ insert into public.claims (order_id, user_id, issue, claimed_bags) values (public.test_order(4), auth.uid(), 'late', 2) $$, '23514', null, 'and no number on anything else');
select lives_ok($$ insert into public.claims (order_id, user_id, issue) values (public.test_order(4), auth.uid(), 'late') $$, 'the other reports work as before');
select is(public.my_bag_count_report(public.test_order(1)), '{"claimed_bags": 2, "answered": false, "refund_cents": 0, "to_bags": null}'::jsonb, 'they can see it is being checked');
select is(public.my_bag_count_report(public.test_order(4)), null, 'and nothing where they reported nothing');
select throws_ok($$ select public.bag_count_case(gen_random_uuid()) $$, '42501', null, 'the case is for admins');
select throws_ok($$ select * from public.decide_bag_count(gen_random_uuid(), 2, 500, auth.uid()) $$, '42501', null, 'nobody decides from the app');
select throws_ok($$ select public.finish_order_refund(gen_random_uuid(), 1, 'succeeded', 're_x') $$, '42501', null, 'or marks a refund paid');
select throws_ok($$ select public.refunded_cents(30) $$, '42501', null, 'totals are for admins');
reset role;
select public.test_as(2);
set local role authenticated;
select throws_ok($$ insert into public.claims (order_id, user_id, issue, claimed_bags) values (public.test_order(4), auth.uid(), 'bag_count', 1) $$, '42501', null, 'not on someone else''s order');
select is(public.my_bag_count_report(public.test_order(1)), null, 'and nobody else sees it');
reset role;

-- ── Deciding ───────────────────────────────────────────────
select public.test_as(3);
set local role authenticated;
select is((select jsonb_build_object('c', x -> 'counted_bags', 'k', x -> 'claimed_bags', 'b', x -> 'booked_bags', 'p', x -> 'paid', 'r', x -> 'refunds') from public.bag_count_case(public.test_claim(1)) x),
  '{"c": 3, "k": 2, "b": 2, "p": true, "r": []}'::jsonb, 'an admin sees what each side says');
reset role;

select public.test_as(3, 'service_role');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(3), 2, 500, auth.uid()) $$, 'This card hasn''t been charged. Count the bags again in WashHQ instead.', 'nothing to refund without a charge');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(1), 3, 500, auth.uid()) $$, 'That isn''t a refund', 'not to the same count');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(1), 2, 1801, auth.uid()) $$, 'That isn''t a refund', 'or for more than they paid');
create temporary table sent as select * from public.decide_bag_count(public.test_claim(1), 2, 500, 'a6200000-0000-4000-8000-000000000003');
select results_eq($$ select intent, cents, attempt from sent $$, $$ values ('pi_62_1', 500, 1) $$, 'one refund, on the card they used');
select results_eq($$ select refund_id from public.decide_bag_count(public.test_claim(1), 2, 500, null) $$, $$ select refund_id from sent $$, 'asking twice gives the same one');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(1), 1, 1100, null) $$, 'A refund for a different count already started', 'and it can''t change after it starts');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(1), null, null, null) $$, 'A refund for a different count already started', 'or be called off');
select is((select count(*)::int from public.notifications where dedupe_key = 'bag-count-' || public.test_claim(1)), 0, 'the customer hears nothing until Stripe has it');

select ok(public.finish_order_refund((select refund_id from sent), 1, 'failed', 're_a', 'card closed'), 'a refund can fail');
select is((select status from public.claims where id = public.test_claim(1)), 'reviewing', 'the report stays open');
select is((select count(*)::int from private.backend_errors where source = 'order-refund' and context ->> 'refund' = (select refund_id::text from sent)), 1, 'and someone is told');
select results_eq($$ select refund_id, attempt from public.decide_bag_count(public.test_claim(1), 2, 500, null) $$, $$ select refund_id, 2 from sent $$, 'the next try is a new one to Stripe');
select ok(public.finish_order_refund((select refund_id from sent), 1, 'failed', 're_a', 'card closed'), 'late news about the first try');
select is((select status from private.order_refunds where id = (select refund_id from sent)), 'new', 'changes nothing');
select ok(public.finish_order_refund((select refund_id from sent), 2, 'succeeded', 're_b'), 'it goes through');
select ok(public.finish_order_refund((select refund_id from sent), 2, 'pending', 're_b'), 'older news arrives after');
select is((select status from private.order_refunds where id = (select refund_id from sent)), 'succeeded', 'and doesn''t undo it');
select is(public.finish_order_refund(gen_random_uuid(), 1, 'succeeded', 're_c'), false, 'an unknown refund isn''t ours');
select is((select title || ' / ' || body from public.notifications where dedupe_key = 'bag-count-' || public.test_claim(1)),
  '$5.00 is on its way back / You sent 2 bags. Banks usually take 5 to 10 business days to show a refund.', 'the customer is told, once');
select is((select bag_count || ' ' || amount_cents from public.orders where id = public.test_order(1)), '3 1800', 'the order keeps what happened');
select is_empty($$ select * from public.decide_bag_count(public.test_claim(1), 2, 500, null) $$, 'a finished one has nothing left to send');

select is_empty($$ select * from public.decide_bag_count(public.test_claim(2), null, null, null) $$, 'keeping the count sends nothing');
select is((select title from public.notifications where dedupe_key = 'bag-count-' || public.test_claim(2)), 'We checked your bag count', 'and they hear that too');
select throws_ok($$ select * from public.decide_bag_count(public.test_claim(2), 2, 500, null) $$, 'This one is already answered', 'one answer each');

select public.test_as(1);
set local role authenticated;
select is(public.my_bag_count_report(public.test_order(1)), '{"claimed_bags": 2, "answered": true, "refund_cents": 500, "to_bags": 2}'::jsonb, 'the receipt shows the refund');
select throws_ok($$ select * from private.order_refunds $$, '42501', null, 'the records stay private');
reset role;
select public.test_as(3);
set local role authenticated;
select cmp_ok(public.refunded_cents(30), '>=', 500::bigint, 'and Numbers counts it');
reset role;

select * from finish();
rollback;
