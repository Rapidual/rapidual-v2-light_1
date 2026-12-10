-- One transaction: duplicates make 0024 raise before it changes the guard.
-- Run with psql -f from the repo. \ir needs this file's directory.

\set ON_ERROR_STOP on
begin;

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
declare
  v_status text;
  v_charged boolean;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    if to_jsonb(new) ? 'tip_status' and to_jsonb(new)->>'tip_status' is not null then
      v_status := to_jsonb(new)->>'tip_status';
      v_charged := v_status = 'charged';
    else
      v_status := null;
      v_charged := new.tip_cents > 0;
    end if;
    if v_charged then
      if new.tip_charged_at is null then
        new.tip_charged_at := now();
      end if;
    else
      new.tip_charged_at := null;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.tip_charged_at := null;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.tip_charged_at := old.tip_charged_at;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

create temp table guard_before as
select pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure) as def;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'e24c0000-0000-4000-8000-0000000000c1',
  'authenticated', 'authenticated', 'dup-abort@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Dup Abort"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
values (
  'e24a0000-0000-4000-8000-0000000000a1',
  'e24c0000-0000-4000-8000-0000000000c1',
  '24 Abort St', 'Irvine', 'CA', '92618', 33.65, -117.74
);

insert into public.orders (
  id, user_id, address_id, stage, bag_count, scheduled_for, paid, payment_status
) values (
  'e24b0000-0000-4000-8000-0000000000b1',
  'e24c0000-0000-4000-8000-0000000000c1',
  'e24a0000-0000-4000-8000-0000000000a1',
  'washing',
  2,
  (
    (
      (now() at time zone 'America/Los_Angeles')::date
      + (((2 - extract(dow from (now() at time zone 'America/Los_Angeles'))::int + 7) % 7))
      + case
          when extract(dow from (now() at time zone 'America/Los_Angeles'))::int = 2 then 7
          else 0
        end
    )::timestamp + time '08:30'
  ) at time zone 'America/Los_Angeles',
  false,
  'method_saved'
);

drop index if exists public.payments_one_live_charge;
insert into public.payments (order_id, status, amount_cents, bag_count)
values
  ('e24b0000-0000-4000-8000-0000000000b1', 'processing', 1400, 2),
  ('e24b0000-0000-4000-8000-0000000000b1', 'succeeded', 1400, 2);

savepoint before_migration;
\set ON_ERROR_STOP off
\ir ../supabase/migrations/0024_live_charge_duplicates.sql
\set ON_ERROR_STOP on
rollback to savepoint before_migration;

do $$
begin
  if pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)
     is distinct from (select def from guard_before) then
    raise exception 'guard changed inside the failed 0024 transaction';
  end if;
  raise notice '0024 abort test: guard unchanged';
end $$;

rollback;
