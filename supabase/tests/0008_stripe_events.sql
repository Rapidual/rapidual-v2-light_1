-- pgTAP for stripe_events (migration 0008). Local database only.

begin;
select plan(25);

select has_table('public', 'stripe_events', 'stripe_events exists');
select col_is_pk('public', 'stripe_events', 'id', 'event id is the primary key');
select ok(
  (select bool_and(indisunique) from pg_index where indrelid = 'public.stripe_events'::regclass and indisprimary),
  'event id is unique'
);
select has_index(
  'public', 'stripe_events', 'stripe_events_created_at_idx',
  'created_at is indexed'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.stripe_events'::regclass),
  'stripe_events has row level security'
);
select is_empty(
  $$ select polname from pg_policy where polrelid = 'public.stripe_events'::regclass $$,
  'stripe_events has no client policies'
);

select is(
  (public.claim_stripe_event('evt_1', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'the first delivery claims the event'
);
select is(
  (select status from public.stripe_events where id = 'evt_1'),
  'processing',
  'a claim is not processed until the handler succeeds'
);
select is(
  (public.claim_stripe_event('evt_1', 'payment_intent.succeeded')->>'outcome'),
  'inflight',
  'a second delivery does not claim an open lease'
);
select is(
  public.release_stripe_event('evt_1', (select lease from public.stripe_events where id = 'evt_1')),
  true,
  'a failed handler releases the lease'
);
select is(
  (select status from public.stripe_events where id = 'evt_1'),
  'failed',
  'a released event is not processed'
);
select is(
  (public.claim_stripe_event('evt_1', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'a failed event can be claimed again'
);
select is(
  public.complete_stripe_event('evt_1', (select lease from public.stripe_events where id = 'evt_1')),
  true,
  'the handler marks the event processed'
);
select is(
  (select status from public.stripe_events where id = 'evt_1'),
  'processed',
  'processed is written only after success'
);
select is(
  (public.claim_stripe_event('evt_1', 'payment_intent.succeeded')->>'outcome'),
  'duplicate',
  'a processed event is a duplicate'
);

select throws_ok(
  $$ insert into public.stripe_events (id, event_type, status, lease)
     values ('evt_1', 'payment_intent.succeeded', 'processed', gen_random_uuid()) $$,
  '23505',
  'duplicate key value violates unique constraint "stripe_events_pkey"',
  'duplicate event id is rejected by the primary key'
);

update public.stripe_events
  set status = 'processing', updated_at = now() - interval '3 minutes'
  where id = 'evt_1';
select is(
  (public.claim_stripe_event('evt_1', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'an expired processing lease can be claimed again'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated', 'stripe-events@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Member"}', now(), now(),
  '', '', '', '', false, false
);

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);
select ok(
  not has_table_privilege('anon', 'public.stripe_events', 'select,insert,update,delete'),
  'anon has no privileges on stripe_events'
);
select ok(
  not has_table_privilege('authenticated', 'public.stripe_events', 'select,insert,update,delete'),
  'authenticated has no privileges on stripe_events'
);
select ok(
  has_table_privilege('service_role', 'public.stripe_events', 'select')
    and has_table_privilege('service_role', 'public.stripe_events', 'insert')
    and has_table_privilege('service_role', 'public.stripe_events', 'update')
    and has_table_privilege('service_role', 'public.stripe_events', 'delete'),
  'service_role can read and write stripe_events'
);

set local role authenticated;

select throws_ok(
  'select id from public.stripe_events',
  '42501',
  'permission denied for table stripe_events',
  'authenticated clients cannot read stripe events'
);
select throws_ok(
  $$ insert into public.stripe_events (id, event_type, status, lease)
     values ('evt_client', 'payment_intent.succeeded', 'processed', gen_random_uuid()) $$,
  '42501',
  'permission denied for table stripe_events',
  'authenticated clients cannot insert stripe events'
);
select throws_ok(
  $$ select public.claim_stripe_event('evt_client', 'payment_intent.succeeded') $$,
  '42501',
  'permission denied for function claim_stripe_event',
  'authenticated clients cannot claim stripe events'
);

reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
set local role anon;

select throws_ok(
  'select id from public.stripe_events',
  '42501',
  'permission denied for table stripe_events',
  'anon cannot read stripe events'
);
select throws_ok(
  $$ insert into public.stripe_events (id, event_type, status, lease)
     values ('evt_anon', 'customer.created', 'processed', gen_random_uuid()) $$,
  '42501',
  'permission denied for table stripe_events',
  'anon cannot insert stripe events'
);

select * from finish();
rollback;
