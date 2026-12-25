-- Abuse, velocity, and stale-hold guards. Off until payment_guard.enabled is true.
--
-- Main ends at 0093. Open pull requests hold 0094 through 0105. This file is 0106.
--
-- While the switch is off, checkout, promo, card, and hold paths are unchanged.
-- While it is on:
--   promo attempts, card failures, and a second order inside the duplicate window are refused
--   with promo_velocity, card_failure_velocity, or duplicate_order;
--   the limits come from app_settings.payment_guard;
--   abandoned job and shop holds older than stale_hold_minutes are claimed once and released.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0106_payment_guard.sql

insert into public.app_settings (key, value) values
  ('payment_guard', '{"enabled": false, "promo_attempts": 5, "promo_window_minutes": 60, "card_failures": 5, "card_window_minutes": 60, "duplicate_seconds": 20, "stale_hold_minutes": 30}')
on conflict (key) do nothing;

create or replace function private.payment_guard_setting(p_key text, p_fallback integer)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw text;
begin
  select value ->> p_key into v_raw from public.app_settings where key = 'payment_guard';
  if v_raw is null or v_raw !~ '^[0-9]+$' then
    return p_fallback;
  end if;
  return greatest(v_raw::integer, 1);
end;
$$;

create or replace function public.payment_guard()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'payment_guard'), false);
$$;

revoke all on function public.payment_guard() from public, anon;
grant execute on function public.payment_guard() to authenticated, service_role;

create table if not exists private.payment_guard_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  kind text not null check (kind in ('promo', 'card', 'order')),
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists payment_guard_attempts_user_kind
  on private.payment_guard_attempts (user_id, kind, created_at desc);

revoke all on table private.payment_guard_attempts from public, anon, authenticated;

create table if not exists private.stale_hold_claims (
  stripe_payment_intent_id text primary key,
  kind text not null check (kind in ('job', 'shop')),
  row_id uuid not null,
  leased_until timestamptz not null,
  finished_at timestamptz,
  outcome text
);

revoke all on table private.stale_hold_claims from public, anon, authenticated;

-- Records the attempt, then refuses when the window is already full.
-- The same detail inside a day is the same attempt, so a retry is not a new refusal.
create or replace function private.payment_guard_check(p_user uuid, p_kind text, p_detail text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_detail text := left(btrim(coalesce(p_detail, '')), 200);
  v_limit integer;
  v_window interval;
  v_count integer;
  v_code text;
begin
  if not public.payment_guard() then
    return jsonb_build_object('ok', true, 'code', 'off');
  end if;
  if p_user is null or p_kind not in ('promo', 'card', 'order') then
    raise exception 'payment guard needs a customer and a kind' using errcode = '22023';
  end if;
  if v_detail <> '' and exists (
    select 1 from private.payment_guard_attempts a
    where a.user_id = p_user and a.kind = p_kind and a.detail = v_detail
      and a.created_at > now() - interval '1 day'
  ) then
    return jsonb_build_object('ok', true, 'code', 'repeat');
  end if;
  if p_kind = 'promo' then
    v_limit := private.payment_guard_setting('promo_attempts', 5);
    v_window := make_interval(mins => private.payment_guard_setting('promo_window_minutes', 60));
    v_code := 'promo_velocity';
  elsif p_kind = 'card' then
    v_limit := private.payment_guard_setting('card_failures', 5);
    v_window := make_interval(mins => private.payment_guard_setting('card_window_minutes', 60));
    v_code := 'card_failure_velocity';
  else
    v_limit := 1;
    v_window := make_interval(secs => private.payment_guard_setting('duplicate_seconds', 20));
    v_code := 'duplicate_order';
  end if;
  select count(*) into v_count
    from private.payment_guard_attempts a
    where a.user_id = p_user and a.kind = p_kind and a.created_at > now() - v_window;
  if v_count >= v_limit then
    return jsonb_build_object('ok', false, 'code', v_code);
  end if;
  insert into private.payment_guard_attempts (user_id, kind, detail) values (p_user, p_kind, v_detail);
  return jsonb_build_object('ok', true, 'code', 'ok');
end;
$$;

create or replace function public.check_payment_guard(p_user uuid, p_kind text, p_detail text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  return private.payment_guard_check(p_user, p_kind, p_detail);
end;
$$;

revoke all on function public.check_payment_guard(uuid, text, text) from public, anon, authenticated;
grant execute on function public.check_payment_guard(uuid, text, text) to service_role;

-- The signed-in customer may record their own promo check. The quote function
-- uses this so a burst of guesses is refused before a code is priced.
create or replace function public.note_promo_attempt(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue' using errcode = '42501';
  end if;
  return private.payment_guard_check(auth.uid(), 'promo', upper(btrim(coalesce(p_code, ''))));
end;
$$;

revoke all on function public.note_promo_attempt(text) from public, anon;
grant execute on function public.note_promo_attempt(text) to authenticated, service_role;

create or replace function public.card_failures_blocked(p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  if not public.payment_guard() or p_user is null then
    return false;
  end if;
  return (
    select count(*) from private.payment_guard_attempts a
    where a.user_id = p_user and a.kind = 'card'
      and a.created_at > now() - make_interval(mins => private.payment_guard_setting('card_window_minutes', 60))
  ) >= private.payment_guard_setting('card_failures', 5);
end;
$$;

revoke all on function public.card_failures_blocked(uuid) from public, anon, authenticated;
grant execute on function public.card_failures_blocked(uuid) to service_role;

create or replace function public.record_card_failure(p_user uuid, p_detail text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_detail text := left(btrim(coalesce(p_detail, '')), 200);
begin
  perform private.server_only();
  if not public.payment_guard() or p_user is null then
    return;
  end if;
  if v_detail <> '' and exists (
    select 1 from private.payment_guard_attempts a
    where a.user_id = p_user and a.kind = 'card' and a.detail = v_detail
      and a.created_at > now() - interval '1 day'
  ) then
    return;
  end if;
  insert into private.payment_guard_attempts (user_id, kind, detail) values (p_user, 'card', v_detail);
end;
$$;

revoke all on function public.record_card_failure(uuid, text) from public, anon, authenticated;
grant execute on function public.record_card_failure(uuid, text) to service_role;

create or replace function private.guard_order_promo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.payment_guard() or new.promo_code is null or new.user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.promo_code is not distinct from old.promo_code then
    return new;
  end if;
  v := private.payment_guard_check(new.user_id, 'promo', new.promo_code);
  if coalesce((v ->> 'ok')::boolean, true) then
    return new;
  end if;
  raise exception 'That promo was tried too many times. Wait and try again.' using errcode = 'P0001', hint = 'promo_velocity';
end;
$$;

drop trigger if exists orders_payment_guard_promo on public.orders;
create trigger orders_payment_guard_promo
  before insert or update of promo_code on public.orders
  for each row execute function private.guard_order_promo();

create or replace function private.guard_duplicate_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_detail text;
begin
  if not public.payment_guard() or new.user_id is null then
    return new;
  end if;
  if tg_table_name = 'jobs' then
    v_detail := new.client_request_id::text;
  elsif tg_table_name = 'shop_orders' then
    v_detail := new.client_request_id::text;
  else
    -- A derived cart key is enforced in stripe-charge-cart, which knows the key
    -- before the row exists. The trigger covers a client checkout id.
    if new.checkout_attempt_id is null or new.checkout_attempt_id like 'drv:%' then
      return new;
    end if;
    v_detail := new.checkout_attempt_id;
  end if;
  v := private.payment_guard_check(new.user_id, 'order', coalesce(v_detail, new.id::text));
  if coalesce((v ->> 'ok')::boolean, true) then
    return new;
  end if;
  raise exception 'That order was just placed. Wait a moment and try again.' using errcode = 'P0001', hint = 'duplicate_order';
end;
$$;

drop trigger if exists jobs_payment_guard_duplicate on public.jobs;
create trigger jobs_payment_guard_duplicate
  before insert on public.jobs
  for each row execute function private.guard_duplicate_order();

drop trigger if exists shop_orders_payment_guard_duplicate on public.shop_orders;
create trigger shop_orders_payment_guard_duplicate
  before insert on public.shop_orders
  for each row execute function private.guard_duplicate_order();

drop trigger if exists retail_orders_payment_guard_duplicate on public.retail_orders;
create trigger retail_orders_payment_guard_duplicate
  before insert on public.retail_orders
  for each row execute function private.guard_duplicate_order();

-- A failed laundry charge counts once. Authentication is not a card failure.
create or replace function private.guard_laundry_card_failure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  if not public.payment_guard() or new.status <> 'failed' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'failed' then
    return new;
  end if;
  if coalesce(new.failure_reason, '') in ('authentication_required', 'abandoned_before_intent') then
    return new;
  end if;
  select user_id into v_user from public.orders where id = new.order_id;
  perform private.payment_guard_check(v_user, 'card', new.id::text);
  return new;
end;
$$;

drop trigger if exists payments_payment_guard_card on public.payments;
create trigger payments_payment_guard_card
  after insert or update of status on public.payments
  for each row execute function private.guard_laundry_card_failure();

create or replace function private.stale_hold_due(p_kind text, p_created timestamptz, p_state text, p_confirmed timestamptz)
returns boolean
language sql
stable
as $$
  select case
    when p_kind = 'job' then p_state in ('canceled', 'expired')
      or (p_state = 'requested' and p_confirmed is null and p_created < now() - make_interval(mins => private.payment_guard_setting('stale_hold_minutes', 30)))
    else p_state in ('canceled', 'expired')
      or (p_state = 'placing' and p_created < now() - make_interval(mins => private.payment_guard_setting('stale_hold_minutes', 30)))
  end;
$$;

create or replace function public.claim_stale_holds(p_limit integer default 20)
returns table (kind text, row_id uuid, stripe_payment_intent_id text)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  if not public.payment_guard() then
    return;
  end if;
  return query
  with picked as (
    select 'job'::text as kind, c.id as row_id, c.stripe_payment_intent_id as intent
      from public.job_charges c
      join public.jobs j on j.id = c.job_id
      where c.kind = 'hold' and c.status in ('new', 'held') and c.stripe_payment_intent_id is not null
        and private.stale_hold_due('job', j.created_at, j.state::text, j.hold_confirmed_at)
    union all
    select 'shop', p.id, p.stripe_payment_intent_id
      from private.shop_payments p
      join public.shop_orders o on o.id = p.order_id
      where p.status in ('new', 'held') and p.stripe_payment_intent_id is not null
        and private.stale_hold_due('shop', o.created_at, o.state, null::timestamptz)
  ), leased as (
    insert into private.stale_hold_claims (stripe_payment_intent_id, kind, row_id, leased_until)
    select p.intent, p.kind, p.row_id, now() + interval '2 minutes'
      from picked p
      left join private.stale_hold_claims s on s.stripe_payment_intent_id = p.intent
      where s.stripe_payment_intent_id is null or (s.finished_at is null and s.leased_until <= now())
      order by p.intent
      limit greatest(coalesce(p_limit, 20), 1)
    on conflict on constraint stale_hold_claims_pkey do update
      set leased_until = excluded.leased_until
      where private.stale_hold_claims.finished_at is null
    returning private.stale_hold_claims.kind, private.stale_hold_claims.row_id, private.stale_hold_claims.stripe_payment_intent_id
  )
  select leased.kind, leased.row_id, leased.stripe_payment_intent_id from leased;
end;
$$;

revoke all on function public.claim_stale_holds(integer) from public, anon, authenticated;
grant execute on function public.claim_stale_holds(integer) to service_role;

-- One finish per PaymentIntent. A second call is a no-op.
-- outcome left means Stripe already took the money, so the hold row stays.
create or replace function public.finish_stale_hold(p_intent text, p_outcome text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim private.stale_hold_claims%rowtype;
begin
  perform private.server_only();
  select * into v_claim from private.stale_hold_claims where stripe_payment_intent_id = p_intent for update;
  if v_claim.stripe_payment_intent_id is null then
    return 'unknown';
  end if;
  if v_claim.finished_at is not null then
    return 'duplicate';
  end if;
  if coalesce(p_outcome, '') <> 'left' then
    if v_claim.kind = 'job' then
      perform public.job_hold_released(v_claim.row_id, left(coalesce(p_outcome, 'stale hold'), 200));
    else
      perform public.shop_payment_released(v_claim.row_id, left(coalesce(p_outcome, 'stale hold'), 200));
      update public.shop_orders o
        set state = 'expired', end_reason = 'unpaid', closed_at = coalesce(o.closed_at, now())
        where o.id = (select p.order_id from private.shop_payments p where p.id = v_claim.row_id)
          and o.state = 'placing';
    end if;
  end if;
  update private.stale_hold_claims
    set finished_at = now(), outcome = left(coalesce(p_outcome, 'released'), 80), leased_until = now()
    where stripe_payment_intent_id = p_intent;
  return case when coalesce(p_outcome, '') = 'left' then 'left' else 'released' end;
end;
$$;

revoke all on function public.finish_stale_hold(text, text) from public, anon, authenticated;
grant execute on function public.finish_stale_hold(text, text) to service_role;

create or replace function public.stale_holds_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  if not public.payment_guard() then
    return 'off';
  end if;
  if not exists (
    select 1 from public.job_charges c
    join public.jobs j on j.id = c.job_id
    where c.kind = 'hold' and c.status in ('new', 'held') and c.stripe_payment_intent_id is not null
      and private.stale_hold_due('job', j.created_at, j.state::text, j.hold_confirmed_at)
  ) and not exists (
    select 1 from private.shop_payments p
    join public.shop_orders o on o.id = p.order_id
    where p.status in ('new', 'held') and p.stripe_payment_intent_id is not null
      and private.stale_hold_due('shop', o.created_at, o.state, null::timestamptz)
  ) then
    return 'nothing';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'stale_holds_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'stale_holds_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('stale-holds', 'A card hold is waiting to be released, but stale_holds_url or stale_holds_secret is not set');
    return 'not_configured';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 30000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;

revoke all on function public.stale_holds_tick() from public, anon, authenticated;
grant execute on function public.stale_holds_tick() to service_role;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Stale card holds will not be released on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'reconcile-stale-holds';
  perform cron.schedule('reconcile-stale-holds', '* * * * *', 'select public.stale_holds_tick()');
end;
$$;
