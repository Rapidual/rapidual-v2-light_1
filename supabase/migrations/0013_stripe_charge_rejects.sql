-- A payment_intent.succeeded or setup_intent.succeeded that we refuse used to
-- return ok:false with no retry. The gate then marked stripe_events processed
-- and the webhook returned 200, so the reason was gone and Stripe stopped.
-- The order was already left unpaid. That part is unchanged.
--
-- The mismatch is now one private.backend_errors row, unique on the Stripe
-- event id. complete_stripe_event(..., 'mismatch') sets stripe_events.status
-- to mismatch, not processed, and only after that row is committed. A later
-- delivery of the same id is a duplicate: no second row, no second alert.
-- If the insert fails, the lease is released and the webhook returns 500.
--
-- check-backend-errors runs every 5 minutes and RAISES while any row has
-- acknowledged_at null. That failed cron run is the alert. The command text
-- is only the function call.
--
-- Final state of a recorded mismatch: stripe_events.status = 'mismatch',
-- HTTP 200, order unpaid. It is not 'processed' and it is not left
-- 'processing'. Acknowledge the backend_errors row after the PaymentIntent
-- is refunded or reconciled.
--
-- Deploy this migration before the stripe-webhook that passes p_outcome.
-- A two-argument complete_stripe_event still marks a settlement processed.
--
-- Rollback: supabase/rollbacks/0013_stripe_charge_rejects.sql

alter table public.stripe_events drop constraint if exists stripe_events_status_check;
alter table public.stripe_events add constraint stripe_events_status_check
  check (status in ('processing', 'processed', 'failed', 'mismatch'));

-- 0013 is the only migration that owns this table and record_backend_error.
-- 0016 and 0017 only keep no-op guards. Every statement below is safe when
-- the table, index, policy, or function already exists.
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

-- Mismatch detail. Nullable so a general caught error does not need them.
alter table private.backend_errors add column if not exists stripe_event_id text;
alter table private.backend_errors add column if not exists event_type text;
alter table private.backend_errors add column if not exists intent_id text;
alter table private.backend_errors add column if not exists order_id text;
alter table private.backend_errors add column if not exists kind text;
alter table private.backend_errors add column if not exists expected_amount_cents integer;
alter table private.backend_errors add column if not exists amount_cents integer;
alter table private.backend_errors add column if not exists amount_received_cents integer;
alter table private.backend_errors add column if not exists currency text;
alter table private.backend_errors add column if not exists stripe_customer_id text;

create unique index if not exists backend_errors_stripe_event_uidx
  on private.backend_errors (stripe_event_id)
  where stripe_event_id is not null;

create index if not exists backend_errors_unacked_idx
  on private.backend_errors (id)
  where acknowledged_at is null;

comment on table private.backend_errors is
  'Caught failures an operator must see. 0013 owns the table and the unacknowledged-row cron. message is sqlerrm or a function error. Do not store secrets or request headers.';

alter table private.backend_errors enable row level security;
revoke all on table private.backend_errors from public, anon, authenticated;
grant select, insert, update, delete on table private.backend_errors to service_role;
grant usage on schema private to service_role;

-- Drop then create so 0013 can be applied again. CREATE POLICY IF NOT EXISTS
-- is not available on this Postgres.
drop policy if exists backend_errors_service_role on private.backend_errors;
create policy backend_errors_service_role
  on private.backend_errors
  for all
  to service_role
  using (true)
  with check (true);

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

-- Same signature as 0016 and 0017: (source, message, sqlstate, context) returns bigint.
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

-- Re-running 0013 after 0027 must not put these functions back.
-- seen_count means 0027 owns record_stripe_mismatch, complete_stripe_event,
-- and requeue_stripe_event.
do $apply_record_stripe_mismatch$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'private' and table_name = 'backend_errors' and column_name = 'seen_count'
  ) then
    return;
  end if;
  execute $sql$
-- First insert wins. A replay returns duplicate and does not write another alert.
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

  $sql$;
end
$apply_record_stripe_mismatch$;


-- A recorded mismatch is terminal, same as processed: a redelivery does not run again.
create or replace function public.claim_stripe_event(p_id text, p_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lease uuid := gen_random_uuid();
  v_inserted text;
  v_row public.stripe_events%rowtype;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  if p_id is null or btrim(p_id) = '' or p_type is null or btrim(p_type) = '' then
    raise exception 'stripe event id and type are required' using errcode = '22023';
  end if;

  insert into public.stripe_events (id, event_type, status, lease)
  values (p_id, p_type, 'processing', v_lease)
  on conflict (id) do nothing
  returning id into v_inserted;

  if v_inserted is not null then
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  select * into v_row
  from public.stripe_events
  where id = p_id
  for update;

  if not found then
    insert into public.stripe_events (id, event_type, status, lease)
    values (p_id, p_type, 'processing', v_lease);
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  if v_row.status in ('processed', 'mismatch') then
    return jsonb_build_object('outcome', 'duplicate', 'lease', null);
  end if;

  if v_row.status = 'failed'
     or (v_row.status = 'processing' and v_row.updated_at < now() - interval '2 minutes')
  then
    update public.stripe_events
      set status = 'processing',
          lease = v_lease,
          event_type = p_type,
          updated_at = now()
      where id = p_id
        and lease = v_row.lease
        and status = v_row.status;
    if found then
      return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
    end if;
  end if;

  return jsonb_build_object('outcome', 'inflight', 'lease', null);
end;
$$;

drop function if exists public.complete_stripe_event(text, uuid);

do $apply_complete_stripe_event$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'private' and table_name = 'backend_errors' and column_name = 'seen_count'
  ) then
    return;
  end if;
  execute $sql$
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

revoke all on function public.complete_stripe_event(text, uuid, text) from public, anon, authenticated;
grant execute on function public.complete_stripe_event(text, uuid, text) to service_role;

  $sql$;
end
$apply_complete_stripe_event$;


do $apply_requeue_stripe_event$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'private' and table_name = 'backend_errors' and column_name = 'seen_count'
  ) then
    return;
  end if;
  execute $sql$
-- Service role only. Sets a mismatch event back to failed so the next Stripe
-- delivery can claim it. The audit row is acknowledged so it does not page.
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

revoke all on function public.requeue_stripe_event(text, text) from public, anon, authenticated;
grant execute on function public.requeue_stripe_event(text, text) to service_role;

  $sql$;
end
$apply_requeue_stripe_event$;


create or replace function public.raise_if_unacknowledged_backend_errors()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;

  select count(*)::integer into v_count
  from private.backend_errors
  where acknowledged_at is null;

  if v_count > 0 then
    raise exception 'unacknowledged backend errors: %', v_count
      using errcode = 'P0001';
  end if;
  return 0;
end;
$$;

revoke all on function public.raise_if_unacknowledged_backend_errors() from public, anon, authenticated;
grant execute on function public.raise_if_unacknowledged_backend_errors() to service_role;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    return;
  end if;
  begin
    create extension if not exists pg_cron;
  exception
    when others then
      raise warning 'pg_cron extension was not created: %', sqlerrm;
      return;
  end;
  begin
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'check-backend-errors';
  exception
    when others then
      null;
  end;
  begin
    perform cron.schedule(
      'check-backend-errors',
      '*/5 * * * *',
      'select public.raise_if_unacknowledged_backend_errors()'
    );
  exception
    when others then
      raise warning 'backend error check was not scheduled: %', sqlerrm;
  end;
end $$;
