-- Cancels PaymentIntents left on pending_payment retail orders older than
-- 30 minutes. The order row is not changed here. stripe-sweep-abandoned-carts
-- retrieves the PaymentIntent and does not cancel one that has succeeded.
--
-- pg_cron calls public.run_abandoned_cart_sweep every 5 minutes. That command
-- stores no URL and no secret. The URL and secret live in private.cart_sweep,
-- inserted by an operator. A held lease, or a second transaction that cannot
-- take the advisory lock, does no work.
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
  locked_until timestamptz not null default '-infinity'
);

insert into private.cart_sweep_lease (id, locked_until)
values (1, '-infinity')
on conflict (id) do nothing;

alter table private.cart_sweep_lease enable row level security;
revoke all on table private.cart_sweep_lease from public, anon, authenticated;

create or replace function public.begin_abandoned_cart_sweep()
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
    set locked_until = now() + interval '2 minutes'
    where id = 1 and locked_until <= now();
  return found;
end;
$$;

create or replace function public.finish_abandoned_cart_sweep()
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
    set locked_until = '-infinity'
    where id = 1;
  return found;
end;
$$;

-- Pending orders only, whether the checkout key is null or drv:. A paid order
-- is not listed. The edge function still refuses to cancel a succeeded PaymentIntent.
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
      'order_id', o.id,
      'payment_intent_id', o.stripe_payment_intent_id
    ))
    from public.retail_orders o
    where o.status = 'pending_payment'
      and o.stripe_payment_intent_id is not null
      and o.created_at < now() - interval '30 minutes'
  ), '[]'::jsonb);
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
  v_schema text;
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

  select n.nspname into v_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_net';

  if v_schema is null then
    return 0;
  end if;

  execute format(
    'select %I.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)',
    v_schema
  )
  into v_request_id
  using v_url,
    '{}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'x-sweep-secret', v_secret),
    5000;
  return 1;
end;
$$;

revoke all on function public.begin_abandoned_cart_sweep() from public, anon, authenticated;
revoke all on function public.finish_abandoned_cart_sweep() from public, anon, authenticated;
revoke all on function public.list_abandoned_retail_orders() from public, anon, authenticated;
revoke all on function public.run_abandoned_cart_sweep() from public, anon, authenticated;
grant execute on function public.begin_abandoned_cart_sweep() to service_role;
grant execute on function public.finish_abandoned_cart_sweep() to service_role;
grant execute on function public.list_abandoned_retail_orders() to service_role;
grant execute on function public.run_abandoned_cart_sweep() to service_role;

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
end $$;
