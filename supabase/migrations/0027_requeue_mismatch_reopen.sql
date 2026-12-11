-- P31-6. requeue_stripe_event used to acknowledge the mismatch row before
-- Stripe delivered the event again. A second mismatch then hit
-- ON CONFLICT DO NOTHING and left that row acknowledged, so
-- check-backend-errors saw nothing. The same silence happened when Stripe
-- never redelivered.
--
-- Requeue no longer acknowledges the mismatch. A repeat mismatch clears
-- acknowledged_at and bumps seen_count and last_seen. complete_stripe_event
-- acknowledges the row only when the replay settles.
--
-- 0025 is PR #35 and 0026 is PR #42. This file is 0027 and merges after #42.
-- It only replaces functions created in 0013.
--
-- Rollback: supabase/rollbacks/0027_requeue_mismatch_reopen.sql

alter table private.backend_errors add column if not exists seen_count integer;
alter table private.backend_errors add column if not exists last_seen timestamptz;

update private.backend_errors set seen_count = 1 where seen_count is null;
update private.backend_errors set last_seen = at where last_seen is null;

alter table private.backend_errors alter column seen_count set default 1;
alter table private.backend_errors alter column seen_count set not null;
alter table private.backend_errors alter column last_seen set default now();
alter table private.backend_errors alter column last_seen set not null;

comment on column private.backend_errors.seen_count is
  'How many times this mismatch was recorded. A repeat increments it and clears acknowledged_at.';
comment on column private.backend_errors.last_seen is
  'When this mismatch was last recorded.';

-- A repeat of the same Stripe event reopens the row instead of leaving an
-- acknowledgement in place.
create or replace function public.record_stripe_mismatch(
  p_event_id text,
  p_event_type text,
  p_intent_id text,
  p_order_id text,
  p_kind text,
  p_reason text,
  p_expected_amount_cents integer,
  p_amount_cents integer,
  p_amount_received_cents integer,
  p_currency text,
  p_stripe_customer_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_reason text;
  v_kind text;
  v_id bigint;
  v_seen integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;

  v_event := left(btrim(coalesce(p_event_id, '')), 255);
  if v_event = '' then
    raise exception 'stripe event id is required' using errcode = '22023';
  end if;

  v_kind := lower(left(btrim(coalesce(p_kind, '')), 32));
  if v_kind not in ('bags', 'tip', 'cart', 'setup', 'unknown') then
    v_kind := 'unknown';
  end if;
  v_reason := left(btrim(private.redact_sensitive(coalesce(p_reason, ''))), 500);
  if v_reason = '' then
    v_reason := 'Charge rejected';
  end if;

  insert into private.backend_errors (
    source, message, context, stripe_event_id, event_type, intent_id, order_id, kind,
    expected_amount_cents, amount_cents, amount_received_cents, currency, stripe_customer_id,
    seen_count, last_seen
  )
  values (
    'stripe-webhook',
    v_reason,
    jsonb_strip_nulls(jsonb_build_object(
      'alert', 'stripe_mismatch',
      'stripe_event_id', v_event,
      'event_type', left(btrim(coalesce(p_event_type, '')), 120),
      'intent_id', nullif(left(btrim(coalesce(p_intent_id, '')), 255), ''),
      'order_id', nullif(left(btrim(coalesce(p_order_id, '')), 80), ''),
      'kind', v_kind,
      'expected_amount_cents', p_expected_amount_cents,
      'amount_cents', p_amount_cents,
      'amount_received_cents', p_amount_received_cents,
      'currency', nullif(left(lower(btrim(coalesce(p_currency, ''))), 8), ''),
      'stripe_customer_id', nullif(left(btrim(coalesce(p_stripe_customer_id, '')), 255), '')
    )),
    v_event,
    nullif(left(btrim(coalesce(p_event_type, '')), 120), ''),
    nullif(left(btrim(coalesce(p_intent_id, '')), 255), ''),
    nullif(left(btrim(coalesce(p_order_id, '')), 80), ''),
    v_kind,
    p_expected_amount_cents,
    p_amount_cents,
    p_amount_received_cents,
    nullif(left(lower(btrim(coalesce(p_currency, ''))), 8), ''),
    nullif(left(btrim(coalesce(p_stripe_customer_id, '')), 255), ''),
    1,
    now()
  )
  on conflict (stripe_event_id) where stripe_event_id is not null do update
  set acknowledged_at = null,
      seen_count = private.backend_errors.seen_count + 1,
      last_seen = now(),
      message = excluded.message,
      context = excluded.context,
      event_type = excluded.event_type,
      intent_id = excluded.intent_id,
      order_id = excluded.order_id,
      kind = excluded.kind,
      expected_amount_cents = excluded.expected_amount_cents,
      amount_cents = excluded.amount_cents,
      amount_received_cents = excluded.amount_received_cents,
      currency = excluded.currency,
      stripe_customer_id = excluded.stripe_customer_id
  returning id, seen_count into v_id, v_seen;

  if v_seen > 1 then
    return jsonb_build_object('recorded', true, 'duplicate', true);
  end if;
  return jsonb_build_object('recorded', true, 'duplicate', false);
end;
$$;

revoke all on function public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text)
  to service_role;

-- A settled or ignored replay is the only path that acknowledges the mismatch.
create or replace function public.complete_stripe_event(
  p_id text,
  p_lease uuid,
  p_outcome text default 'settled'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;

  if p_outcome = 'mismatch' then
    if not exists (
      select 1 from private.backend_errors e
      where e.stripe_event_id = p_id and e.source = 'stripe-webhook'
    ) then
      return false;
    end if;
    update public.stripe_events
      set status = 'mismatch', updated_at = now()
      where id = p_id and lease = p_lease and status = 'processing';
    return found;
  end if;

  if p_outcome is not null and p_outcome not in ('settled', 'ignored') then
    return false;
  end if;

  update public.stripe_events
    set status = 'processed', updated_at = now()
    where id = p_id and lease = p_lease and status = 'processing';
  if not found then
    return false;
  end if;

  update private.backend_errors
    set acknowledged_at = now()
    where stripe_event_id = p_id
      and source = 'stripe-webhook'
      and acknowledged_at is null;
  return true;
end;
$$;

revoke all on function public.complete_stripe_event(text, uuid, text) from public, anon, authenticated;
grant execute on function public.complete_stripe_event(text, uuid, text) to service_role;

-- Sets a mismatch event back to failed so the next Stripe delivery can claim
-- it. The mismatch row stays open. The audit row is acknowledged so the
-- operator note itself does not page.
create or replace function public.requeue_stripe_event(p_event_id text, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_actor text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  v_id := left(btrim(coalesce(p_event_id, '')), 255);
  v_actor := left(btrim(private.redact_sensitive(coalesce(p_actor, ''))), 200);
  if v_id = '' or v_actor = '' then
    raise exception 'event id and actor are required' using errcode = '22023';
  end if;

  update public.stripe_events
    set status = 'failed', updated_at = now()
    where id = v_id and status = 'mismatch';
  if not found then
    return false;
  end if;

  insert into private.backend_errors (source, message, context, acknowledged_at)
  values (
    'requeue_stripe_event',
    'mismatch requeued',
    jsonb_build_object('stripe_event_id', v_id, 'actor', v_actor),
    now()
  );
  return true;
end;
$$;

revoke all on function public.requeue_stripe_event(text, text) from public, anon, authenticated;
grant execute on function public.requeue_stripe_event(text, text) to service_role;
