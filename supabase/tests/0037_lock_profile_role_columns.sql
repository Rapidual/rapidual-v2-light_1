-- B-251. The revoke is what returns 42501 with the trigger off.
-- The trigger returns 42501 when the column grant is put back.
-- A check that the flag merely stayed false does not prove either one:
-- the old trigger wrote the old value and reported success.

begin;
select plan(30);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'a3700000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'b251-owner@rapidual.test', 'x', now(), '{}', '{"full_name":"Owner"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a3700000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'b251-other@rapidual.test', 'x', now(), '{}', '{"full_name":"Other"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a3700000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'b251-fresh@rapidual.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '', false, false);

update public.profiles set phone = '111' where id = 'a3700000-0000-4000-8000-000000000002';
delete from public.profiles where id = 'a3700000-0000-4000-8000-000000000003';

alter table public.profiles disable trigger profiles_lock_roles;

select set_config('request.jwt.claim.sub', 'a3700000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"a3700000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$update public.profiles set is_driver = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_driver with the trigger off');
select throws_ok(
  $$update public.profiles set is_washhq = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_washhq with the trigger off');
select throws_ok(
  $$update public.profiles set is_admin = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_admin with the trigger off');
select throws_ok(
  $$insert into public.profiles (id, is_driver) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_driver with the trigger off');
select throws_ok(
  $$insert into public.profiles (id, is_washhq) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_washhq with the trigger off');
select throws_ok(
  $$insert into public.profiles (id, is_admin) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_admin with the trigger off');

reset role;
alter table public.profiles enable trigger profiles_lock_roles;
set local role authenticated;

select throws_ok(
  $$update public.profiles set is_driver = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_driver with the trigger on');
select throws_ok(
  $$update public.profiles set is_washhq = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_washhq with the trigger on');
select throws_ok(
  $$update public.profiles set is_admin = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'authenticated cannot update is_admin with the trigger on');
select throws_ok(
  $$insert into public.profiles (id, is_driver) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_driver with the trigger on');
select throws_ok(
  $$insert into public.profiles (id, is_washhq) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_washhq with the trigger on');
select throws_ok(
  $$insert into public.profiles (id, is_admin) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', null, 'authenticated cannot insert is_admin with the trigger on');

reset role;
set local role authenticated;
select lives_ok(
  $$update public.profiles set full_name = 'Ada Owner', phone = '555' where id = 'a3700000-0000-4000-8000-000000000001'$$,
  'the owner can edit name and phone'
);
select lives_ok(
  $$update public.profiles set phone = '999' where id = 'a3700000-0000-4000-8000-000000000002'$$,
  'an update of someone else does not raise'
);
reset role;
select is(
  (select full_name || '|' || phone from public.profiles where id = 'a3700000-0000-4000-8000-000000000001'),
  'Ada Owner|555',
  'the owner name and phone were saved'
);
select is(
  (select phone from public.profiles where id = 'a3700000-0000-4000-8000-000000000002'),
  '111',
  'RLS keeps another member''s phone'
);

grant update (is_driver, is_washhq, is_admin),
      insert (id, is_driver, is_washhq, is_admin)
  on table public.profiles to authenticated;
set local role authenticated;

select throws_ok(
  $$update public.profiles set is_driver = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects is_driver even when the column is granted');
select throws_ok(
  $$update public.profiles set is_washhq = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects is_washhq even when the column is granted');
select throws_ok(
  $$update public.profiles set is_admin = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects is_admin even when the column is granted');
select throws_ok(
  $$insert into public.profiles (id, is_driver) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects an insert of is_driver even when the column is granted');
select throws_ok(
  $$insert into public.profiles (id, is_washhq) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects an insert of is_washhq even when the column is granted');
select throws_ok(
  $$insert into public.profiles (id, is_admin) values ('a3700000-0000-4000-8000-000000000003', true)$$,
  '42501', 'You cannot change is_driver, is_washhq, or is_admin',
  'the trigger rejects an insert of is_admin even when the column is granted');

select lives_ok(
  $$update public.profiles set is_driver = is_driver where id = 'a3700000-0000-4000-8000-000000000001'$$,
  'writing the same is_driver does not raise');
select lives_ok(
  $$update public.profiles set is_washhq = is_washhq where id = 'a3700000-0000-4000-8000-000000000001'$$,
  'writing the same is_washhq does not raise');
select lives_ok(
  $$update public.profiles set is_admin = is_admin where id = 'a3700000-0000-4000-8000-000000000001'$$,
  'writing the same is_admin does not raise');

reset role;
select set_config('request.jwt.claim.sub', 'a3700000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"sub":"a3700000-0000-4000-8000-000000000001","role":"service_role"}', true);
set local role service_role;
select lives_ok(
  $$update public.profiles set is_driver = true, is_washhq = true, is_admin = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  'service_role can set the role flags'
);
reset role;
select is(
  (select is_driver::text || is_washhq::text || is_admin::text from public.profiles where id = 'a3700000-0000-4000-8000-000000000001'),
  'truetruetrue',
  'the service_role write is stored'
);

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok(
  $$update public.profiles set phone = '000' where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'anon cannot update a profile');
select throws_ok(
  $$update public.profiles set is_admin = true where id = 'a3700000-0000-4000-8000-000000000001'$$,
  '42501', null, 'anon cannot update is_admin');
select throws_ok(
  $$insert into public.profiles (id, full_name) values ('a3700000-0000-4000-8000-000000000003', 'Anon')$$,
  '42501', null, 'anon cannot insert a profile');

select * from finish();
rollback;
