-- Tip claims and a single return date.
--
-- orders.rush is kept. Nothing in pricing reads it. New orders still default
-- the column to false. Return stops are always the day after pickup, including
-- rows where the column is true.
--
-- reserve_order_tip / attach_tip_intent / record_succeeded_tip are service-role
-- only. They lock the order row so two tip calls cannot each create a charge.
--
-- Rollback: run the DOWN block at the bottom of this file by hand. Do not leave
-- it uncommented; this migration applies only the forward section.

create or replace function public.create_laundry_custody(p_order uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order orders;
  v_line text;
  v_lat double precision;
  v_lng double precision;
  v_name text;
  v_date date;
  v_return date;
  v_count int;
  v_custody bag_custody;
  v_pickup stop_status;
  v_return_status stop_status;
  i int;
begin
  select * into v_order from orders where id = p_order;
  if v_order.id is null then
    return;
  end if;
  if exists (select 1 from bags b where b.order_id = p_order) then
    return;
  end if;

  v_count := greatest(1, least(40, coalesce(v_order.estimated_bag_count, v_order.bag_count, 1)));
  v_custody := public.custody_for_stage(v_order.stage);

  for i in 1..v_count loop
    insert into bags (order_id, tag_id, seq, custody)
    values (p_order, public.bag_tag_id(p_order, i), i, v_custody);
  end loop;

  if exists (select 1 from stops s where s.order_id = p_order) then
    return;
  end if;

  select a.line1, a.lat, a.lng into v_line, v_lat, v_lng
  from addresses a where a.id = v_order.address_id;

  select coalesce(p.full_name, 'Customer') into v_name
  from profiles p where p.id = v_order.user_id;
  v_name := coalesce(v_name, 'Customer');
  v_line := coalesce(v_line, 'Pickup address');
  v_lat := coalesce(v_lat, 33.73);
  v_lng := coalesce(v_lng, -117.87);
  v_date := (v_order.scheduled_for at time zone 'America/Los_Angeles')::date;
  v_return := v_date + 1;

  v_pickup := case v_order.stage
    when 'driver_enroute_pickup' then 'enroute'::stop_status
    when 'scheduled' then 'pending'::stop_status
    else 'completed'::stop_status
  end;
  v_return_status := case v_order.stage
    when 'driver_enroute_delivery' then 'enroute'::stop_status
    when 'delivered' then 'completed'::stop_status
    else 'pending'::stop_status
  end;

  insert into stops (
    service_date, seq, kind, status, order_id, customer_name, address_line, lat, lng,
    expected_bag_count, route_id, completed_at
  ) values (
    v_date, 1, 'laundry_pickup', v_pickup, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_pickup = 'completed' then now() else null end
  ), (
    v_return, 1, 'laundry_return', v_return_status, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_return_status = 'completed' then now() else null end
  );
end;
$$;

create or replace function public.reserve_order_tip(p_order uuid, p_user uuid, p_cents int)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  v orders%rowtype;
begin
  if p_cents is null or p_cents < 50 or p_cents > 20000 then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;

  select * into v from orders where id = p_order for update;
  if not found or v.user_id is distinct from p_user then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v.stage is distinct from 'delivered' then
    return jsonb_build_object('ok', false, 'code', 'not_delivered');
  end if;
  if v.paid is distinct from true then
    return jsonb_build_object('ok', false, 'code', 'unpaid');
  end if;
  if v.tip_cents >= 50 then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_tipped',
      'amount_cents', v.tip_cents,
      'payment_intent_id', v.stripe_tip_payment_intent_id,
      'payment_method_id', v.stripe_payment_method_id
    );
  end if;
  if v.stripe_payment_method_id is null then
    return jsonb_build_object('ok', false, 'code', 'no_card');
  end if;
  if v.stripe_tip_payment_intent_id is not null then
    return jsonb_build_object(
      'ok', true,
      'code', 'in_flight',
      'payment_intent_id', v.stripe_tip_payment_intent_id,
      'pending_cents', v.pending_tip_cents,
      'payment_method_id', v.stripe_payment_method_id
    );
  end if;
  if v.pending_tip_cents >= 50 and v.pending_tip_cents is distinct from p_cents then
    return jsonb_build_object(
      'ok', false,
      'code', 'amount_reserved',
      'pending_cents', v.pending_tip_cents,
      'payment_method_id', v.stripe_payment_method_id
    );
  end if;

  update orders
    set pending_tip_cents = p_cents,
        tip_status = 'pending'
    where id = p_order
      and user_id = p_user
      and tip_cents = 0
      and stripe_tip_payment_intent_id is null
      and (pending_tip_cents = 0 or pending_tip_cents = p_cents)
      and tip_status in ('none', 'failed', 'pending');

  return jsonb_build_object(
    'ok', true,
    'code', 'create',
    'pending_cents', p_cents,
    'payment_method_id', v.stripe_payment_method_id
  );
end;
$$;

create or replace function public.attach_tip_intent(p_order uuid, p_user uuid, p_pi text, p_cents int)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  v orders%rowtype;
  n int;
begin
  select * into v from orders where id = p_order and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v.tip_cents >= 50 then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_tipped',
      'amount_cents', v.tip_cents,
      'payment_intent_id', v.stripe_tip_payment_intent_id
    );
  end if;
  if v.stripe_tip_payment_intent_id is not null and v.stripe_tip_payment_intent_id is distinct from p_pi then
    return jsonb_build_object(
      'ok', false,
      'code', 'in_flight',
      'payment_intent_id', v.stripe_tip_payment_intent_id,
      'pending_cents', v.pending_tip_cents
    );
  end if;

  update orders
    set stripe_tip_payment_intent_id = p_pi,
        pending_tip_cents = p_cents
    where id = p_order
      and user_id = p_user
      and tip_cents = 0
      and (stripe_tip_payment_intent_id is null or stripe_tip_payment_intent_id = p_pi);
  get diagnostics n = row_count;
  if n <> 1 then
    return jsonb_build_object('ok', false, 'code', 'conflict');
  end if;
  return jsonb_build_object('ok', true, 'code', 'attached', 'payment_intent_id', p_pi);
end;
$$;

create or replace function public.record_succeeded_tip(p_order uuid, p_user uuid, p_pi text, p_cents int)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  v orders%rowtype;
  n int;
begin
  if p_cents is null or p_cents < 50 or p_pi is null or length(p_pi) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  select * into v from orders where id = p_order and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v.tip_cents >= 50 and v.tip_cents is distinct from p_cents then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_tipped',
      'amount_cents', v.tip_cents,
      'payment_intent_id', v.stripe_tip_payment_intent_id
    );
  end if;
  if v.tip_cents = p_cents and v.stripe_tip_payment_intent_id = p_pi then
    return jsonb_build_object('ok', true, 'code', 'already_tipped', 'amount_cents', v.tip_cents, 'payment_intent_id', p_pi);
  end if;

  update orders
    set stripe_tip_payment_intent_id = p_pi,
        pending_tip_cents = p_cents,
        tip_cents = p_cents,
        tip_status = 'charged',
        tip_charged_at = coalesce(tip_charged_at, now())
    where id = p_order
      and user_id = p_user
      and (tip_cents = 0 or tip_cents = p_cents);
  get diagnostics n = row_count;
  if n <> 1 then
    return jsonb_build_object('ok', false, 'code', 'conflict');
  end if;
  return jsonb_build_object('ok', true, 'code', 'recorded', 'amount_cents', p_cents, 'payment_intent_id', p_pi);
end;
$$;

revoke all on function public.reserve_order_tip(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.attach_tip_intent(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.record_succeeded_tip(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.reserve_order_tip(uuid, uuid, integer) to service_role;
grant execute on function public.attach_tip_intent(uuid, uuid, text, integer) to service_role;
grant execute on function public.record_succeeded_tip(uuid, uuid, text, integer) to service_role;

-- ── Payment needed: retries and booking gate ───────────────
-- A failed charge after the count does not stop the return. The customer can
-- update the card, and the same rule decides when an automatic retry is due.
-- block_booking_when_unpaid defaults to true until the policy is confirmed.

do $$
declare r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'orders'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%payment_status%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('unpaid', 'method_saved', 'charging', 'charged', 'failed', 'payment_needed'));

alter table public.orders
  add column if not exists payment_failed_at timestamptz,
  add column if not exists charge_retry_count integer not null default 0;

-- Explicit tip outcome. pending_tip_cents alone stays set after a decline,
-- which made driver earnings look pending forever.
alter table public.orders
  add column if not exists tip_status text not null default 'none',
  add column if not exists tip_charged_at timestamptz;

alter table public.orders drop constraint if exists orders_tip_status_check;
alter table public.orders
  add constraint orders_tip_status_check
  check (tip_status in ('none', 'pending', 'charged', 'failed'));

update public.orders
  set tip_status = 'charged',
      tip_charged_at = coalesce(tip_charged_at, updated_at, now())
  where tip_cents > 0
    and tip_status is distinct from 'charged';

update public.orders
  set tip_status = 'pending'
  where pending_tip_cents > 0
    and tip_cents = 0
    and tip_status = 'none';

alter table public.notifications
  add column if not exists url text;

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null
);

alter table public.app_settings enable row level security;
drop policy if exists "read laundry payment settings" on public.app_settings;
create policy "read laundry payment settings" on public.app_settings
  for select to authenticated
  using (key = 'laundry_payment');

insert into public.app_settings (key, value) values (
  'laundry_payment',
  '{"retry_after_hours":[1,24,72],"block_booking_when_unpaid":true}'::jsonb
) on conflict (key) do nothing;

create or replace function public.laundry_payment_config()
returns jsonb
language sql
stable
security definer
set search_path = public as $$
  select coalesce(
    (select value from public.app_settings where key = 'laundry_payment'),
    '{"retry_after_hours":[1,24,72],"block_booking_when_unpaid":true}'::jsonb
  );
$$;

create or replace function public.booking_blocked_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public as $$
  select coalesce((public.laundry_payment_config()->>'block_booking_when_unpaid')::boolean, true)
    and exists (
      select 1 from public.orders o
      where o.user_id = p_user
        and o.counted_at is not null
        and o.paid = false
        and o.payment_status in ('payment_needed', 'failed', 'charging')
    );
$$;

create or replace function public.reject_booking_when_unpaid()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if tg_op = 'INSERT' and public.booking_blocked_for(new.user_id) then
    raise exception 'Payment needed before another pickup can be scheduled'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_reject_unpaid_booking on public.orders;
create trigger orders_reject_unpaid_booking
  before insert on public.orders
  for each row execute procedure public.reject_booking_when_unpaid();

-- Offsets are from the first failure. Attempt 0 is due at 1h, then 24h, then 72h.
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

revoke all on function public.due_laundry_charge_retries(timestamptz) from public, anon, authenticated;
grant execute on function public.laundry_payment_config() to authenticated, service_role;
grant execute on function public.booking_blocked_for(uuid) to authenticated, service_role;
grant execute on function public.due_laundry_charge_retries(timestamptz) to service_role;

-- Customers cannot clear a failure or invent a retry count.
create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    new.payment_failed_at := null;
    new.charge_retry_count := 0;
    new.tip_status := 'none';
    new.tip_charged_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  new.payment_failed_at := old.payment_failed_at;
  new.charge_retry_count := old.charge_retry_count;
  new.tip_status := old.tip_status;
  new.tip_charged_at := old.tip_charged_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

-- pg_cron is optional. The due function is the schedule either way.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'laundry-charge-retries';
  end if;
exception
  when undefined_table or undefined_function then
    null;
end $$;

-- DOWN (manual rollback; not applied by this migration)
-- drop trigger if exists orders_reject_unpaid_booking on public.orders;
-- drop function if exists public.reject_booking_when_unpaid();
-- drop function if exists public.due_laundry_charge_retries(timestamptz);
-- drop function if exists public.booking_blocked_for(uuid);
-- drop function if exists public.laundry_payment_config();
-- drop table if exists public.app_settings;
-- alter table public.notifications drop column if exists url;
-- Restore the previous payment_status check without payment_needed
-- (unpaid, method_saved, charging, charged, failed) before dropping newer columns.
-- alter table public.orders drop column if exists tip_charged_at;
-- alter table public.orders drop constraint if exists orders_tip_status_check;
-- alter table public.orders drop column if exists tip_status;
-- alter table public.orders drop column if exists charge_retry_count;
-- alter table public.orders drop column if exists payment_failed_at;
-- Recreate protect_order_payment_fields from 0004_charge_after_count.sql.
-- drop function if exists public.record_succeeded_tip(uuid, uuid, text, integer);
-- drop function if exists public.attach_tip_intent(uuid, uuid, text, integer);
-- drop function if exists public.reserve_order_tip(uuid, uuid, integer);
-- Then recreate public.create_laundry_custody from supabase/migrations/0005_dispatch_bags.sql
-- so the return date again follows orders.rush. Do not drop orders.rush.
