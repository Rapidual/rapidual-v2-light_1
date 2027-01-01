-- 0077 must be applied first.
-- This file applies after 0077.
--
-- Ops alerts for late stops, a stuck driver, failed payments, and refund
-- mismatches. Rows are written into the admin Reports feed that
-- problem_reports() already returns.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- ops_alerts.enabled stays false. Automatic scanning stays off.
-- This file does not create offers and does not call create_offer.
-- No secret is stored.

insert into public.app_settings (key, value)
values (
  'ops_alerts',
  jsonb_build_object(
    'enabled', false,
    'auto_scan', false
  )
)
on conflict (key) do nothing;

create table if not exists public.ops_alerts (
  id               uuid primary key default gen_random_uuid(),
  fingerprint      text not null unique,
  kind             text not null check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch')),
  issue            text not null check (issue in ('late', 'other')),
  details          text not null,
  status           text not null default 'open' check (status in ('open', 'resolved')),
  resolved_at      timestamptz,
  resolved_by      text check (resolved_by in ('scan', 'admin')),
  order_id         uuid,
  retail_order_id  uuid,
  shop_order_id    uuid,
  stop_id          uuid,
  driver_id        uuid,
  customer_name    text not null default 'Ops',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.ops_alerts is
  'Ops alerts written for the admin Reports feed. problem_reports() returns these beside customer reports. No Stripe ids.';

create index if not exists ops_alerts_status_created_idx
  on public.ops_alerts (status, created_at desc);

alter table public.ops_alerts enable row level security;

revoke all on table public.ops_alerts from public, anon, authenticated;
grant select, insert, update, delete on table public.ops_alerts to service_role;
grant select on table public.ops_alerts to authenticated;

drop policy if exists "admin reads ops alerts" on public.ops_alerts;
create policy "admin reads ops alerts" on public.ops_alerts
  for select to authenticated
  using (public.is_admin());

create or replace function public.ops_alerts_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'ops_alerts'
  ), false);
$$;

comment on function public.ops_alerts_enabled() is
  'True only when ops_alerts.enabled is true. Default false. Automatic scanning stays off.';

create or replace function private.ops_pacific_minute(p_at timestamptz)
returns integer
language sql
immutable
as $$
  select (extract(hour from p_at at time zone 'America/Los_Angeles')::int * 60)
       + extract(minute from p_at at time zone 'America/Los_Angeles')::int;
$$;

create or replace function private.ops_pickup_window_end(p_scheduled timestamptz)
returns integer
language plpgsql
stable
set search_path = public
as $$
declare
  v_min integer;
  v_end integer;
  w jsonb;
begin
  if p_scheduled is null then
    return null;
  end if;
  v_min := private.ops_pacific_minute(p_scheduled);
  for w in
    select value
    from jsonb_array_elements(coalesce((select value -> 'windows' from public.app_settings where key = 'pickup_windows'), '[]'::jsonb))
  loop
    if v_min >= (split_part(w ->> 'start', ':', 1)::int * 60 + split_part(w ->> 'start', ':', 2)::int)
       and v_min < (split_part(w ->> 'end', ':', 1)::int * 60 + split_part(w ->> 'end', ':', 2)::int) then
      v_end := split_part(w ->> 'end', ':', 1)::int * 60 + split_part(w ->> 'end', ':', 2)::int;
      return v_end;
    end if;
  end loop;
  return null;
end;
$$;

create or replace function private.ops_upsert_alert(
  p_fingerprint text,
  p_kind text,
  p_issue text,
  p_details text,
  p_order uuid,
  p_retail uuid,
  p_shop uuid,
  p_stop uuid,
  p_driver uuid,
  p_name text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ops_alerts (
    fingerprint, kind, issue, details, status, order_id, retail_order_id, shop_order_id,
    stop_id, driver_id, customer_name
  ) values (
    p_fingerprint, p_kind, p_issue, left(p_details, 2000), 'open', p_order, p_retail, p_shop,
    p_stop, p_driver, coalesce(nullif(btrim(p_name), ''), 'Ops')
  )
  on conflict (fingerprint) do update
    set details = excluded.details,
        customer_name = excluded.customer_name,
        order_id = excluded.order_id,
        retail_order_id = excluded.retail_order_id,
        shop_order_id = excluded.shop_order_id,
        stop_id = excluded.stop_id,
        driver_id = excluded.driver_id,
        updated_at = now(),
        status = case
          when public.ops_alerts.status = 'resolved' and public.ops_alerts.resolved_by = 'admin' then public.ops_alerts.status
          else 'open'
        end,
        resolved_at = case
          when public.ops_alerts.status = 'resolved' and public.ops_alerts.resolved_by = 'admin' then public.ops_alerts.resolved_at
          else null
        end,
        resolved_by = case
          when public.ops_alerts.status = 'resolved' and public.ops_alerts.resolved_by = 'admin' then public.ops_alerts.resolved_by
          else null
        end;
end;
$$;

create or replace function public.refresh_ops_alerts(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (p_now at time zone 'America/Los_Angeles')::date;
  v_minute integer := private.ops_pacific_minute(p_now);
  v_seen text[] := '{}';
  r record;
  v_end integer;
  v_done timestamptz;
  v_done_date date;
  v_done_min integer;
begin
  -- Late stops. A scheduled pickup uses the window that contains orders.scheduled_for.
  -- A return or store stop uses the 18:00 scheduled shift end. No window is invented
  -- for an on-demand pickup or a time outside a stored window.
  for r in
    select s.id, s.kind::text as kind, s.status::text as status, s.service_date, s.assigned_driver_id,
           s.order_id, s.retail_order_id, s.shop_order_id, s.arrived_at, s.completed_at, s.customer_name,
           o.scheduled_for,
           exists (select 1 from public.jobs j where j.order_id = s.order_id and j.mode = 'on_demand') as on_demand
    from public.stops s
    left join public.orders o on o.id = s.order_id
    where s.status in ('pending', 'enroute', 'completed')
  loop
    v_end := null;
    if r.kind = 'laundry_pickup' and not r.on_demand then
      v_end := private.ops_pickup_window_end(r.scheduled_for);
    elsif r.kind in ('laundry_return', 'retail_store_pickup', 'retail_dropoff') then
      v_end := 18 * 60;
    end if;
    if v_end is null then
      continue;
    end if;
    v_done := coalesce(r.completed_at, r.arrived_at);
    if r.status in ('pending', 'enroute')
       and (r.service_date < v_today or (r.service_date = v_today and v_minute > v_end)) then
      perform private.ops_upsert_alert(
        'late_stop:' || r.id::text, 'late_stop', 'late',
        'Late stop: ' || replace(r.kind, '_', ' ') || ' on ' || r.service_date::text || ' is still open after ' || to_char((v_end || ' minutes')::interval, 'HH24:MI') || '.',
        r.order_id, r.retail_order_id, r.shop_order_id, r.id, r.assigned_driver_id, r.customer_name
      );
      v_seen := v_seen || ('late_stop:' || r.id::text);
    elsif r.status = 'completed' and v_done is not null then
      v_done_date := (v_done at time zone 'America/Los_Angeles')::date;
      v_done_min := private.ops_pacific_minute(v_done);
      if v_done_date > r.service_date or (v_done_date = r.service_date and v_done_min > v_end) then
        perform private.ops_upsert_alert(
          'late_stop:' || r.id::text, 'late_stop', 'late',
          'Late stop: ' || replace(r.kind, '_', ' ') || ' on ' || r.service_date::text || ' finished after ' || to_char((v_end || ' minutes')::interval, 'HH24:MI') || '.',
          r.order_id, r.retail_order_id, r.shop_order_id, r.id, r.assigned_driver_id, r.customer_name
        );
        v_seen := v_seen || ('late_stop:' || r.id::text);
      end if;
    end if;
  end loop;

  -- Stuck driver: open stops today, and either the phone is quiet for 6 minutes
  -- or the driver has been at the door for 15 minutes.
  for r in
    select s.assigned_driver_id as driver_id,
           min(s.service_date) as service_date,
           (array_agg(s.id))[1] as stop_id,
           (array_agg(s.order_id) filter (where s.order_id is not null))[1] as order_id,
           (array_agg(s.retail_order_id) filter (where s.retail_order_id is not null))[1] as retail_order_id,
           (array_agg(s.shop_order_id) filter (where s.shop_order_id is not null))[1] as shop_order_id,
           coalesce(nullif(btrim(p.full_name), ''), 'Driver') as driver_name,
           l.seen_at,
           bool_or(s.arrived_at is not null and s.departed_at is null and s.arrived_at <= p_now - interval '15 minutes') as stuck_door,
           (l.seen_at is null or l.seen_at <= p_now - interval '6 minutes') as quiet
    from public.stops s
    join public.profiles p on p.id = s.assigned_driver_id
    left join public.driver_locations l on l.driver_id = s.assigned_driver_id
    where s.assigned_driver_id is not null
      and s.service_date = v_today
      and (
        s.status in ('pending', 'enroute')
        or (s.arrived_at is not null and s.departed_at is null and s.status <> 'exception')
      )
    group by s.assigned_driver_id, p.full_name, l.seen_at
  loop
    if r.stuck_door or r.quiet then
      perform private.ops_upsert_alert(
        'stuck_driver:' || r.driver_id::text || ':' || r.service_date::text,
        'stuck_driver', 'other',
        'Stuck driver: ' || r.driver_name || case
          when r.stuck_door then ' at the door for 15 minutes.'
          when r.seen_at is null then ' has sent no location.'
          else ' phone quiet for 6 minutes.'
        end,
        r.order_id, r.retail_order_id, r.shop_order_id, r.stop_id, r.driver_id, r.driver_name
      );
      v_seen := v_seen || ('stuck_driver:' || r.driver_id::text || ':' || r.service_date::text);
    end if;
  end loop;

  -- Failed payments. Amounts stay on the order. No card data is copied.
  for r in
    select o.id, o.payment_status, o.tip_status, p.full_name
    from public.orders o
    left join public.profiles p on p.id = o.user_id
    where o.payment_status in ('failed', 'payment_needed')
       or o.tip_status = 'failed'
  loop
    if r.payment_status in ('failed', 'payment_needed') then
      perform private.ops_upsert_alert(
        'failed_payment:order:' || r.id::text, 'failed_payment', 'other',
        'Failed payment: laundry order is ' || replace(r.payment_status, '_', ' ') || '.',
        r.id, null, null, null, null, r.full_name
      );
      v_seen := v_seen || ('failed_payment:order:' || r.id::text);
    end if;
    if r.tip_status = 'failed' then
      perform private.ops_upsert_alert(
        'failed_payment:tip:' || r.id::text, 'failed_payment', 'other',
        'Failed payment: the tip charge failed.',
        r.id, null, null, null, null, r.full_name
      );
      v_seen := v_seen || ('failed_payment:tip:' || r.id::text);
    end if;
  end loop;

  for r in
    select pay.id, pay.order_id
    from public.payments pay
    where pay.status = 'failed'
      and not exists (
        select 1 from public.payments later
        where later.order_id = pay.order_id and later.status = 'succeeded'
      )
  loop
    perform private.ops_upsert_alert(
      'failed_payment:charge:' || r.id::text, 'failed_payment', 'other',
      'Failed payment: the laundry card charge failed.',
      r.order_id, null, null, null, null, 'Ops'
    );
    v_seen := v_seen || ('failed_payment:charge:' || r.id::text);
  end loop;

  for r in
    select c.id, j.order_id
    from public.job_charges c
    join public.jobs j on j.id = c.job_id
    where c.status = 'failed'
  loop
    perform private.ops_upsert_alert(
      'failed_payment:job:' || r.id::text, 'failed_payment', 'other',
      'Failed payment: an on-demand charge failed.',
      r.order_id, null, null, null, null, 'Ops'
    );
    v_seen := v_seen || ('failed_payment:job:' || r.id::text);
  end loop;

  for r in
    select id, end_reason
    from public.shop_orders
    where end_reason in ('payment', 'unpaid')
  loop
    perform private.ops_upsert_alert(
      'failed_payment:shop:' || r.id::text, 'failed_payment', 'other',
      'Failed payment: store order ended ' || r.end_reason || '.',
      null, null, r.id, null, null, 'Ops'
    );
    v_seen := v_seen || ('failed_payment:shop:' || r.id::text);
  end loop;

  -- Refund mismatches.
  for r in
    select f.id, f.order_id, f.status, o.amount_cents,
           (select coalesce(sum(x.amount_cents), 0) from private.order_refunds x where x.order_id = f.order_id and x.status = 'succeeded') as refunded
    from private.order_refunds f
    join public.orders o on o.id = f.order_id
  loop
    if r.status = 'failed' then
      perform private.ops_upsert_alert(
        'refund_mismatch:laundry:' || r.id::text, 'refund_mismatch', 'other',
        'Refund mismatch: a laundry refund failed.',
        r.order_id, null, null, null, null, 'Ops'
      );
      v_seen := v_seen || ('refund_mismatch:laundry:' || r.id::text);
    end if;
    if r.status = 'succeeded' and r.amount_cents is not null and r.refunded > r.amount_cents then
      perform private.ops_upsert_alert(
        'refund_mismatch:over:laundry:' || r.order_id::text, 'refund_mismatch', 'other',
        'Refund mismatch: succeeded refunds are more than the order amount.',
        r.order_id, null, null, null, null, 'Ops'
      );
      v_seen := v_seen || ('refund_mismatch:over:laundry:' || r.order_id::text);
    end if;
  end loop;

  for r in
    select f.id, f.order_id, f.status, o.items_cents + o.delivery_cents + o.tax_cents as amount_cents,
           (select coalesce(sum(x.cents), 0) from private.shop_refunds x where x.order_id = f.order_id and x.status = 'succeeded') as refunded
    from private.shop_refunds f
    join public.shop_orders o on o.id = f.order_id
  loop
    if r.status = 'failed' then
      perform private.ops_upsert_alert(
        'refund_mismatch:shop:' || r.id::text, 'refund_mismatch', 'other',
        'Refund mismatch: a store refund failed.',
        null, null, r.order_id, null, null, 'Ops'
      );
      v_seen := v_seen || ('refund_mismatch:shop:' || r.id::text);
    end if;
    if r.status = 'succeeded' and r.refunded > r.amount_cents then
      perform private.ops_upsert_alert(
        'refund_mismatch:over:shop:' || r.order_id::text, 'refund_mismatch', 'other',
        'Refund mismatch: succeeded refunds are more than the order amount.',
        null, null, r.order_id, null, null, 'Ops'
      );
      v_seen := v_seen || ('refund_mismatch:over:shop:' || r.order_id::text);
    end if;
  end loop;

  for r in
    select pay.order_id, pay.amount_cents, o.amount_cents as order_amount
    from public.payments pay
    join public.orders o on o.id = pay.order_id
    where pay.status = 'succeeded'
      and o.paid is true
      and pay.amount_cents is not null
      and o.amount_cents is not null
      and pay.amount_cents <> o.amount_cents
  loop
    perform private.ops_upsert_alert(
      'refund_mismatch:charge:' || r.order_id::text, 'refund_mismatch', 'other',
      'Refund mismatch: the succeeded laundry charge does not match the order amount.',
      r.order_id, null, null, null, null, 'Ops'
    );
    v_seen := v_seen || ('refund_mismatch:charge:' || r.order_id::text);
  end loop;

  for r in
    select o.id, p.full_name
    from public.orders o
    left join public.profiles p on p.id = o.user_id
    where o.paid is true
      and o.payment_status in ('failed', 'payment_needed')
  loop
    perform private.ops_upsert_alert(
      'refund_mismatch:paid:' || r.id::text, 'refund_mismatch', 'other',
      'Refund mismatch: the order is marked paid while the payment still needs attention.',
      r.id, null, null, null, null, r.full_name
    );
    v_seen := v_seen || ('refund_mismatch:paid:' || r.id::text);
  end loop;

  for r in
    select e.id, e.order_id, e.kind
    from private.backend_errors e
    where e.acknowledged_at is null
      and (
        coalesce(e.kind, '') ~* 'mismatch|refund|amount'
        or (e.kind is null and e.order_id is not null and e.stripe_event_id is not null)
      )
  loop
    perform private.ops_upsert_alert(
      'refund_mismatch:stripe:' || r.id::text, 'refund_mismatch', 'other',
      'Refund mismatch: a Stripe amount mismatch is still open.',
      case when r.order_id ~* '^[0-9a-f-]{36}$' then r.order_id::uuid else null end,
      null, null, null, null, 'Ops'
    );
    v_seen := v_seen || ('refund_mismatch:stripe:' || r.id::text);
  end loop;

  update public.ops_alerts
  set status = 'resolved',
      resolved_at = coalesce(resolved_at, p_now),
      resolved_by = coalesce(resolved_by, 'scan'),
      updated_at = p_now
  where status = 'open'
    and not (fingerprint = any (v_seen));

  return jsonb_build_object(
    'written', (select count(*) from public.ops_alerts where status = 'open'),
    'open', (select count(*) from public.ops_alerts where status = 'open'),
    'enabled', public.ops_alerts_enabled(),
    'auto_scan', false,
    'offers_created', false
  );
end;
$$;

comment on function public.refresh_ops_alerts(timestamptz) is
  'Detects late stops, stuck drivers, failed payments, and refund mismatches and writes them to ops_alerts. Does not create offers.';

-- The admin Reports list Claude already reads. Customer reports stay.
-- Ops alerts use the same columns. issue is late or other.
create or replace function public.problem_reports(p_resolved boolean default false, p_limit integer default 100)
returns table (
  id uuid, created_at timestamptz, issue text, details text, photo_path text, status text, resolved_at timestamptz,
  order_id uuid, retail_order_id uuid, customer_name text, customer_phone text, email_state text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can read reports' using errcode = '42501';
  end if;
  return query
    select *
    from (
      select c.id, c.created_at, c.issue, c.details, c.photo_path, c.status, c.resolved_at,
             c.order_id, c.retail_order_id, p.full_name as customer_name, p.phone as customer_phone,
             case
               when e.claim_id is null then 'none'
               when e.sent_at is not null then 'sent'
               when e.attempts >= 20 then 'failed'
               else 'waiting'
             end as email_state
      from public.claims c
      left join public.profiles p on p.id = c.user_id
      left join private.report_emails e on e.claim_id = c.id
      where (c.status = 'resolved') = coalesce(p_resolved, false)
      union all
      select a.id, a.created_at, a.issue, a.details, null::text, a.status, a.resolved_at,
             a.order_id, a.retail_order_id, a.customer_name, null::text, 'none'::text
      from public.ops_alerts a
      where (a.status = 'resolved') = coalesce(p_resolved, false)
    ) reports
    order by reports.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

create or replace function public.set_report_status(p_report uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can close reports' using errcode = '42501';
  end if;
  update public.claims
  set status = case when p_resolved then 'resolved' else 'open' end,
      resolved_at = case when p_resolved then now() end
  where id = p_report;
  if found then
    return;
  end if;
  update public.ops_alerts
  set status = case when p_resolved then 'resolved' else 'open' end,
      resolved_at = case when p_resolved then now() end,
      resolved_by = case when p_resolved then 'admin' else null end,
      updated_at = now()
  where id = p_report;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.admin_reports(p_resolved boolean default false, p_limit integer default 100)
returns table (
  id uuid,
  created_at timestamptz,
  source text,
  kind text,
  issue text,
  details text,
  status text,
  resolved_at timestamptz,
  order_id uuid,
  retail_order_id uuid,
  shop_order_id uuid,
  stop_id uuid,
  driver_id uuid,
  customer_name text,
  customer_phone text,
  email_state text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can read reports' using errcode = '42501';
  end if;
  return query
    select *
    from (
      select c.id, c.created_at, 'customer'::text as source, c.issue as kind, c.issue, c.details, c.status, c.resolved_at,
             c.order_id, c.retail_order_id, null::uuid as shop_order_id, null::uuid as stop_id, null::uuid as driver_id,
             p.full_name as customer_name, p.phone as customer_phone,
             case
               when e.claim_id is null then 'none'
               when e.sent_at is not null then 'sent'
               when e.attempts >= 20 then 'failed'
               else 'waiting'
             end as email_state
      from public.claims c
      left join public.profiles p on p.id = c.user_id
      left join private.report_emails e on e.claim_id = c.id
      where (c.status = 'resolved') = coalesce(p_resolved, false)
      union all
      select a.id, a.created_at, 'ops'::text, a.kind, a.issue, a.details, a.status, a.resolved_at,
             a.order_id, a.retail_order_id, a.shop_order_id, a.stop_id, a.driver_id,
             a.customer_name, null::text, 'none'::text
      from public.ops_alerts a
      where (a.status = 'resolved') = coalesce(p_resolved, false)
    ) reports
    order by reports.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

comment on function public.admin_reports(boolean, integer) is
  'Structured admin Reports feed. Customer reports and ops alerts. Same open/resolved split as problem_reports().';

revoke all on function public.ops_alerts_enabled() from public, anon, authenticated;
grant execute on function public.ops_alerts_enabled() to service_role;

revoke all on function public.refresh_ops_alerts(timestamptz) from public, anon, authenticated;
grant execute on function public.refresh_ops_alerts(timestamptz) to service_role;

revoke all on function public.problem_reports(boolean, integer) from public, anon;
revoke all on function public.set_report_status(uuid, boolean) from public, anon;
grant execute on function public.problem_reports(boolean, integer) to authenticated;
grant execute on function public.set_report_status(uuid, boolean) to authenticated;

revoke all on function public.admin_reports(boolean, integer) from public, anon;
grant execute on function public.admin_reports(boolean, integer) to authenticated;

revoke all on function private.ops_pacific_minute(timestamptz) from public, anon, authenticated;
revoke all on function private.ops_pickup_window_end(timestamptz) from public, anon, authenticated;
revoke all on function private.ops_upsert_alert(text, text, text, text, uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
