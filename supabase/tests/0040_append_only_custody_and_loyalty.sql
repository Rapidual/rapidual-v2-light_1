-- B-300, B-298, B-301. Custody rows are append-only and points are read-only
-- for members. The attack that works today is run first, on the 0001 and 0003
-- policies, so the later refusals prove something.

begin;
select plan(44);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('a4200000-0000-4000-8000-00000000000' || n)::uuid,
  'authenticated', 'authenticated', 'b300-' || n || '@rapidual.test', 'test-not-a-login', now(),
  '{}', '{"full_name":"Test"}', now(), now(), '', '', '', '', false, false
from generate_series(1, 3) n;

-- 1 owns the order, 2 is another customer, 3 is WashHQ staff.
update public.profiles set is_washhq = true where id = 'a4200000-0000-4000-8000-000000000003';

insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
  ('b4200000-0000-4000-8000-000000000001', 'a4200000-0000-4000-8000-000000000001', 'scheduled', 1, now() + interval '3 days'),
  ('b4200002-0000-4000-8000-000000000002', 'a4200000-0000-4000-8000-000000000002', 'scheduled', 1, now() + interval '3 days');
insert into public.custody_photos (id, order_id, stage, storage_path, captured_by) values
  ('c4200000-0000-4000-8000-000000000001', 'b4200000-0000-4000-8000-000000000001', 'picked_up',
   'a4200000-0000-4000-8000-000000000003/b4200000-0000-4000-8000-000000000001/picked_up-1.jpg', 'driver'),
  ('c4200000-0000-4000-8000-000000000002', 'b4200002-0000-4000-8000-000000000002', 'picked_up',
   'a4200000-0000-4000-8000-000000000003/b4200002-0000-4000-8000-000000000002/picked_up-1.jpg', 'driver');
insert into public.loyalty_ledger (id, user_id, delta, reason) values
  ('d4200000-0000-4000-8000-000000000001', 'a4200000-0000-4000-8000-000000000001', 70, 'order'),
  ('d4200000-0000-4000-8000-000000000002', 'a4200000-0000-4000-8000-000000000002', 30, 'order');

-- ── Before: the holes, on the old policies ─────────────────
\ir 0040_rollback_body.sqlinc
select set_config('request.jwt.claim.sub', 'a4200000-0000-4000-8000-000000000001', true),
  set_config('request.jwt.claim.role', 'authenticated', true),
  set_config('request.jwt.claims', '{"sub":"a4200000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
with u as (update public.custody_photos set storage_path = 'x' where id = 'c4200000-0000-4000-8000-000000000001' returning 1)
select is((select count(*)::int from u), 1, 'before 0040 a member can rewrite custody evidence');
select lives_ok($$insert into public.loyalty_ledger (user_id, delta, reason) values (auth.uid(), 99999, 'mint')$$, 'before 0040 a member can mint points');
reset role;
update public.custody_photos set storage_path = 'a4200000-0000-4000-8000-000000000003/b4200000-0000-4000-8000-000000000001/picked_up-1.jpg'
  where id = 'c4200000-0000-4000-8000-000000000001';
delete from public.loyalty_ledger where reason = 'mint';

-- ── After ──────────────────────────────────────────────────
\ir 0040_apply_body.sqlinc

select is(has_table_privilege(r, 'public.' || t, p), e, format('%s %s on %s is %s', r, p, t, e))
from (values
  ('authenticated', 'custody_photos', 'select', true),
  ('authenticated', 'custody_photos', 'insert', true),
  ('authenticated', 'custody_photos', 'update', false),
  ('authenticated', 'custody_photos', 'delete', false),
  ('authenticated', 'custody_photos', 'truncate', false),
  ('anon', 'custody_photos', 'select', false),
  ('anon', 'custody_photos', 'insert', false),
  ('service_role', 'custody_photos', 'delete', true),
  ('authenticated', 'loyalty_ledger', 'select', true),
  ('authenticated', 'loyalty_ledger', 'insert', false),
  ('authenticated', 'loyalty_ledger', 'update', false),
  ('authenticated', 'loyalty_ledger', 'delete', false),
  ('authenticated', 'loyalty_ledger', 'truncate', false),
  ('anon', 'loyalty_ledger', 'select', false),
  ('service_role', 'loyalty_ledger', 'insert', true)
) v(r, t, p, e);
select is_empty(
  $$select policyname from pg_policies where schemaname = 'public'
    and tablename in ('custody_photos', 'loyalty_ledger') and cmd in ('ALL', 'UPDATE', 'DELETE')$$,
  'no policy allows an update or a delete on either table'
);
select is_empty(
  $$select policyname from pg_policies where schemaname = 'public' and tablename = 'loyalty_ledger' and cmd <> 'SELECT'$$,
  'the ledger has no member write policy'
);

-- Member 1
set local role authenticated;
select is((select count(*)::int from public.custody_photos), 1, 'a member reads only their own custody rows');
select is((select sum(delta)::int from public.loyalty_ledger), 70, 'a member reads only their own points');
select lives_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'scheduled', auth.uid() || '/b4200000-0000-4000-8000-000000000001/scheduled-1.jpg', 'customer')$$,
  'a member adds a photo the way the app does');
select throws_ok($$update public.custody_photos set storage_path = 'x'$$, '42501', null, 'a member cannot update a custody row');
select throws_ok($$update public.custody_photos set captured_at = now() where captured_by = 'customer'$$, '42501', null, 'not even the row they added');
select throws_ok($$delete from public.custody_photos$$, '42501', null, 'a member cannot delete a custody row');
select throws_ok($$truncate public.custody_photos$$, '42501', null, 'a member cannot truncate custody rows');
select throws_ok($$insert into public.custody_photos (id, order_id, stage, storage_path, captured_by) values
  ('c4200000-0000-4000-8000-000000000001', 'b4200000-0000-4000-8000-000000000001', 'picked_up', auth.uid() || '/b4200000-0000-4000-8000-000000000001/x.jpg', 'customer')
  on conflict (id) do update set storage_path = excluded.storage_path$$, '42501', null, 'an upsert cannot rewrite a row');
select throws_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'picked_up', auth.uid() || '/b4200000-0000-4000-8000-000000000001/x.jpg', 'driver')$$,
  '42501', null, 'a member cannot sign a photo as the driver');
select throws_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200002-0000-4000-8000-000000000002', 'scheduled', auth.uid() || '/b4200002-0000-4000-8000-000000000002/x.jpg', 'customer')$$,
  '42501', null, 'a member cannot add a photo to another customer''s order');
select throws_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'scheduled', 'a4200000-0000-4000-8000-000000000002/b4200002-0000-4000-8000-000000000002/x.jpg', 'customer')$$,
  '42501', null, 'a row cannot name another customer''s file, which account deletion would remove');
select throws_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'scheduled', auth.uid() || '/b4200000-0000-4000-8000-000000000001/../../x.jpg', 'customer')$$,
  '42501', null, 'a path cannot climb out of the folder');
select throws_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'scheduled', auth.uid() || '/b4200000-0000-4000-8000-000000000001/', 'customer')$$,
  '42501', null, 'a path needs a file name');
select throws_ok($$insert into public.loyalty_ledger (user_id, delta, reason) values (auth.uid(), 10, 'order')$$, '42501', null, 'a member cannot add points');
select throws_ok($$insert into public.loyalty_ledger (user_id, delta, reason) values (auth.uid(), -10, 'redeem:x')$$, '42501', null, 'a member cannot write a redemption');
select throws_ok($$update public.loyalty_ledger set delta = 5000$$, '42501', null, 'a member cannot edit points');
select throws_ok($$delete from public.loyalty_ledger where delta < 0$$, '42501', null, 'a member cannot delete a debit');
reset role;

-- WashHQ staff: append, never rewrite.
select set_config('request.jwt.claim.sub', 'a4200000-0000-4000-8000-000000000003', true),
  set_config('request.jwt.claims', '{"sub":"a4200000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.custody_photos where id::text like 'c4200000%'), 2, 'staff still read custody rows');
select lives_ok($$insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('b4200000-0000-4000-8000-000000000001', 'at_washhq', auth.uid() || '/b4200000-0000-4000-8000-000000000001/at_washhq-1.jpg', 'washhq')$$,
  'staff still add custody rows');
select throws_ok($$delete from public.custody_photos$$, '42501', null, 'staff cannot delete custody rows either');
reset role;

-- anon
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true),
  set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$select 1 from public.custody_photos$$, '42501', null, 'anon cannot read custody rows');
select throws_ok($$select 1 from public.loyalty_ledger$$, '42501', null, 'anon cannot read points');
reset role;

-- service_role
select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select lives_ok($$insert into public.loyalty_ledger (user_id, delta, reason) values ('a4200000-0000-4000-8000-000000000001', 10, 'order')$$, 'service_role adds points');
select lives_ok($$delete from public.custody_photos where order_id = 'b4200000-0000-4000-8000-000000000001'$$, 'service_role can still purge for account deletion');
reset role;

select is(
  current_setting('server_version_num')::int >= 170000
  and exists (
    select 1 from pg_class c, aclexplode(c.relacl) a
    where c.oid = 'public.profiles'::regclass and a.privilege_type = 'MAINTAIN'
      and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
  ),
  false,
  'client roles hold no MAINTAIN on profiles'
);

select * from finish();
rollback;
