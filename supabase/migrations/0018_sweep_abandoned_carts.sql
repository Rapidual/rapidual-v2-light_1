-- Cancels PaymentIntents left on pending_payment retail orders. Age is the
-- PaymentIntent created time, with a 60-minute margin. requires_action waits
-- at least six hours. An order with no PaymentIntent is canceled directly
-- once it is older than that margin. Unresolvable orders are parked with
-- sweep_attempts and next_sweep_at so they do not fill the batch.
--
-- pg_cron calls public.run_abandoned_cart_sweep every 5 minutes. That command
-- stores no URL and no secret. The URL and secret live in private.cart_sweep,
-- inserted by an operator. A held lease, or a second transaction that cannot
-- take the advisory lock, does no work. check-abandoned-cart-sweep runs at
-- minute 2, 7, 12, ... so it does not read the request the sweep just posted.
-- It judges the newest request older than the pg_net timeout plus slack.
--
-- 0018 is free. 0015 is PR #25, 0016 is PR #27, 0017 is PR #28, and 0020-0022
-- are on other open branches.
--
-- Rollback: supabase/rollbacks/0018_sweep_abandoned_carts.sql

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.cart_sweep (
  id int primary key check (id = 1),
  function_url text not null,
  secret text not null,
  updated_at timestamptz not null default now()
);

alter table private.cart_sweep enable row level security;
revoke all on table private.cart_sweep from public, anon, authenticated;

comment on table private.cart_sweep is
  'Singleton. function_url is the stripe-sweep-abandoned-carts endpoint. secret matches CART_SWEEP_SECRET. Insert the row in the database console; do not commit it.';

create table if not exists private.cart_sweep_lease (
  id int primary key check (id = 1),
  locked_until timestamptz not null default '-infinity',
  owner uuid
);

create table if not exists private.cart_sweep_run (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  request_id bigint
);

comment on table private.cart_sweep_run is
  'One heartbeat per sweep post. check_abandoned_cart_sweep judges the newest request older than the pg_net timeout plus slack, and raises when none was posted in the last two intervals.';

alter table private.cart_sweep_lease add column if not exists owner uuid;

alter table public.retail_orders add column if not exists sweep_attempts integer not null default 0;
alter table public.retail_orders add column if not exists next_sweep_at timestamptz;

comment on column public.retail_orders.sweep_attempts is
  'How many times the abandoned-cart sweep failed to resolve this order.';
comment on column public.retail_orders.next_sweep_at is
  'The order is skipped until this time. Null means it is due.';

alter table public.retail_orders add column if not exists unknown_since timestamptz;

comment on column public.retail_orders.unknown_since is
  'When the current streak of resource_missing misses started. Cleared when Stripe returns the PaymentIntent. Six misses across at least two hours cancel the order.';

alter table private.backend_errors add column if not exists refund_status text;
alter table private.backend_errors add column if not exists refund_id text;
alter table private.backend_errors add column if not exists ack_note text;

alter table private.backend_errors drop constraint if exists backend_errors_refund_status_check;
alter table private.backend_errors add constraint backend_errors_refund_status_check
  check (refund_status is null or refund_status in ('pending', 'succeeded', 'failed'));

comment on column private.backend_errors.refund_status is
  'pending, succeeded, or failed for a canceled-retail refund. Null on rows that are not refunds.';
comment on column private.backend_errors.refund_id is
  'Stripe refund id (re_...) for a canceled-retail refund.';
comment on column private.backend_errors.ack_note is
  'Why acknowledged_at was set. An automatic refund ack is "auto: refund succeeded <re_id>".';

insert into private.cart_sweep_lease (id, locked_until)
values (1, '-infinity')
on conflict (id) do nothing;

alter table private.cart_sweep_lease enable row level security;
revoke all on table private.cart_sweep_lease from public, anon, authenticated;

create or replace function public.begin_abandoned_cart_sweep()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := gen_random_uuid();
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update private.cart_sweep_lease
    set locked_until = now() + interval '2 minutes',
        owner = v_owner
    where id = 1 and locked_until <= now();
  if not found then
    return null;
  end if;
  return v_owner;
end;
$$;

create or replace function public.finish_abandoned_cart_sweep(p_owner uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update private.cart_sweep_lease
    set locked_until = '-infinity',
        owner = null
    where id = 1 and owner = p_owner;
  return found;
end;
$$;

-- Due pending orders. Never-tried rows come first, then next_sweep_at.
-- At most 24, with 6 Stripe calls at a time, so one pass fits a 30 second timeout.
-- Parked rows (next_sweep_at in the future) are skipped. An order with no
-- PaymentIntent is included only after the 60-minute margin.
create or replace function public.list_abandoned_retail_orders()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', q.id,
      'payment_intent_id', q.stripe_payment_intent_id,
      'created_at', q.created_at
    ) order by (q.sweep_attempts > 0), q.next_sweep_at nulls first, q.created_at)
    from (
      select o.id, o.stripe_payment_intent_id, o.created_at, o.next_sweep_at, o.sweep_attempts
      from public.retail_orders o
      where o.status = 'pending_payment'
        and (o.next_sweep_at is null or o.next_sweep_at <= now())
        and (
          o.stripe_payment_intent_id is not null
          or o.created_at <= now() - interval '60 minutes'
        )
      order by (o.sweep_attempts > 0), o.next_sweep_at nulls first, o.created_at
      limit 24
    ) q
  ), '[]'::jsonb);
end;
$$;

create or replace function public.guard_retail_abandon_cancel()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE'
     and old.status = 'canceled'
     and new.status is distinct from 'canceled' then
    raise exception 'canceled retail orders stay canceled' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE'
     and new.status = 'canceled'
     and old.status is distinct from 'canceled'
     and current_setting('app.abandon_retail_order', true) is distinct from 'on' then
    raise exception 'pending retail orders are canceled only after Stripe confirms the PaymentIntent' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_abandon_guard on public.retail_orders;
create trigger retail_orders_abandon_guard
  before update on public.retail_orders
  for each row execute function public.guard_retail_abandon_cancel();

create or replace function public.cancel_abandoned_retail_order(p_order uuid, p_intent text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := nullif(btrim(coalesce(p_intent, '')), '');
  v_ok boolean := false;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.retail_orders
    where id = p_order
      and status = 'canceled'
      and stripe_payment_intent_id is not distinct from v_intent
  ) then
    return true;
  end if;
  perform set_config('app.abandon_retail_order', 'on', true);
  update public.retail_orders
    set status = 'canceled'
    where id = p_order
      and status = 'pending_payment'
      and stripe_payment_intent_id is not distinct from v_intent;
  v_ok := found;
  perform set_config('app.abandon_retail_order', 'off', true);
  return v_ok;
exception
  when others then
    perform set_config('app.abandon_retail_order', 'off', true);
    raise;
end;
$$;

drop function if exists public.note_unknown_sweep_intent(text);

create or replace function public.note_unknown_sweep_intent(p_intent text, p_state text default 'unknown')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_state text := left(btrim(coalesce(p_state, 'unknown')), 80);
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' then
    return;
  end if;
  if v_state = '' then
    v_state := 'unknown';
  end if;
  if exists (
    select 1 from private.backend_errors
    where intent_id = v_intent
      and source = 'stripe-sweep-abandoned-carts'
      and acknowledged_at is null
  ) then
    return;
  end if;
  -- An acknowledged row stays quiet until the state changes.
  if exists (
    select 1 from private.backend_errors
    where intent_id = v_intent
      and source = 'stripe-sweep-abandoned-carts'
      and acknowledged_at is not null
      and context->>'state' = v_state
  ) then
    return;
  end if;
  insert into private.backend_errors (source, message, intent_id, context)
  values (
    'stripe-sweep-abandoned-carts',
    'unknown payment intent',
    v_intent,
    jsonb_build_object('state', v_state)
  )
  on conflict (intent_id) where source = 'stripe-sweep-abandoned-carts' and acknowledged_at is null
  do nothing;
end;
$$;

create or replace function public.note_sweep_attempt(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update public.retail_orders
    set sweep_attempts = sweep_attempts + 1,
        next_sweep_at = now() + (interval '15 minutes' * power(2, least(sweep_attempts, 6)))
    where id = p_order
      and status = 'pending_payment';
end;
$$;

-- One open row per PaymentIntent. A cleared row drops out of the index, so a
-- later miss can be logged again.
create unique index if not exists backend_errors_open_sweep_intent_uidx
  on private.backend_errors (intent_id)
  where source = 'stripe-sweep-abandoned-carts'
    and acknowledged_at is null;

create or replace function public.clear_unknown_sweep_intent(p_intent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update private.backend_errors
    set acknowledged_at = now()
    where intent_id = p_intent
      and source = 'stripe-sweep-abandoned-carts'
      and acknowledged_at is null;
end;
$$;

create or replace function public.run_abandoned_cart_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;

  if not pg_try_advisory_xact_lock(hashtextextended('sweep-abandoned-carts', 0)) then
    return 0;
  end if;

  if exists (
    select 1 from private.cart_sweep_lease
    where id = 1 and locked_until > now()
  ) then
    return 0;
  end if;

  select d.function_url, d.secret
    into v_url, v_secret
  from private.cart_sweep d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return 0;
  end if;

  -- Same call as 0012. A missing net.http_post raises. Do not look up extensions.http_post.
  select net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sweep-secret', v_secret
    ),
    timeout_milliseconds := 30000
  )
  into v_request_id;

  insert into private.cart_sweep_run (request_id) values (v_request_id);
  return 1;
end;
$$;

-- Judge a request only after the 30s pg_net timeout plus 15s of slack.
-- A newer post, still in flight, is ignored. Two sweep intervals is 10 minutes.
create or replace function public.check_abandoned_cart_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req bigint;
  v_status integer;
  v_timed_out boolean;
  v_error text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if not exists (
    select 1 from private.cart_sweep
    where id = 1 and btrim(secret) <> '' and btrim(function_url) <> ''
  ) then
    return 0;
  end if;

  if not exists (
    select 1 from private.cart_sweep_run
    where request_id is not null
      and at >= now() - interval '10 minutes'
  ) then
    raise exception 'abandoned cart sweep heartbeat is stale' using errcode = 'P0001';
  end if;

  select request_id into v_req
  from private.cart_sweep_run
  where request_id is not null
    and at <= now() - interval '45 seconds'
  order by at desc, id desc
  limit 1;

  if v_req is null then
    return 0;
  end if;

  select r.status_code, r.timed_out, r.error_msg
    into v_status, v_timed_out, v_error
  from net._http_response r
  where r.id = v_req
  limit 1;

  if not found then
    raise exception 'abandoned cart sweep pg_net response is missing' using errcode = 'P0001';
  end if;
  if v_error is not null and btrim(v_error) <> '' then
    raise exception 'abandoned cart sweep pg_net transport error' using errcode = 'P0001';
  end if;
  if coalesce(v_timed_out, false) then
    raise exception 'abandoned cart sweep pg_net response timed out' using errcode = 'P0001';
  end if;
  if v_status is null or v_status < 200 or v_status >= 300 then
    raise exception 'abandoned cart sweep pg_net response was %', coalesce(v_status::text, 'missing') using errcode = 'P0001';
  end if;
  return 0;
end;
$$;

-- Six resource_missing misses, and the first of them at least two hours ago,
-- cancel the order. No charge can exist for a PaymentIntent Stripe does not have.
create or replace function public.abandon_unknown_sweep_order(p_order uuid, p_intent text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_attempts integer;
  v_since timestamptz;
  v_canceled boolean := false;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' then
    return false;
  end if;

  update public.retail_orders
    set unknown_since = coalesce(unknown_since, now()),
        sweep_attempts = sweep_attempts + 1,
        next_sweep_at = now() + (interval '15 minutes' * power(2, least(sweep_attempts, 6)))
    where id = p_order
      and status = 'pending_payment'
      and stripe_payment_intent_id = v_intent
    returning sweep_attempts, unknown_since into v_attempts, v_since;

  if not found then
    return false;
  end if;

  if v_attempts >= 6 and v_since <= now() - interval '2 hours' then
    perform set_config('app.abandon_retail_order', 'on', true);
    update public.retail_orders
      set status = 'canceled'
      where id = p_order
        and status = 'pending_payment'
        and stripe_payment_intent_id = v_intent;
    v_canceled := found;
    perform set_config('app.abandon_retail_order', 'off', true);
    if v_canceled then
      update private.backend_errors
        set acknowledged_at = coalesce(acknowledged_at, now())
        where intent_id = v_intent
          and source = 'stripe-sweep-abandoned-carts'
          and acknowledged_at is null;
      if not exists (
        select 1 from private.backend_errors
        where intent_id = v_intent
          and source = 'stripe-sweep-abandoned-carts'
          and message = 'unknown payment intent canceled'
      ) then
        insert into private.backend_errors (source, message, intent_id, context, acknowledged_at)
        values (
          'stripe-sweep-abandoned-carts',
          'unknown payment intent canceled',
          v_intent,
          jsonb_build_object('level', 'info', 'state', 'resource_missing'),
          now()
        );
      end if;
    end if;
  end if;
  return v_canceled;
exception
  when others then
    perform set_config('app.abandon_retail_order', 'off', true);
    raise;
end;
$$;

create or replace function public.clear_unknown_sweep_streak(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update public.retail_orders
    set unknown_since = null
    where id = p_order
      and status = 'pending_payment';
end;
$$;

-- Writes refund_status and refund_id onto the cart mismatch row.
-- succeeded acks it and keeps the row. failed leaves it open and adds one alert.
create or replace function public.note_canceled_retail_refund(
  p_intent text,
  p_refund_id text,
  p_status text,
  p_detail text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_refund text := nullif(left(btrim(coalesce(p_refund_id, '')), 255), '');
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_detail text := nullif(left(btrim(coalesce(p_detail, '')), 300), '');
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_status not in ('pending', 'succeeded', 'failed') then
    raise exception 'refund status requires an intent and a known status' using errcode = '22023';
  end if;

  update private.backend_errors
    set refund_status = v_status,
        refund_id = coalesce(v_refund, refund_id),
        context = coalesce(context, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
          'refund_status', v_status,
          'refund_id', coalesce(v_refund, refund_id)
        )),
        acknowledged_at = case
          when v_status = 'succeeded' and coalesce(v_refund, refund_id) is not null then coalesce(acknowledged_at, now())
          when v_status = 'failed' then null
          else acknowledged_at
        end,
        ack_note = case
          when v_status = 'succeeded' and coalesce(v_refund, refund_id) is not null
            then 'auto: refund succeeded ' || coalesce(v_refund, refund_id)
          else ack_note
        end
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and kind = 'cart';

  if v_status = 'failed' and not exists (
    select 1 from private.backend_errors
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and message = 'canceled retail refund failed'
      and acknowledged_at is null
  ) then
    insert into private.backend_errors (
      source, message, intent_id, kind, context, refund_status, refund_id
    ) values (
      'stripe-webhook',
      'canceled retail refund failed',
      v_intent,
      'cart',
      jsonb_strip_nulls(jsonb_build_object(
        'refund_status', 'failed',
        'refund_id', v_refund,
        'detail', v_detail
      )),
      'failed',
      v_refund
    );
  end if;
end;
$$;

create or replace function public.note_refund_permission_error(p_intent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := nullif(left(btrim(coalesce(p_intent, '')), 255), '');
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if exists (
    select 1 from private.backend_errors
    where source = 'stripe-webhook'
      and message = 'stripe key is missing refunds:write'
      and acknowledged_at is null
  ) then
    return;
  end if;
  insert into private.backend_errors (source, message, intent_id, context)
  values (
    'stripe-webhook',
    'stripe key is missing refunds:write',
    v_intent,
    jsonb_build_object('permission', 'refunds:write')
  );
end;
$$;

revoke all on function public.begin_abandoned_cart_sweep() from public, anon, authenticated;
revoke all on function public.finish_abandoned_cart_sweep(uuid) from public, anon, authenticated;
revoke all on function public.list_abandoned_retail_orders() from public, anon, authenticated;
revoke all on function public.run_abandoned_cart_sweep() from public, anon, authenticated;
revoke all on function public.cancel_abandoned_retail_order(uuid, text) from public, anon, authenticated;
revoke all on function public.note_unknown_sweep_intent(text, text) from public, anon, authenticated;
revoke all on function public.note_sweep_attempt(uuid) from public, anon, authenticated;
revoke all on function public.clear_unknown_sweep_intent(text) from public, anon, authenticated;
revoke all on function public.check_abandoned_cart_sweep() from public, anon, authenticated;
revoke all on function public.abandon_unknown_sweep_order(uuid, text) from public, anon, authenticated;
revoke all on function public.clear_unknown_sweep_streak(uuid) from public, anon, authenticated;
revoke all on function public.note_canceled_retail_refund(text, text, text, text) from public, anon, authenticated;
revoke all on function public.note_refund_permission_error(text) from public, anon, authenticated;
grant execute on function public.begin_abandoned_cart_sweep() to service_role;
grant execute on function public.finish_abandoned_cart_sweep(uuid) to service_role;
grant execute on function public.list_abandoned_retail_orders() to service_role;
grant execute on function public.run_abandoned_cart_sweep() to service_role;
grant execute on function public.cancel_abandoned_retail_order(uuid, text) to service_role;
grant execute on function public.note_unknown_sweep_intent(text, text) to service_role;
grant execute on function public.note_sweep_attempt(uuid) to service_role;
grant execute on function public.clear_unknown_sweep_intent(text) to service_role;
grant execute on function public.check_abandoned_cart_sweep() to service_role;
grant execute on function public.abandon_unknown_sweep_order(uuid, text) to service_role;
grant execute on function public.clear_unknown_sweep_streak(uuid) to service_role;
grant execute on function public.note_canceled_retail_refund(text, text, text, text) to service_role;
grant execute on function public.note_refund_permission_error(text) to service_role;

-- The predicate is the stable part of list_abandoned_retail_orders: every
-- listed row has status pending_payment. next_sweep_at <= now() cannot be
-- indexed. Null, drv:, and UUID attempt ids are all pending_payment rows.
drop index if exists public.retail_orders_abandoned_pending_idx;
create index retail_orders_abandoned_pending_idx
  on public.retail_orders (next_sweep_at, created_at)
  where status = 'pending_payment';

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
    where jobname = 'sweep-abandoned-carts';
  exception
    when others then
      null;
  end;
  begin
    perform cron.schedule(
      'sweep-abandoned-carts',
      '*/5 * * * *',
      'select public.run_abandoned_cart_sweep()'
    );
  exception
    when others then
      raise warning 'abandoned cart sweep was not scheduled: %', sqlerrm;
  end;
  begin
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'check-abandoned-cart-sweep';
  exception
    when others then
      null;
  end;
  begin
    perform cron.schedule(
      'check-abandoned-cart-sweep',
      '2-59/5 * * * *',
      'select public.check_abandoned_cart_sweep()'
    );
  exception
    when others then
      raise warning 'abandoned cart sweep health check was not scheduled: %', sqlerrm;
  end;
end $$;
