-- pgTAP for migration 0105. Local database only.

begin;
select no_plan();

select is(public.payment_lifecycle(), false, 'payment lifecycle stays off');
select is(public.care_window_open(now() - interval '47 hours', now()), true, '47 hours is still inside the window');
select is(public.care_window_open(now() - interval '48 hours', now()), false, '48 hours closes the window');
select is(public.damage_within_cap(9000, 1000), true, '$100 exactly is covered');
select is(public.damage_within_cap(9000, 1001), false, 'a cent over $100 is refused');
select is(public.capture_within_hold(2500, 1800), true, 'a partial capture stays inside the hold');
select is(public.capture_within_hold(2500, 2501), false, 'a capture cannot pass the hold');
select is(public.record_order_refund('pi_life_missing', 0, 100)->>'outcome', 'unknown', 'with the switch off, a difference charge stays unknown');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a104a104-104a-4104-8104-104104104104',
  'authenticated', 'authenticated', 'lifecycle@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Lifecycle"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents)
values (
  'b104b104-104b-4104-8104-104104104104',
  'a104a104-104a-4104-8104-104104104104',
  'scheduled', 2, now(), false, 'unpaid', null
);

-- Flag off: a refund ask on an order that is not home still inserts. The care switch is separate.
insert into public.claims (order_id, user_id, issue, details, wants)
values (
  'b104b104-104b-4104-8104-104104104104',
  'a104a104-104a-4104-8104-104104104104',
  'redo', 'flag off', 'refund'
);
select is(
  (select count(*)::int from public.claims where order_id = 'b104b104-104b-4104-8104-104104104104' and wants = 'refund'),
  1,
  'flag off does not apply the 48-hour guard'
);
select is(public.record_refund_webhook('evt_off', 'charge.refunded', 'ch_off', '{}'::jsonb), 'off', 'flag off writes no webhook row');

update public.app_settings set value = '{"enabled": true}' where key = 'payment_lifecycle';
select is(public.payment_lifecycle(), true, 'the switch can be turned on');

select throws_ok(
  $$ insert into public.claims (order_id, user_id, issue, details, wants)
     values ('b104b104-104b-4104-8104-104104104104', 'a104a104-104a-4104-8104-104104104104', 'redo', 'too soon', 'rewash') $$,
  'A free rewash or a full refund is for the first 48 hours.',
  'flag on refuses a rewash before the order is home'
);

select is(public.record_refund_webhook('evt_life_1', 'charge.refunded', 'ch_life', '{"id":"ch_life"}'::jsonb), 'recorded', 'the first refund webhook is recorded');
select is(public.record_refund_webhook('evt_life_1', 'charge.refunded', 'ch_life', '{"id":"ch_life"}'::jsonb), 'duplicate', 'the same Stripe event id is a no-op');
select is(public.record_refund_webhook('evt_life_2', 'refund.updated', 're_life', '{"id":"re_life"}'::jsonb), 'recorded', 'refund.updated is recorded');
select is(public.record_refund_webhook('evt_life_3', 'refund.failed', 're_life', '{"id":"re_life"}'::jsonb), 'recorded', 'refund.failed is recorded');
select is(public.record_refund_webhook('evt_life_4', 'charge.refund.updated', 're_life', '{"id":"re_life"}'::jsonb), 'recorded', 'charge.refund.updated is recorded');
select is(
  (select count(*)::int from private.payment_lifecycle_events where stripe_event_id like 'evt_life_%'),
  4,
  'each refund event id is stored once'
);

select * from finish();
rollback;
