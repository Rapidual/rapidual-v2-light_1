-- Rolls 0016 back to the 0009 laundry claim behavior.
-- private.backend_errors is left in place: 0013 owns that table.
-- Forward fix: re-apply 0016_laundry_payment_ledger.sql.
--
-- This file has no BEGIN/COMMIT. Run it in one transaction:
--   psql -1 -v ON_ERROR_STOP=1 -v force_data_loss=off -f supabase/rollbacks/0016_laundry_payment_ledger.sql
-- Or: python3 scripts/rollback-migration.py 0016
-- --force-data-loss sets force_data_loss=on.
--
-- Data impact: drops payments.failure_reason, payments.finished_at, and
-- orders.laundry_retry_leased_until. A non-null value in any of those columns
-- is a row written after 0016. The rollback refuses, and drops nothing, unless
-- --force-data-loss is passed. The restored functions are the 0009 bodies.

select set_config('rapidual.force_data_loss', :'force_data_loss', true);

do $guard$
declare
  hits int := 0;
begin
  if current_setting('rapidual.force_data_loss', true) in ('on', '1', 'true') then
    return;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'payments' and column_name = 'failure_reason'
  ) then
    execute 'select count(*) from public.payments where failure_reason is not null or finished_at is not null'
      into hits;
  end if;
  if hits = 0 and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'laundry_retry_leased_until'
  ) then
    execute 'select count(*) from public.orders where laundry_retry_leased_until is not null'
      into hits;
  end if;
  if hits > 0 then
    raise exception 'refuse: rollback 0016 would destroy rows written after the migration. Re-run with --force-data-loss';
  end if;
end
$guard$;

drop trigger if exists orders_protect_laundry_retry_lease on public.orders;
drop trigger if exists payments_enforce_transition on public.payments;

drop function if exists public.protect_laundry_retry_lease();
drop function if exists public.payments_enforce_transition();
drop function if exists public.release_laundry_retry_lease(uuid);
drop function if exists public.commit_laundry_retry_attempt(uuid);
drop function if exists public.settle_bag_charge(uuid, text, text, uuid);
drop function if exists public.settle_bag_charge(uuid, text, text);
drop function if exists public.claim_due_laundry_retry(timestamptz, text);
drop function if exists public.transition_laundry_payment(uuid, text, text);
-- private.backend_errors and record_backend_error stay. 0013 owns both.

alter table public.orders drop column if exists laundry_retry_leased_until;
alter table public.payments drop column if exists failure_reason;
alter table public.payments drop column if exists finished_at;

create or replace function public.due_laundry_charge_retries(p_now timestamptz default now())
returns table (order_id uuid, attempt integer)
language sql
stable
security definer
set search_path = public as $$
  with cfg as (
    select coalesce(public.laundry_payment_config()->'retry_after_hours', '[1,24,72]'::jsonb) as hours
  ),
  slots as (
    select (cfg.hours ->> n)::numeric as hours, n::integer as attempt
    from cfg
    cross join lateral generate_series(0, jsonb_array_length(cfg.hours) - 1) as n
  )
  select o.id, o.charge_retry_count
  from public.orders o
  join slots s on s.attempt = o.charge_retry_count
  where o.counted_at is not null
    and o.paid = false
    and o.payment_status = 'payment_needed'
    and o.payment_failed_at is not null
    and o.payment_failed_at <= p_now - make_interval(hours => s.hours::int);
$$;

create or replace function public.claim_due_laundry_retry(p_now timestamptz default now())
returns table (order_id uuid, attempt integer)
language sql
security definer
set search_path = public as $$
  update public.orders o
    set charge_retry_count = o.charge_retry_count + 1,
        charge_last_attempt_at = p_now
    where o.id = (
      select d.order_id
      from public.due_laundry_charge_retries(p_now) d
      limit 1
    )
      and o.paid = false
      and o.payment_status = 'payment_needed'
    returning o.id as order_id, o.charge_retry_count as attempt;
$$;

-- Paid is checked under the row lock. A fresh token is the only key that can
-- store a new PaymentIntent. A second caller inside two minutes is in_flight.

create or replace function public.claim_laundry_payment(p_order uuid, p_amount integer, p_bags integer)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  v orders%rowtype;
  existing public.payments%rowtype;
  new_id uuid;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  select * into v from orders where id = p_order for update;
  if not found then
    return jsonb_build_object('action', 'missing');
  end if;
  if v.paid is true or v.payment_status = 'charged' then
    return jsonb_build_object(
      'action', 'already_paid',
      'payment_intent_id', v.stripe_payment_intent_id
    );
  end if;

  select * into existing
  from payments
  where order_id = p_order
    and status in ('processing', 'succeeded')
  order by created_at desc
  limit 1;
  if found then
    return jsonb_build_object(
      'action', case when existing.status = 'succeeded' then 'already_paid' else 'in_flight' end,
      'payment_id', existing.id,
      'payment_intent_id', existing.stripe_payment_intent_id,
      'bag_count', existing.bag_count
    );
  end if;

  insert into payments (order_id, status, amount_cents, bag_count)
  values (p_order, 'processing', p_amount, p_bags)
  returning id into new_id;

  return jsonb_build_object('action', 'claimed', 'payment_id', new_id);
end;
$$;

revoke all on function public.due_laundry_charge_retries(timestamptz) from public, anon, authenticated;
grant execute on function public.due_laundry_charge_retries(timestamptz) to service_role;
revoke all on function public.claim_due_laundry_retry(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_due_laundry_retry(timestamptz) to service_role;
revoke all on function public.claim_laundry_payment(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_laundry_payment(uuid, integer, integer) to service_role;
