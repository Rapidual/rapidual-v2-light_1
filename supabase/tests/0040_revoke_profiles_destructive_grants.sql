-- B-277. anon and authenticated cannot delete or truncate profiles.
-- service_role still can, and begin_account_deletion still stamps the row.
-- Dropping the 0040 revoke makes the privilege checks and the throws_ok fail.

begin;
select plan(27);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'a4000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'b277-owner@rapidual.test', 'x', now(), '{}', '{"full_name":"Owner"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a4000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'b277-pending@rapidual.test', 'x', now(), '{}', '{"full_name":"Pending"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a4000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'b277-service@rapidual.test', 'x', now(), '{}', '{"full_name":"Service"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a4000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'b277-cascade@rapidual.test', 'x', now(), '{}', '{"full_name":"Cascade"}', now(), now(), '', '', '', '', false, false);

select is(has_table_privilege('authenticated', 'public.profiles', 'DELETE'), false, 'authenticated has no DELETE');
select is(has_table_privilege('authenticated', 'public.profiles', 'TRUNCATE'), false, 'authenticated has no TRUNCATE');
select is(has_table_privilege('authenticated', 'public.profiles', 'REFERENCES'), false, 'authenticated has no REFERENCES');
select is(has_table_privilege('authenticated', 'public.profiles', 'TRIGGER'), false, 'authenticated has no TRIGGER');
select is(has_table_privilege('anon', 'public.profiles', 'DELETE'), false, 'anon has no DELETE');
select is(has_table_privilege('anon', 'public.profiles', 'TRUNCATE'), false, 'anon has no TRUNCATE');
select is(has_table_privilege('anon', 'public.profiles', 'REFERENCES'), false, 'anon has no REFERENCES');
select is(has_table_privilege('anon', 'public.profiles', 'TRIGGER'), false, 'anon has no TRIGGER');
select is(has_table_privilege('service_role', 'public.profiles', 'DELETE'), true, 'service_role keeps DELETE');
select is(has_table_privilege('service_role', 'public.profiles', 'TRUNCATE'), true, 'service_role keeps TRUNCATE');
select is(has_table_privilege('service_role', 'public.profiles', 'REFERENCES'), true, 'service_role keeps REFERENCES');
select is(has_table_privilege('service_role', 'public.profiles', 'TRIGGER'), true, 'service_role keeps TRIGGER');
select is(has_table_privilege('authenticated', 'public.profiles', 'SELECT'), true, 'authenticated keeps SELECT');
select is(has_column_privilege('authenticated', 'public.profiles', 'full_name', 'UPDATE'), true, 'authenticated keeps the onboarding update of full_name');

select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$delete from public.profiles where id = 'a4000000-0000-4000-8000-000000000001'$$,
  '42501',
  'permission denied for table profiles',
  'a member cannot delete their own profile'
);
select throws_ok(
  $$truncate public.profiles$$,
  '42501',
  'permission denied for table profiles',
  'a member cannot truncate profiles'
);
select lives_ok(
  $$update public.profiles set full_name = 'Ada', phone = '555' where id = 'a4000000-0000-4000-8000-000000000001'$$,
  'a member can still update full_name and phone'
);
reset role;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok(
  $$delete from public.profiles where id = 'a4000000-0000-4000-8000-000000000001'$$,
  '42501',
  'permission denied for table profiles',
  'anon cannot delete a profile'
);
select throws_ok(
  $$truncate public.profiles$$,
  '42501',
  'permission denied for table profiles',
  'anon cannot truncate profiles'
);
reset role;

select is((select count(*)::int from public.profiles where id = 'a4000000-0000-4000-8000-000000000001'), 1, 'the member row survived delete and truncate');
select is((select full_name from public.profiles where id = 'a4000000-0000-4000-8000-000000000001'), 'Ada', 'the onboarding update was stored');

select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-000000000003","role":"service_role"}', true);
set local role service_role;
select lives_ok(
  $$delete from public.profiles where id = 'a4000000-0000-4000-8000-000000000003'$$,
  'service_role can delete a profile row'
);
select lives_ok(
  $$select public.begin_account_deletion('a4000000-0000-4000-8000-000000000002')$$,
  'begin_account_deletion still works as service_role'
);
reset role;

select is((select count(*)::int from public.profiles where id = 'a4000000-0000-4000-8000-000000000003'), 0, 'service_role delete removed the row');
select isnt((select deletion_pending_at from public.profiles where id = 'a4000000-0000-4000-8000-000000000002'), null, 'begin_account_deletion stamped deletion_pending_at');

select lives_ok(
  $$delete from auth.users where id = 'a4000000-0000-4000-8000-000000000004'$$,
  'deleting the auth user still cascades to the profile'
);
select is((select count(*)::int from public.profiles where id = 'a4000000-0000-4000-8000-000000000004'), 0, 'the cascaded profile row is gone');

select * from finish();
rollback;
