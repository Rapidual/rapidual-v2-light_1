-- Manual rollback for 0027_requeue_mismatch_reopen. Not applied by Supabase.
-- Restores the 0013 mismatch functions and drops seen_count and last_seen.
-- Leaves private.backend_errors and record_backend_error in place.

drop function if exists public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text, uuid);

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
    expected_amount_cents, amount_cents, amount_received_cents, currency, stripe_customer_id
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
    nullif(left(btrim(coalesce(p_stripe_customer_id, '')), 255), '')
  )
  on conflict (stripe_event_id) where stripe_event_id is not null do nothing
  returning id into v_id;

  if v_id is null then
    if exists (select 1 from private.backend_errors where stripe_event_id = v_event) then
      return jsonb_build_object('recorded', true, 'duplicate', true);
    end if;
    return jsonb_build_object('recorded', false, 'duplicate', false);
  end if;
  return jsonb_build_object('recorded', true, 'duplicate', false);
end;
$$;

revoke all on function public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text)
  to service_role;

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
  return found;
end;
$$;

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

  -- Stop the alert. The original mismatch row is what check-backend-errors sees.
  update private.backend_errors
    set acknowledged_at = now()
    where stripe_event_id = v_id
      and acknowledged_at is null;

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

-- CREATE OR REPLACE keeps the 0027 comments. The restored bodies are 0013's.
comment on function public.complete_stripe_event(text, uuid, text) is null;
comment on function public.requeue_stripe_event(text, text) is null;

alter table private.backend_errors drop column if exists seen_count;
alter table private.backend_errors drop column if exists last_seen;
alter table private.backend_errors drop column if exists first_message;
alter table private.backend_errors drop column if exists first_kind;
alter table private.backend_errors drop column if exists first_expected_amount_cents;
alter table private.backend_errors drop column if exists first_amount_cents;
alter table private.backend_errors drop column if exists first_amount_received_cents;
alter table private.backend_errors drop column if exists last_message;
alter table private.backend_errors drop column if exists last_kind;
alter table private.backend_errors drop column if exists last_expected_amount_cents;
alter table private.backend_errors drop column if exists last_amount_cents;
alter table private.backend_errors drop column if exists last_amount_received_cents;
