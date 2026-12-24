-- Build 7 follow-ups for the laundry ledger.
-- 0018 is #36, 0023 is reserved for Shop, and 0024 is #37. This is 0025.
--
-- PB-6. A processing payment that already has a PaymentIntent can miss its
-- webhook. sweep-stuck-laundry-charges runs every five minutes and asks
-- stripe-retry-laundry to retrieve that PaymentIntent and settle it through
-- settle_bag_charge. The claim takes pg_try_advisory_lock(4815162343) and a
-- lease, so two ticks cannot take the same row. A queue failure is written
-- to private.backend_errors and then raised, so cron shows the failure.
--
-- PB-4. requires_action is authentication_required on the order, not
-- payment_needed. The payment row stays processing on the same intent.
--
-- Rollback: supabase/rollbacks/0025_laundry_charge_followups.sql

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in (
    'unpaid', 'none', 'method_saved', 'charging', 'processing',
    'authentication_required', 'payment_needed', 'charged', 'paid',
    'failed', 'canceled'
  ));

comment on column public.orders.payment_status is
  'Owner-readable laundry payment signal, keyed by orders.id. New success writes paid. charged remains valid for rows settled earlier. The orders_protect_payment trigger rejects authenticated and anon updates, including the owner, a driver, and WashHQ.';

alter table public.payments
  add column if not exists sweep_leased_until timestamptz;

alter table public.payments
  add column if not exists authentication_expires_at timestamptz;

alter table public.payments
  add column if not exists confirm_claim_nonce uuid;

comment on column public.payments.confirm_claim_nonce is
  'Nonce for the latest owner 3DS confirm lease. A new claim replaces it so Stripe does not replay the previous confirm.';

comment on column public.payments.sweep_leased_until is
  'Short claim lease so two sweepers cannot settle the same PaymentIntent. It is not renewed for a 3DS hold.';

comment on column public.payments.authentication_expires_at is
  'Set once when a 3DS hold starts. Later marks do not move it. After it passes, one sweep cancels the intent.';

alter table private.laundry_retry
  add column if not exists sweep_request_id bigint,
  add column if not exists sweep_requested_at timestamptz;

-- Bank verification. The payment stays processing so a later webhook or sweep
-- can still settle this intent. A new claim is not opened.
create or replace function public.mark_laundry_authentication_required(
  p_order uuid,
  p_intent text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  p public.payments%rowtype;
  n integer;
  v_hours integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_intent is null or pg_catalog.btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.paid is true or v.payment_status in ('charged', 'paid') then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'already_paid');
  end if;
  if v.stripe_payment_intent_id is not null and v.stripe_payment_intent_id is distinct from p_intent then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
  end if;

  select * into p
  from public.payments
  where order_id = p_order
    and status = 'processing'
    and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent)
  order by created_at desc
  limit 1
  for update;

  if p.id is null then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'no_live_payment');
  end if;

  v_hours := coalesce(nullif(public.laundry_payment_config()->>'authentication_hold_hours', '')::integer, 6);
  if v_hours < 1 then
    v_hours := 6;
  end if;

  update public.payments
    set stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent),
        failure_reason = 'authentication_required',
        authentication_expires_at = coalesce(
          authentication_expires_at,
          pg_catalog.now() + (v_hours * interval '1 hour')
        )
    where id = p.id
      and status = 'processing'
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);
  get diagnostics n = row_count;
  if n <> 1 then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'no_live_payment');
  end if;

  update public.orders
    set payment_status = 'authentication_required',
        stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent)
    where id = p_order
      and paid is not true
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return pg_catalog.jsonb_build_object('applied', true, 'payment_id', p.id, 'reason', 'authentication_required');
end;
$$;

-- Rows whose webhook should already have arrived. A lock miss returns
-- acquired false and does not lease anything.
create or replace function public.claim_stuck_laundry_payments(p_now timestamptz default pg_catalog.now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  if not pg_catalog.pg_try_advisory_lock(4815162343) then
    return pg_catalog.jsonb_build_object('acquired', false, 'rows', '[]'::jsonb);
  end if;

  begin
    with due as (
      select p.id
      from public.payments p
      join public.orders o on o.id = p.order_id
      where p.status = 'processing'
        and o.paid is not true
        and p.created_at <= p_now - interval '15 minutes'
        and (p.sweep_leased_until is null or p.sweep_leased_until <= p_now)
        and (
          p.failure_reason is distinct from 'authentication_required'
          or p.authentication_expires_at is null
          or p.authentication_expires_at <= p_now
        )
      order by p.created_at
      limit 20
      for update of p skip locked
    ),
    leased as (
      update public.payments p
        set sweep_leased_until = p_now + interval '10 minutes'
        where p.id in (select due.id from due)
        returning p.order_id, p.id as payment_id, p.stripe_payment_intent_id as intent_id
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'order_id', leased.order_id,
      'payment_id', leased.payment_id,
      'intent_id', leased.intent_id
    )), '[]'::jsonb)
    into v_rows
    from leased;

    select v_rows || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'order_id', o.id,
      'payment_id', null,
      'intent_id', null
    )), '[]'::jsonb)
    into v_rows
    from public.orders o
    where o.payment_status = 'charging'
      and o.paid is not true
      and coalesce(o.counted_at, o.created_at) <= p_now - interval '15 minutes'
      and not exists (
        select 1 from public.payments p
        where p.order_id = o.id and p.status = 'processing'
      );

    perform pg_catalog.pg_advisory_unlock(4815162343);
    return pg_catalog.jsonb_build_object('acquired', true, 'rows', v_rows);
  exception
    when others then
      perform pg_catalog.pg_advisory_unlock(4815162343);
      raise;
  end;
end;
$$;

-- Closes a stuck processing row. A 3DS window that has passed and a never-tried
-- intent both land on payment_needed with payment_failed_at set.
create or replace function public.release_stuck_laundry_payment(
  p_order uuid,
  p_payment uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  select * into v from public.orders where id = p_order for update;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.paid is true then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'already_paid');
  end if;
  if p_payment is not null then
    update public.payments
      set status = 'canceled',
          failure_reason = pg_catalog.left(coalesce(p_reason, 'stuck'), 200),
          finished_at = pg_catalog.now(),
          sweep_leased_until = null
      where id = p_payment
        and order_id = p_order
        and status = 'processing';
  end if;
  update public.orders
    set payment_status = 'payment_needed',
        payment_failed_at = coalesce(payment_failed_at, pg_catalog.now()),
        paid = false
    where id = p_order
      and paid is not true;
  return pg_catalog.jsonb_build_object('applied', true);
end;
$$;

-- Queues the sweep. A failed post is written and the function returns, so the
-- log commits. The next tick reads net._http_response and records one row for
-- a non-2xx or a timeout. It does not raise, and it does not insert again
-- while that row is still unacknowledged.
create or replace function public.wake_laundry_payment_sweep()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
  v_prev bigint;
  v_requested timestamptz;
  v_status integer;
  v_timed_out boolean;
  v_http_error text;
  v_state text;
  v_msg text;
begin
  select d.function_url, d.secret, d.sweep_request_id, d.sweep_requested_at
    into v_url, v_secret, v_prev, v_requested
  from private.laundry_retry d
  where d.id = 1;

  if v_url is null or pg_catalog.btrim(v_url) = '' or v_secret is null or pg_catalog.btrim(v_secret) = '' then
    return 0;
  end if;

  if v_prev is not null then
    select r.status_code, r.timed_out, r.error_msg
      into v_status, v_timed_out, v_http_error
    from net._http_response r
    where r.id = v_prev
    order by r.created desc
    limit 1;
    if found then
      if coalesce(v_timed_out, false)
         or v_status is null
         or v_status < 200
         or v_status >= 300 then
        perform public.note_laundry_sweep_failure(
          pg_catalog.left(coalesce(nullif(pg_catalog.btrim(v_http_error), ''), 'sweep HTTP ' || coalesce(v_status::text, 'timeout')), 500),
          null
        );
      end if;
      update private.laundry_retry
        set sweep_request_id = null, sweep_requested_at = null
        where id = 1;
    elsif v_requested is not null and v_requested <= pg_catalog.now() - interval '2 minutes' then
      perform public.note_laundry_sweep_failure('sweep HTTP timeout', null);
      update private.laundry_retry
        set sweep_request_id = null, sweep_requested_at = null
        where id = 1;
    else
      return 0;
    end if;
  end if;

  begin
    select net.http_post(
      url := v_url,
      body := pg_catalog.jsonb_build_object('sweepStuck', true),
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'x-retry-secret', v_secret
      ),
      timeout_milliseconds := 5000
    )
    into v_request_id;
    update private.laundry_retry
      set sweep_request_id = v_request_id, sweep_requested_at = pg_catalog.now()
      where id = 1;
    return 1;
  exception
    when others then
      v_state := sqlstate;
      v_msg := pg_catalog.left(sqlerrm, 500);
      perform public.note_laundry_sweep_failure(v_msg, v_state);
      return 0;
  end;
end;
$$;

create or replace function public.note_laundry_sweep_failure(p_message text, p_sqlstate text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open boolean;
begin
  select exists (
    select 1 from private.backend_errors
    where source = 'wake_laundry_payment_sweep'
      and acknowledged_at is null
  ) into v_open;
  if v_open then
    return;
  end if;
  perform public.record_backend_error(
    'wake_laundry_payment_sweep',
    pg_catalog.left(coalesce(p_message, 'sweep failed'), 500),
    nullif(pg_catalog.left(coalesce(p_sqlstate, ''), 16), ''),
    '{}'::jsonb
  );
exception
  when others then
    raise warning 'could not record laundry sweep failure: %', sqlerrm;
end;
$$;

-- A succeeded PaymentIntent leaves authentication_required immediately.
-- The order becomes paid and the hold lease is cleared in this same transaction.
-- The webhook and the customer retry both call this. It does not store a client secret.
create or replace function public.finish_laundry_charge(p_order uuid, p_intent text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  n integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_intent is null or pg_catalog.btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.stripe_payment_intent_id is not null and v.stripe_payment_intent_id is distinct from p_intent then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
  end if;

  update public.payments
    set status = 'succeeded',
        failure_reason = null,
        authentication_expires_at = null,
        sweep_leased_until = null,
        finished_at = coalesce(finished_at, pg_catalog.now())
    where order_id = p_order
      and stripe_payment_intent_id = p_intent
      and status in ('processing', 'succeeded');
  get diagnostics n = row_count;

  update public.orders
    set paid = true,
        payment_status = 'paid',
        stripe_payment_intent_id = p_intent
    where id = p_order
      and (paid is not true or payment_status is distinct from 'paid')
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return pg_catalog.jsonb_build_object('applied', true, 'payments', n);
end;
$$;

-- Terminal failed and canceled signals. A retryable decline stays payment_needed
-- and does not call this. paid is finish_laundry_charge, which clears the hold
-- lease in the same transaction.
create or replace function public.apply_laundry_payment_signal(
  p_order uuid,
  p_intent text,
  p_signal text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  v_payment_status text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_signal is null or p_signal not in ('failed', 'canceled') then
    raise exception 'invalid laundry payment signal' using errcode = '22023';
  end if;
  if p_intent is null or pg_catalog.btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.paid is true or v.payment_status in ('charged', 'paid') then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'already_paid');
  end if;
  if v.stripe_payment_intent_id is not null and v.stripe_payment_intent_id is distinct from p_intent then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
  end if;

  v_payment_status := case when p_signal = 'canceled' then 'canceled' else 'failed' end;

  update public.payments
    set status = v_payment_status,
        authentication_expires_at = null,
        sweep_leased_until = null,
        finished_at = coalesce(finished_at, pg_catalog.now())
    where order_id = p_order
      and stripe_payment_intent_id = p_intent
      and status = 'processing';

  update public.orders
    set paid = false,
        payment_status = v_payment_status,
        stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent)
    where id = p_order
      and paid is not true
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return pg_catalog.jsonb_build_object('applied', true, 'payment_status', v_payment_status);
end;
$$;

-- One owner retry holds the existing sweep lease for two minutes so a second
-- tap does not confirm the same PaymentIntent again. The intent is not replaced.
create or replace function public.claim_laundry_3ds_confirm(p_order uuid, p_intent text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nonce uuid := gen_random_uuid();
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  update public.payments
    set sweep_leased_until = pg_catalog.now() + interval '2 minutes',
        confirm_claim_nonce = v_nonce
    where order_id = p_order
      and stripe_payment_intent_id = p_intent
      and status = 'processing'
      and (sweep_leased_until is null or sweep_leased_until <= pg_catalog.now())
    returning confirm_claim_nonce into v_nonce;
  return v_nonce::text;
end;
$$;

revoke all on function public.mark_laundry_authentication_required(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_laundry_3ds_confirm(uuid, text) from public, anon, authenticated;
revoke all on function public.finish_laundry_charge(uuid, text) from public, anon, authenticated;
revoke all on function public.apply_laundry_payment_signal(uuid, text, text) from public, anon, authenticated;
revoke all on function public.claim_stuck_laundry_payments(timestamptz) from public, anon, authenticated;
revoke all on function public.release_stuck_laundry_payment(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.wake_laundry_payment_sweep() from public, anon, authenticated;
revoke all on function public.note_laundry_sweep_failure(text, text) from public, anon, authenticated;
grant execute on function public.mark_laundry_authentication_required(uuid, text) to service_role;
grant execute on function public.claim_laundry_3ds_confirm(uuid, text) to service_role;
grant execute on function public.finish_laundry_charge(uuid, text) to service_role;
grant execute on function public.apply_laundry_payment_signal(uuid, text, text) to service_role;
grant execute on function public.claim_stuck_laundry_payments(timestamptz) to service_role;
grant execute on function public.release_stuck_laundry_payment(uuid, uuid, text) to service_role;
grant execute on function public.wake_laundry_payment_sweep() to service_role;

create or replace function public.booking_blocked_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((public.laundry_payment_config()->>'block_booking_when_unpaid')::boolean, true)
    and exists (
      select 1 from public.orders o
      where o.user_id = p_user
        and o.counted_at is not null
        and o.paid = false
        and o.payment_status in ('payment_needed', 'failed', 'charging', 'authentication_required')
    );
$$;

create or replace function public.account_deletion_block_reason(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    return 'We''ll finish returning your bags first';
  end if;

  if exists (
    select 1 from public.orders
    where user_id = p_user
      and (
        stage::text not in ('delivered', 'canceled')
        or (
          stage::text = 'delivered'
          and paid is distinct from true
          and payment_status in (
            'unpaid', 'method_saved', 'charging', 'failed', 'payment_needed', 'authentication_required'
          )
        )
      )
  ) or exists (
    select 1 from public.retail_orders
    where user_id = p_user
      and status not in ('delivered', 'canceled')
  ) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$$;

revoke all on function public.booking_blocked_for(uuid) from public, anon;
grant execute on function public.booking_blocked_for(uuid) to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('sweep-stuck-laundry-charges');
    exception when others then
      null;
    end;
    perform cron.schedule(
      'sweep-stuck-laundry-charges',
      '*/5 * * * *',
      'select public.wake_laundry_payment_sweep()'
    );
  end if;
end $$;
