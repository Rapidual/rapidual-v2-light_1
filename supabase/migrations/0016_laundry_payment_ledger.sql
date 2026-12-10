-- B-155. A claimed payments row was left 'processing' on most early exits, so
-- the unique live-charge index blocked every later recount. 0009 and 0012 are
-- already applied; this migration only adds the ledger.
--
-- 0013 (PR #31) owns private.backend_errors and record_backend_error.
-- This file only keeps a guard: the same pinned columns, and the same
-- function body 0013 installs. It does not add columns and it does not
-- schedule the unacknowledged-row cron. Do not store secrets, headers,
-- or card numbers.
--
-- Ordering: 0013, 0014, and 0015 are reserved and are not in this branch.
-- Apply those first when they exist. This file does not depend on their
-- objects beyond the shared error table.
--
-- Rollback: supabase/rollbacks/0016_laundry_payment_ledger.sql

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.backend_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,
  sqlstate text,
  message text not null,
  context jsonb not null default '{}'::jsonb,
  acknowledged_at timestamptz
);

alter table private.backend_errors add column if not exists sqlstate text;
alter table private.backend_errors add column if not exists context jsonb not null default '{}'::jsonb;
alter table private.backend_errors add column if not exists acknowledged_at timestamptz;

alter table private.backend_errors enable row level security;
revoke all on table private.backend_errors from public, anon, authenticated;

comment on table private.backend_errors is
  'Caught failures an operator must see. 0013 owns the table and the unacknowledged-row cron. message is sqlerrm or a function error. Do not store secrets or request headers.';

create index if not exists backend_errors_unacked_idx
  on private.backend_errors (id)
  where acknowledged_at is null;

-- Same helper and function body as 0013. CREATE OR REPLACE so either
-- migration can land first and the result is one function.
create or replace function private.redact_sensitive(p_text text)
returns text
language sql
immutable
as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            coalesce(p_text, ''),
            '(sk|rk)_(test|live)_[A-Za-z0-9]+',
            '[redacted]',
            'gi'
          ),
          'whsec_[A-Za-z0-9]+',
          '[redacted]',
          'gi'
        ),
        'pi_[A-Za-z0-9]+_secret_[A-Za-z0-9]+',
        '[redacted]',
        'gi'
      ),
      '[0-9]{13,19}',
      '[redacted]',
      'g'
    ),
    500
  );
$$;

revoke all on function private.redact_sensitive(text) from public, anon, authenticated, service_role;

-- Same signature as 0013: (source, message, sqlstate, context) returns bigint.
create or replace function public.record_backend_error(
  p_source text,
  p_message text,
  p_sqlstate text default null,
  p_context jsonb default '{}'::jsonb
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
  v_context jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;
  if p_source is null or btrim(p_source) = '' or p_message is null or btrim(p_message) = '' then
    raise exception 'source and message are required' using errcode = '22023';
  end if;

  if p_context is not null and jsonb_typeof(p_context) = 'object' then
    for v_key, v_val in select * from jsonb_each(p_context)
    loop
      if lower(v_key) in (
        'secret', 'password', 'authorization', 'apikey', 'api_key', 'stripe-signature',
        'client_secret', 'clientsecret', 'cvc', 'cvv', 'pan', 'card_number', 'card',
        'payment_method', 'stripe_signature'
      ) then
        continue;
      end if;
      if jsonb_typeof(v_val) = 'string' then
        v_context := v_context || jsonb_build_object(left(v_key, 80), to_jsonb(private.redact_sensitive(v_val #>> '{}')));
      elsif jsonb_typeof(v_val) in ('number', 'boolean') then
        v_context := v_context || jsonb_build_object(left(v_key, 80), v_val);
      end if;
    end loop;
  end if;

  insert into private.backend_errors (source, sqlstate, message, context)
  values (
    left(btrim(p_source), 200),
    nullif(left(coalesce(p_sqlstate, ''), 16), ''),
    left(private.redact_sensitive(p_message), 500),
    v_context
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_backend_error(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_backend_error(text, text, text, jsonb) to service_role;

-- ── Payment state machine ──────────────────────────────────
alter table public.payments
  add column if not exists failure_reason text,
  add column if not exists finished_at timestamptz;

comment on column public.payments.failure_reason is
  'Why a processing row left that state, or why a create is still retryable. No secrets or card data.';

create or replace function public.payments_enforce_transition()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    if old.status = 'processing' and new.status in ('succeeded', 'failed', 'canceled') then
      null;
    elsif old.status in ('failed', 'canceled')
      and new.status = 'succeeded'
      and old.stripe_payment_intent_id is not null
      and new.stripe_payment_intent_id is not distinct from old.stripe_payment_intent_id then
      null;
    else
      raise exception 'illegal laundry payment transition from % to %', old.status, new.status
        using errcode = '23514';
    end if;
    if new.finished_at is null then
      new.finished_at := now();
    end if;
  end if;
  if old.stripe_payment_intent_id is not null
     and new.stripe_payment_intent_id is distinct from old.stripe_payment_intent_id then
    raise exception 'payment intent is immutable once set'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists payments_enforce_transition on public.payments;
create trigger payments_enforce_transition
  before update on public.payments
  for each row execute procedure public.payments_enforce_transition();

-- processing → processing only stores a reason. Any other target must be terminal.
create or replace function public.transition_laundry_payment(
  p_payment uuid,
  p_status text,
  p_reason text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('processing', 'succeeded', 'failed', 'canceled') then
    raise exception 'invalid payment status' using errcode = '22023';
  end if;

  if p_status = 'processing' then
    update public.payments
      set failure_reason = left(coalesce(p_reason, ''), 200)
      where id = p_payment
        and status = 'processing';
    get diagnostics n = row_count;
    return n = 1;
  end if;

  update public.payments
    set status = p_status,
        failure_reason = left(coalesce(p_reason, ''), 200),
        finished_at = now()
    where id = p_payment
      and status = 'processing';
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- One locked write for the order and the payment. The order guard runs
-- before any payment write. A later write that does not apply raises, so
-- the payment row cannot commit for a settle that was not applied.
-- p_payment is the claim id stored on the PaymentIntent. A null-intent row
-- is updated only when that id matches. A failed or canceled row with the
-- same PaymentIntent can still move to succeeded.
drop function if exists public.settle_bag_charge(uuid, text, text);
create or replace function public.settle_bag_charge(
  p_order uuid,
  p_intent text,
  p_outcome text,
  p_payment uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.orders%rowtype;
  p public.payments%rowtype;
  n int;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('succeeded', 'failed', 'canceled') then
    raise exception 'invalid bag settlement' using errcode = '22023';
  end if;
  if p_intent is null or btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'missing');
  end if;

  select * into p
  from public.payments
  where order_id = p_order
    and stripe_payment_intent_id = p_intent
  for update;

  if p.id is null and p_payment is not null then
    p := null;
    select * into p
    from public.payments
    where id = p_payment
      and order_id = p_order
      and status = 'processing'
      and stripe_payment_intent_id is null
    for update;
  end if;

  if p_outcome = 'succeeded' then
    if v.stripe_payment_intent_id is not null
       and v.stripe_payment_intent_id is distinct from p_intent then
      return jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
    end if;
    if v.paid is true and v.stripe_payment_intent_id is distinct from p_intent then
      return jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
    end if;

    if v.paid is true
       and v.payment_status = 'charged'
       and v.stripe_payment_intent_id = p_intent
       and (p.id is null or p.status = 'succeeded') then
      return jsonb_build_object('applied', true, 'already_settled', true, 'reason', 'already_settled');
    end if;

    if p.id is not null and p.status = 'succeeded' and v.paid is true
       and v.stripe_payment_intent_id = p_intent then
      return jsonb_build_object('applied', true, 'already_settled', true, 'reason', 'already_settled');
    end if;

    if p.id is not null and p.status in ('failed', 'canceled')
       and p.stripe_payment_intent_id is distinct from p_intent then
      return jsonb_build_object('applied', false, 'reason', 'payment_intent_mismatch');
    end if;

    if p.id is not null and p.status in ('processing', 'failed', 'canceled') then
      update public.payments
        set status = 'succeeded',
            stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent),
            failure_reason = null,
            finished_at = now()
        where id = p.id
          and status = p.status
          and (
            stripe_payment_intent_id = p_intent
            or (status = 'processing' and stripe_payment_intent_id is null and id = p_payment)
          );
      get diagnostics n = row_count;
      if n <> 1 then
        raise exception 'laundry payment was not updated' using errcode = 'P0001';
      end if;
    elsif p.id is not null and p.status <> 'succeeded' then
      return jsonb_build_object('applied', false, 'reason', 'payment_not_processing');
    end if;

    update public.orders
      set paid = true,
          payment_status = 'charged',
          stripe_payment_intent_id = p_intent
      where id = p_order
        and paid is not true
        and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);
    get diagnostics n = row_count;
    if n <> 1 and not (v.paid is true and v.stripe_payment_intent_id = p_intent) then
      raise exception 'laundry order was not updated' using errcode = 'P0001';
    end if;

    select * into v from public.orders where id = p_order;
    return jsonb_build_object(
      'applied', true,
      'already_settled', false,
      'user_id', v.user_id,
      'bag_count', v.bag_count,
      'estimated_bag_count', v.estimated_bag_count,
      'amount_cents', v.amount_cents,
      'scheduled_for', v.scheduled_for,
      'stripe_payment_method_id', v.stripe_payment_method_id
    );
  end if;

  if p.id is not null and p.status = 'succeeded' then
    return jsonb_build_object('applied', false, 'reason', 'already_succeeded');
  end if;

  if p.id is not null and p.status = 'processing' then
    update public.payments
      set status = p_outcome,
          stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent),
          failure_reason = left(p_outcome, 200),
          finished_at = now()
      where id = p.id
        and status = 'processing'
        and (
          stripe_payment_intent_id = p_intent
          or (stripe_payment_intent_id is null and id = p_payment)
        );
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'laundry payment was not updated' using errcode = 'P0001';
    end if;
  end if;

  update public.orders
    set payment_status = 'payment_needed',
        payment_failed_at = coalesce(payment_failed_at, now()),
        paid = false,
        stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent)
    where id = p_order
      and paid is not true
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return jsonb_build_object('applied', true, 'already_settled', false, 'reason', p_outcome);
end;
$$;

-- Abandon an unattached claim before inserting another. A row that already
-- has a PaymentIntent stays processing until Stripe or the webhook settles it.
create or replace function public.claim_laundry_payment(p_order uuid, p_amount integer, p_bags integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.orders%rowtype;
  existing public.payments%rowtype;
  new_id uuid;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return jsonb_build_object('action', 'missing');
  end if;
  if v.paid is true or v.payment_status = 'charged' then
    return jsonb_build_object(
      'action', 'already_paid',
      'payment_intent_id', v.stripe_payment_intent_id
    );
  end if;

  update public.payments
    set status = 'canceled',
        failure_reason = 'abandoned_before_intent',
        finished_at = now()
    where order_id = p_order
      and status = 'processing'
      and stripe_payment_intent_id is null
      and created_at < now() - interval '2 minutes';

  select * into existing
  from public.payments
  where order_id = p_order
    and status in ('processing', 'succeeded')
  order by created_at desc
  limit 1
  for update;

  if found then
    return jsonb_build_object(
      'action', case when existing.status = 'succeeded' then 'already_paid' else 'in_flight' end,
      'payment_id', existing.id,
      'payment_intent_id', existing.stripe_payment_intent_id,
      'bag_count', existing.bag_count
    );
  end if;

  begin
    insert into public.payments (order_id, status, amount_cents, bag_count)
    values (p_order, 'processing', p_amount, p_bags)
    returning id into new_id;
  exception
    when unique_violation then
      select * into existing
      from public.payments
      where order_id = p_order
        and status in ('processing', 'succeeded')
      order by created_at desc
      limit 1;
      return jsonb_build_object(
        'action', case when existing.status = 'succeeded' then 'already_paid' else 'in_flight' end,
        'payment_id', existing.id,
        'payment_intent_id', existing.stripe_payment_intent_id,
        'bag_count', existing.bag_count
      );
  end;

  return jsonb_build_object('action', 'claimed', 'payment_id', new_id);
end;
$$;

-- The retry slot is a 15-minute lease. charge_retry_count advances only when
-- the edge function reports that it actually attempted the charge.
alter table public.orders
  add column if not exists laundry_retry_leased_until timestamptz;

comment on column public.orders.laundry_retry_leased_until is
  'Short lease taken by claim_due_laundry_retry. Cleared when the attempt is committed or released. Customers cannot write it.';

create or replace function public.protect_laundry_retry_lease()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.laundry_retry_leased_until := null;
    return new;
  end if;
  new.laundry_retry_leased_until := old.laundry_retry_leased_until;
  return new;
end;
$$;

drop trigger if exists orders_protect_laundry_retry_lease on public.orders;
create trigger orders_protect_laundry_retry_lease
  before insert or update on public.orders
  for each row execute procedure public.protect_laundry_retry_lease();

create or replace function public.due_laundry_charge_retries(p_now timestamptz default now())
returns table (order_id uuid, attempt integer)
language sql
stable
security definer
set search_path = public
as $$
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
    and o.payment_failed_at <= p_now - make_interval(hours => s.hours::int)
    and (o.laundry_retry_leased_until is null or o.laundry_retry_leased_until <= p_now);
$$;

-- The one-argument shape is what the pre-0016 edge function calls. It used
-- to advance charge_retry_count itself. Leaving that behavior in place with
-- the new function stalls the counter, because the old caller never commits
-- the attempt. Reject it instead.
create or replace function public.claim_due_laundry_retry(p_now timestamptz default now())
returns table (order_id uuid, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'claim_due_laundry_retry requires the caller to commit the attempt with commit_laundry_retry_attempt'
    using errcode = 'P0001';
end;
$$;

create or replace function public.claim_due_laundry_retry(p_now timestamptz, p_caller text)
returns table (order_id uuid, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_attempt integer;
begin
  if p_caller is distinct from 'commit-after-attempt' then
    raise exception 'claim_due_laundry_retry requires the caller to commit the attempt with commit_laundry_retry_attempt'
      using errcode = 'P0001';
  end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  select o.id, o.charge_retry_count
    into v_id, v_attempt
  from public.orders o
  where o.id in (
      select d.order_id from public.due_laundry_charge_retries(p_now) d
    )
    and o.paid = false
    and o.payment_status = 'payment_needed'
    and (o.laundry_retry_leased_until is null or o.laundry_retry_leased_until <= p_now)
  order by o.payment_failed_at, o.id
  for update skip locked
  limit 1;

  if v_id is null then
    return;
  end if;

  update public.orders
    set laundry_retry_leased_until = p_now + interval '15 minutes'
    where id = v_id
      and paid = false
      and payment_status = 'payment_needed'
      and (laundry_retry_leased_until is null or laundry_retry_leased_until <= p_now);
  if not found then
    return;
  end if;

  order_id := v_id;
  attempt := v_attempt;
  return next;
end;
$$;

create or replace function public.commit_laundry_retry_attempt(p_order uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  update public.orders
    set charge_retry_count = charge_retry_count + 1,
        charge_last_attempt_at = now(),
        laundry_retry_leased_until = null
    where id = p_order
      and laundry_retry_leased_until is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.release_laundry_retry_lease(p_order uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  update public.orders
    set laundry_retry_leased_until = null
    where id = p_order
      and laundry_retry_leased_until is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.transition_laundry_payment(uuid, text, text) from public, anon, authenticated;
revoke all on function public.settle_bag_charge(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.claim_due_laundry_retry(timestamptz, text) from public, anon, authenticated;
revoke all on function public.commit_laundry_retry_attempt(uuid) from public, anon, authenticated;
revoke all on function public.release_laundry_retry_lease(uuid) from public, anon, authenticated;
revoke all on function public.payments_enforce_transition() from public, anon, authenticated;
revoke all on function public.protect_laundry_retry_lease() from public, anon, authenticated;

grant execute on function public.transition_laundry_payment(uuid, text, text) to service_role;
grant execute on function public.settle_bag_charge(uuid, text, text, uuid) to service_role;
grant execute on function public.claim_due_laundry_retry(timestamptz, text) to service_role;
grant execute on function public.commit_laundry_retry_attempt(uuid) to service_role;
grant execute on function public.release_laundry_retry_lease(uuid) to service_role;
