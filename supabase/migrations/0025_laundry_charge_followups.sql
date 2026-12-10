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
    'unpaid', 'method_saved', 'charging', 'charged', 'failed',
    'payment_needed', 'authentication_required'
  ));

alter table public.payments
  add column if not exists sweep_leased_until timestamptz;

comment on column public.payments.sweep_leased_until is
  'Lease taken by claim_stuck_laundry_payments so two sweepers cannot settle the same PaymentIntent.';

-- Bank verification. The payment stays processing so a later webhook or sweep
-- can still settle this intent. A new claim is not opened.
create or replace function public.mark_laundry_authentication_required(
  p_order uuid,
  p_intent text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.orders%rowtype;
  p public.payments%rowtype;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_intent is null or btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.paid is true or v.payment_status = 'charged' then
    return jsonb_build_object('applied', false, 'reason', 'already_paid');
  end if;
  if v.stripe_payment_intent_id is not null and v.stripe_payment_intent_id is distinct from p_intent then
    return jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
  end if;

  select * into p
  from public.payments
  where order_id = p_order
    and status = 'processing'
    and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent)
  order by created_at desc
  limit 1
  for update;

  if p.id is not null and p.stripe_payment_intent_id is null then
    update public.payments
      set stripe_payment_intent_id = p_intent,
          failure_reason = 'authentication_required',
          sweep_leased_until = now() + interval '6 hours'
      where id = p.id
        and status = 'processing'
        and stripe_payment_intent_id is null;
  elsif p.id is not null then
    update public.payments
      set failure_reason = 'authentication_required',
          sweep_leased_until = now() + interval '6 hours'
      where id = p.id
        and status = 'processing'
        and stripe_payment_intent_id = p_intent;
  end if;

  update public.orders
    set payment_status = 'authentication_required',
        stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent)
    where id = p_order
      and paid is not true
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return jsonb_build_object('applied', true, 'payment_id', p.id, 'reason', 'authentication_required');
end;
$$;

-- Rows whose webhook should already have arrived. A lock miss returns
-- acquired false and does not lease anything.
create or replace function public.claim_stuck_laundry_payments(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb := '[]'::jsonb;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  if not pg_try_advisory_lock(4815162343) then
    return jsonb_build_object('acquired', false, 'rows', '[]'::jsonb);
  end if;

  begin
    with due as (
      select p.id
      from public.payments p
      where p.status = 'processing'
        and p.stripe_payment_intent_id is not null
        and p.created_at <= p_now - interval '5 minutes'
        and (p.sweep_leased_until is null or p.sweep_leased_until <= p_now)
      order by p.created_at
      limit 20
      for update skip locked
    ),
    leased as (
      update public.payments p
        set sweep_leased_until = p_now + interval '10 minutes'
        where p.id in (select id from due)
        returning p.order_id, p.id as payment_id, p.stripe_payment_intent_id as intent_id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'order_id', leased.order_id,
      'payment_id', leased.payment_id,
      'intent_id', leased.intent_id
    )), '[]'::jsonb)
    into v_rows
    from leased;

    perform pg_advisory_unlock(4815162343);
    return jsonb_build_object('acquired', true, 'rows', v_rows);
  exception
    when others then
      perform pg_advisory_unlock(4815162343);
      raise;
  end;
end;
$$;

-- Queues the sweep on the same function the retry cron already calls.
-- A missing net.http_post is recorded and then raised.
create or replace function public.wake_laundry_payment_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
  v_state text;
  v_msg text;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.laundry_retry d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return 0;
  end if;

  begin
    select net.http_post(
      url := v_url,
      body := jsonb_build_object('sweepStuck', true),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-retry-secret', v_secret
      ),
      timeout_milliseconds := 5000
    )
    into v_request_id;
    return 1;
  exception
    when others then
      v_state := sqlstate;
      v_msg := left(sqlerrm, 500);
      begin
        perform public.record_backend_error(
          'wake_laundry_payment_sweep', v_msg, v_state, '{}'::jsonb
        );
      exception
        when others then
          raise warning 'could not record laundry sweep failure: %', sqlerrm;
      end;
      raise exception '%', v_msg using errcode = v_state;
  end;
end;
$$;

revoke all on function public.mark_laundry_authentication_required(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_stuck_laundry_payments(timestamptz) from public, anon, authenticated;
revoke all on function public.wake_laundry_payment_sweep() from public, anon, authenticated;
grant execute on function public.mark_laundry_authentication_required(uuid, text) to service_role;
grant execute on function public.claim_stuck_laundry_payments(timestamptz) to service_role;
grant execute on function public.wake_laundry_payment_sweep() to service_role;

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
