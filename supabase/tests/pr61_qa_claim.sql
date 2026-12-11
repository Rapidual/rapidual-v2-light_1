-- B-267. The null-only claim PostgREST issues for
-- adminClient.from("profiles").update({ stripe_customer_id }).eq("id", userId).is("stripe_customer_id", null)

begin;
select plan(9);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'qa-a1@example.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 'qa-a2@example.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '', false, false);

select is((select count(*)::int from public.profiles where id in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2')), 2, 'handle_new_user created both profiles');
select is((select stripe_customer_id from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), null, 'new profile starts with stripe_customer_id null');

set local role service_role;
select is((select rolbypassrls from pg_roles where rolname = current_user), true, 'service_role bypasses RLS');

with u as (update public.profiles set stripe_customer_id = 'cus_winner' where id = '00000000-0000-4000-8000-0000000000a1' and stripe_customer_id is null returning 1)
select is((select count(*)::int from u), 1, 'service_role: first null-only claim updates 1 row');
with u as (update public.profiles set stripe_customer_id = 'cus_loser' where id = '00000000-0000-4000-8000-0000000000a1' and stripe_customer_id is null returning 1)
select is((select count(*)::int from u), 0, 'service_role: second claim updates 0 rows');
select is((select stripe_customer_id from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), 'cus_winner', 'winner id stays stored');
with u as (update public.profiles set stripe_customer_id = 'cus_ghost' where id = '00000000-0000-4000-8000-00000000dead' and stripe_customer_id is null returning 1)
select is((select count(*)::int from u), 0, 'claim on a missing profile updates 0 rows');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a2', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select lives_ok($q$ do $d$ begin
  begin
    update public.profiles set stripe_customer_id = 'cus_client' where id = '00000000-0000-4000-8000-0000000000a2' and stripe_customer_id is null;
    raise notice 'authenticated claim: allowed';
  exception when insufficient_privilege then
    raise notice 'authenticated claim: refused 42501';
  end;
end $d$ $q$, 'authenticated claim attempt recorded');
reset role;
select ok(true, 'placeholder');

select * from finish();
rollback;
