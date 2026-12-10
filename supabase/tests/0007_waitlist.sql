-- pgTAP for waitlist RLS, uniqueness, and checks. Local database only.

begin;
select plan(16);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'wait-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Wait A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'wait-b@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Wait B"}', now(), now(), '', '', '', '', false, false);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.waitlist'::regclass),
  'waitlist has row level security'
);

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select lives_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (auth.uid(), 'a@rapidual.test', '92701', true) $$,
  'a member can insert their own waitlist row'
);

select is(
  (select count(*)::int from public.waitlist),
  1,
  'a member can read their own waitlist row'
);

select throws_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'other@rapidual.test', '90210', true) $$,
  '42501',
  'new row violates row-level security policy for table "waitlist"',
  'a member cannot insert a waitlist row for someone else'
);

select throws_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (auth.uid(), 'a@rapidual.test', '92701', true) $$,
  '23505',
  'duplicate key value violates unique constraint "waitlist_email_zip_uidx"',
  'the same email and ZIP cannot be inserted twice'
);

select lives_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (auth.uid(), 'a@rapidual.test', '90210', true) $$,
  'the same email can join a different ZIP'
);

select throws_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (auth.uid(), 'bad', '92705', true) $$,
  '23514',
  'new row for relation "waitlist" violates check constraint "waitlist_email_format"',
  'a malformed email is rejected'
);

select throws_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (auth.uid(), 'c@rapidual.test', '9266', true) $$,
  '23514',
  'new row for relation "waitlist" violates check constraint "waitlist_zip_format"',
  'a short ZIP is rejected'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select is_empty(
  $$ select id from public.waitlist $$,
  'another member cannot read the waitlist'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', '', true) as sub \gset
select set_config('request.jwt.claim.role', 'anon', true) as role \gset
set local role anon;

select lives_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values (null, 'anon@rapidual.test', '92705', true) $$,
  'anon can insert an unsigned waitlist row'
);

select is_empty(
  $$ select id from public.waitlist $$,
  'anon cannot read the waitlist'
);

select throws_ok(
  $$ insert into public.waitlist (user_id, email, zip, consent)
     values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'stolen@rapidual.test', '92706', true) $$,
  '42501',
  'new row violates row-level security policy for table "waitlist"',
  'anon cannot attach a waitlist row to a user'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select is(
  (select public.check_service_area('92618', 33.6846, -117.8265) ->> 'reason'),
  'in_area',
  'check_service_area accepts a pilot ZIP'
);

select is(
  (select public.check_service_area('10001', 40.7128, -74.0060) ->> 'reason'),
  'out_of_area',
  'check_service_area sends a non-OC ZIP to the waitlist instead of rejecting the pin'
);

select is(
  (select public.join_waitlist('far@rapidual.test', null, '10001', '1 Far St', 40.7128, -74.0060) ->> 'status'),
  'created',
  'join_waitlist accepts an address outside Orange County'
);

select is(
  (select public.join_waitlist('far@rapidual.test', null, '10001', '1 Far St', 40.7128, -74.0060) ->> 'status'),
  'exists',
  'join_waitlist returns the existing row for the same email and ZIP'
);

select * from finish();
rollback;
